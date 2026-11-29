// Unit-style check for the pagination consolidation (fetchAllRows/fetchRowsSince/fetchRowsInRange/
// fetchTasksWindowed/fetchClosedTasksInRange all now delegate to one shared internal
// fetchPaginatedRows loop in src/lib/supabase.ts -- a full-codebase duplication audit found these
// five functions reimplementing the exact same loop, differing only in which filter they applied
// before paginating). fetchPaginatedRows itself isn't exported (kept module-private, as it's an
// implementation detail, not a public API), so this exercises it indirectly through the five public
// functions that wrap it -- which is also exactly how every real caller in the app uses it.
//
// Uses a fake, in-memory Supabase-like client (no live Supabase connection needed, same reasoning
// as checkCustomRolesAndCapabilities.ts needing no live DB) that records every .range() call made
// and serves pages from a fixed in-memory array, so boundary conditions are deterministic and fast.
import {
  fetchAllRows,
  fetchRowsSince,
  fetchRowsInRange,
  fetchTasksWindowed,
  fetchClosedTasksInRange,
} from '../src/lib/supabase';

type Row = { id: string; value: number };

// Builds a fake client whose .from(table).select(...).<filters>.<order>.range(from, to) chain
// returns rows[from..to] from a fixed source array, and records every .range() call's [from, to]
// plus every filter method invoked (so assertions can check the right filter reached Postgres,
// not just that pagination itself works) and every .order() column used.
function makeFakeClient(sourceRows: Row[], opts?: { errorOnPageIndex?: number }) {
  const rangeCalls: Array<[number, number]> = [];
  const filterCalls: Array<{ method: string; args: unknown[] }> = [];
  const orderCalls: string[] = [];

  function chain(): any {
    const self: any = {
      select: (..._args: unknown[]) => self,
      gte: (...args: unknown[]) => {
        filterCalls.push({ method: 'gte', args });
        return self;
      },
      lte: (...args: unknown[]) => {
        filterCalls.push({ method: 'lte', args });
        return self;
      },
      eq: (...args: unknown[]) => {
        filterCalls.push({ method: 'eq', args });
        return self;
      },
      or: (...args: unknown[]) => {
        filterCalls.push({ method: 'or', args });
        return self;
      },
      order: (col: string, _opts: unknown) => {
        orderCalls.push(col);
        return self;
      },
      range: async (from: number, to: number) => {
        rangeCalls.push([from, to]);
        if (opts?.errorOnPageIndex === rangeCalls.length - 1) {
          return { data: null, error: { message: 'simulated error' } };
        }
        return { data: sourceRows.slice(from, to + 1), error: null };
      },
    };
    return self;
  }

  const client = {
    from: (_table: string) => chain(),
  };

  return { client, rangeCalls, filterCalls, orderCalls };
}

function makeRows(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: String(i + 1), value: i }));
}

function assertEqual(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`FAIL: ${label}\n  expected: ${e}\n  actual:   ${a}`);
    process.exit(1);
  }
}

