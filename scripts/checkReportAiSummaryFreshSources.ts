import fs from 'node:fs';

const readSource = (path: string) => fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const hub = readSource('src/components/ReportsHub.tsx');
const workspace = readSource('src/components/reporting/ReportDraftWorkspace.tsx');
const app = readSource('src/App.tsx');
const dashboard = readSource('src/components/ClientDashboard.tsx');
const engine = readSource('src/lib/reportingEngine.ts');

// Each click must produce a new, current-period comparison instead of resolving an existing row
// by scope/period. The normal persistence path may still upsert that current comparison.
if (!hub.includes('const generateComparisonForSummary')
  || !hub.includes('const comparison = await onGenerateComparison(')
  || !hub.includes('resolvedScope,\n      mode,')
  || hub.includes('ensureComparisonForSummary as resolveOrGenerateComparison')) {
  throw new Error('ReportsHub.tsx AI Summary can still reuse a same-period comparison instead of generating a fresh request.');
}

// ClientDashboard.tsx has its own, independent "Generate AI Summary" wiring (DirectAiSummaryPanel/
// UnifiedReportPanel) — it must not keep the old reuse-shortcut either.
if (dashboard.includes('ensureComparisonForSummary as resolveOrGenerateComparison')
  || dashboard.includes('resolveOrGenerateComparison(')
  || !dashboard.includes('if (!onGenerateComparison) return null;')) {
  throw new Error('ClientDashboard.tsx AI Summary can still reuse a same-period comparison instead of generating a fresh request.');
}

// The shared lookup-or-generate helper that caused the reuse above must be gone entirely, not
// just unused by its two former callers — otherwise a future caller could wire back into it.
if (engine.includes('export async function ensureComparisonForSummary')) {
  throw new Error('reportingEngine.ts still exports the shared ensureComparisonForSummary reuse-shortcut.');
}

// AI Summary was redesigned 2026-11-07 (STRUCTURED_CLIENT_REPORT restructuring instead of the
// old CAMPAIGN_SUMMARY per-line rephrase), then REVISED AGAIN 2026-12-03 after the owner reported
// that every click was discarding manual wording edits already sitting in the draft box and
// rebuilding from the raw, unedited source records instead — exactly the opposite of what this
// check used to require. It now reads the CURRENT draftText (manual edits included) via
// parseReportContentIntoParagraphs and must NOT re-fetch a fresh manifest or recompose it via
// composeManifestContent inside this action — doing either would silently revert the very edits
// the 2026-12-03 fix exists to preserve. (handleGenerateComparison's own fresh-fetch requirement,
// checked further below, is a different action — the normal "Compare" path — and is unaffected.)
// End boundary is requestAiSummary's own closing brace, not the next named const (groupSimilarEntries
// and revertToOriginalSources both sit between requestAiSummary and applySuggestion today and both
// legitimately call fetchSourceManifest()/composeManifestContent() themselves — a boundary that swept
// past them into either would wrongly pick those calls up as if they belonged to requestAiSummary).
const requestStart = workspace.indexOf('const requestAiSummary = async () =>');
const requestEnd = workspace.indexOf('\n  // "Group similar entries"', requestStart);
const requestBody = workspace.slice(requestStart, requestEnd);
if (requestStart < 0 || requestEnd < 0
  || !requestBody.includes('parseReportContentIntoParagraphs(draftText)')
  || !requestBody.includes('onGenerateStructuredReport(')
  || requestBody.includes('fetchSourceManifest()')
  || requestBody.includes('composeManifestContent(')
  || workspace.includes('const workItemsForAiSummary')
  || workspace.includes('previewManifest ? previewManifest.sources : sources')) {
  throw new Error('AI Summary no longer reads the current draft text as-is (manual edits included) before sending it to the AI.');
}
if (!workspace.includes('AI Summary now reads the CURRENT draftText')) {
  throw new Error('The 2026-12-03 draft-text-preserving behavior for AI Summary is undocumented.');
}

// Compare remains available, but the workspace opens as a normal period summary.
if (!hub.includes("useState<ReportMode>('period_summary')")) {
  throw new Error('Reports Workspace still opens with Compare selected.');
}

// The app boundary still invokes ai-router for the current payload; no cached summary is returned.
if (!app.includes("supabaseRaw.functions.invoke('ai-router'") || !app.includes("task: 'CAMPAIGN_SUMMARY'")) {
  throw new Error('AI Summary no longer invokes ai-router for the current request.');
}

// The deeper gap: even a freshly-generated comparison/period-summary must be computed from data
// just read from the database, not whatever's already sitting in this tab's React state. This is
// a text-presence check only — it proves the fetch calls are present in handleGenerateComparison,
// not that they run correctly at runtime or race-free against concurrent edits.
const handlerStart = app.indexOf('const handleGenerateComparison = async (');
const handlerEnd = app.indexOf('\n  const createVersionedComparisonDraft', handlerStart);
const handlerBody = app.slice(handlerStart, handlerEnd);
if (handlerStart < 0 || handlerEnd < 0
  || !handlerBody.includes("supabaseRaw.from('clients').select(NON_SENSITIVE_CLIENT_COLUMNS).in('id', clientIds)")
  || !handlerBody.includes("supabaseRaw.from('campaigns').select('*').in('client_id', clientIds)")
  || !handlerBody.includes("supabaseRaw.from('tasks').select('*').in('client_id', clientIds)")
  || !handlerBody.includes("supabase.from('social_insights').select('*').in('client_id', clientIds)")
  || !handlerBody.includes("supabase.from('seo_insights').select('*').in('client_id', clientIds)")
  || !handlerBody.includes('generateClientComparison(freshClients, current, previous!, freshCampaigns, freshTasks, freshSocialInsights, freshSeoInsights, serviceFilter)')
  || !handlerBody.includes('generatePeriodSummary(freshClients, current, freshCampaigns, freshTasks, freshSocialInsights, freshSeoInsights, serviceFilter)')) {
  throw new Error('handleGenerateComparison no longer fetches fresh clients/campaigns/tasks/social_insights/seo_insights before computing metrics.');
}

console.log('OK: the Compare/period-summary AI generation path (ReportsHub.tsx and ClientDashboard.tsx alike) still always rebuilds its source manifest and comparison per click rather than reusing a same-period row or stale React state and Compare is off by default, while the per-report draft workspace\'s AI Summary action (requestAiSummary, revised 2026-12-03) deliberately reads the CURRENT draft text — manual edits included — instead of re-fetching a fresh manifest.');