(async () => {
  // 1) Partial final page (2500 rows -> pages of 1000, 1000, 500): every row returned exactly
  // once, in order, and exactly 3 .range() calls made (no extra trailing empty-page call, since
  // the last page was already short).
  {
    const rows = makeRows(2500);
    const { client, rangeCalls } = makeFakeClient(rows);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    assertEqual(error, null, '2500-row fetchAllRows: no error');
    assertEqual(data?.length, 2500, '2500-row fetchAllRows: row count');
    assertEqual(data?.[0]?.id, '1', '2500-row fetchAllRows: first row');
    assertEqual(data?.[2499]?.id, '2500', '2500-row fetchAllRows: last row');
    assertEqual(rangeCalls, [[0, 999], [1000, 1999], [2000, 2999]], '2500-row fetchAllRows: range() calls');
  }

  // 2) Exact page-size boundary (exactly 1000 rows): must still make a second, empty .range()
  // call to confirm there's no further page -- this is the pre-existing behavior of every
  // original function (a full first page alone is never treated as "the end"), preserved
  // unchanged by this consolidation, not optimized away.
  {
    const rows = makeRows(1000);
    const { client, rangeCalls } = makeFakeClient(rows);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    assertEqual(error, null, '1000-row exact-boundary: no error');
    assertEqual(data?.length, 1000, '1000-row exact-boundary: row count');
    assertEqual(rangeCalls, [[0, 999], [1000, 1999]], '1000-row exact-boundary: makes a confirming second call');
  }

  // 3) Empty table: a single call, zero rows, no error.
  {
    const { client, rangeCalls } = makeFakeClient([]);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    assertEqual(error, null, 'empty table: no error');
    assertEqual(data, [], 'empty table: empty array, not null');
    assertEqual(rangeCalls, [[0, 999]], 'empty table: exactly one call');
  }

  // 4) Error on the first page: returned immediately as { data: null, error }, no further pages
  // attempted (matches every original function's `if (error) return { data: null, error };`).
  {
    const rows = makeRows(2500);
    const { client, rangeCalls } = makeFakeClient(rows, { errorOnPageIndex: 0 });
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    assertEqual(data, null, 'first-page error: data is null');
    assertEqual((error as any)?.message, 'simulated error', 'first-page error: error propagated');
    assertEqual(rangeCalls.length, 1, 'first-page error: stops after the failing page, no retry');
  }

  // 5) Error on a LATER page (first page full, second page errors): still returns { data: null,
  // error } -- the rows already fetched on page 1 are discarded, not returned alongside the error.
  // This matches every original function's behavior (no partial results on error) exactly.
  {
    const rows = makeRows(2000);
    const { client } = makeFakeClient(rows, { errorOnPageIndex: 1 });
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    assertEqual(data, null, 'second-page error: data is null (no partial rows returned)');
    assertEqual((error as any)?.message, 'simulated error', 'second-page error: error propagated');
  }

  // 6) Custom order columns (task_assignees' composite-key case, which has no `id` column) are
  // still passed through to .order() for every page's query, unchanged.
  {
    const rows = makeRows(5);
    const { client, orderCalls } = makeFakeClient(rows);
    await fetchAllRows<Row>(client as any, 'task_assignees', '*', ['task_id', 'user_id']);
    assertEqual(orderCalls, ['task_id', 'user_id'], 'custom order columns passed through');
  }

  // 7) fetchRowsSince across multiple pages: pagination still works with the date filter applied,
  // and the filter is rebuilt fresh (and identically) on every page -- same as every original
  // function's while-loop, which also reconstructed `let query = client.from(...).gte(...)` on
  // every iteration rather than reusing a single built query object across pages.
  {
    const rows = makeRows(1500);
    const { client, filterCalls, rangeCalls } = makeFakeClient(rows);
    const { data, error } = await fetchRowsSince<Row>(client as any, 'daily_logs', 'date', '2026-11-01');
    assertEqual(error, null, 'fetchRowsSince: no error');
    assertEqual(data?.length, 1500, 'fetchRowsSince: row count across 2 pages');
    assertEqual(rangeCalls, [[0, 999], [1000, 1999]], 'fetchRowsSince: range() calls');
    assertEqual(
      filterCalls,
      [{ method: 'gte', args: ['date', '2026-11-01'] }, { method: 'gte', args: ['date', '2026-11-01'] }],
      'fetchRowsSince: identical gte filter rebuilt fresh on each of the 2 pages'
    );
  }

  // 7b) fetchRowsSince, single page: isolates "what filter reaches Postgres" from page-count noise.
  {
    const rows = makeRows(5);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchRowsSince<Row>(client as any, 'daily_logs', 'date', '2026-11-01');
    assertEqual(filterCalls, [{ method: 'gte', args: ['date', '2026-11-01'] }], 'fetchRowsSince: correct column/value, single page');
  }

  // 8) fetchRowsInRange: both bounds (.gte and .lte) applied.
  {
    const rows = makeRows(50);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchRowsInRange<Row>(client as any, 'daily_logs', 'date', '2026-10-01', '2026-10-31');
    assertEqual(
      filterCalls,
      [
        { method: 'gte', args: ['date', '2026-10-01'] },
        { method: 'lte', args: ['date', '2026-10-31'] },
      ],
      'fetchRowsInRange: gte+lte applied with correct bounds'
    );
  }

  // 9) fetchTasksWindowed: the .or() filter string is built with the given sinceIso, exactly as
  // the original hand-written function did.
  {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchTasksWindowed<Row>(client as any, '2026-10-30');
    assertEqual(
      filterCalls,
      [{ method: 'or', args: ['status.neq.closed,completed_at.gte.2026-10-30'] }],
      'fetchTasksWindowed: or() filter string unchanged'
    );
  }

  // 10) fetchClosedTasksInRange: .eq('status','closed') + both completed_at bounds applied.
  {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchClosedTasksInRange<Row>(client as any, '2026-01-01', '2026-01-31');
    assertEqual(
      filterCalls,
      [
        { method: 'eq', args: ['status', 'closed'] },
        { method: 'gte', args: ['completed_at', '2026-01-01'] },
        { method: 'lte', args: ['completed_at', '2026-01-31'] },
      ],
      'fetchClosedTasksInRange: eq+gte+lte applied with correct values'
    );
  }

  console.log('OK: fetchAllRows/fetchRowsSince/fetchRowsInRange/fetchTasksWindowed/fetchClosedTasksInRange all share one pagination loop and preserve exact per-function filters, order columns, partial/exact-boundary/empty-page handling, and first-page/later-page error short-circuiting.');
})();
