import React, { useEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import {
  UserPlus,
  Upload,
  Download,
  FileSpreadsheet,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Clock,
  Pencil,
  UserX,
  AlertTriangle,
  X,
  Save,
  Shield,
} from 'lucide-react';
import { ClientRecord, TaskRecord, UserRecord, UserRole } from '../types/database';
import { AGENCY_ROLES, getRoleInfo, isBuiltInRole } from '../data/roles';
import { getAllActiveCustomRoleIds, getCustomRoleDepartmentId, getActiveTeamValuesForDepartment } from '../data/customRoles';
import { isPendingEmployee, isActiveEmployee, isDeactivatedEmployee, canManageEmployeesOrClients, canManageEmployee, assignableRolesFor } from '../lib/permissions';
import { getOperationalTeams } from '../lib/departmentStaffing';
import { isTaskDone } from '../lib/taskLifecycle';
import { RolesAndDepartmentsAdmin } from './RolesAndDepartmentsAdmin';
import { getErrorMessage } from '../lib/errorMessage';

// Sentinel option values for the Add Employee form's Role/Team selects — never a real role id or
// team value (both are validated against the DB's own id-shape/uniqueness constraints, which
// this double-underscore shape can never satisfy), so there is no collision risk with a genuine
// custom role id or team value an admin might create.
const NEW_ROLE_OPTION = '__new_role__';
const NEW_DEPARTMENT_OPTION = '__new_department__';

// The Team select's options once a custom role with a known department is selected — scoped to
// that department's own team values only (PR 6 decision 9), unlike teamOptionsFor() above which
// offers every operational team. Falls back to [currentTeam] if the department has no team
// values at all, so the select is never left with zero options.
const departmentScopedTeamOptionsFor = (departmentId: string, currentTeam: string): string[] => {
  const deptTeams = getActiveTeamValuesForDepartment(departmentId);
  if (deptTeams.length === 0) return [currentTeam];
  return deptTeams.includes(currentTeam) ? deptTeams : [...deptTeams, currentTeam];
};

// The Team dropdown must always include whatever team a role auto-fills (handleRoleChange below),
// even for roles outside the 7 operational departments (Executive, Technical, Sales, AI
// Engineering, Marketing) — otherwise picking one of those roles would silently produce a Team
// value with no matching, visibly-selected option in a closed dropdown. Calls getOperationalTeams()
// fresh on every invocation (not a module-level capture) so this always reflects whatever the
// custom-roles cache currently holds, falling back to today's hardcoded teams before it loads.
const teamOptionsFor = (team: string): string[] => {
  const operationalTeams = getOperationalTeams();
  return !team || operationalTeams.includes(team) ? operationalTeams : [...operationalTeams, team];
};

export interface NewEmployeeInput {
  name: string;
  email: string;
  role: UserRole;
  team: string | null;
  manager_id?: string | null;
  capacity_limit?: number | null;
}

export interface EmployeeUpdateInput {
  name?: string;
  email?: string;
  role?: UserRole;
  team?: string | null;
  capacity_limit?: number | null;
}

export interface SendInvitationResult {
  actionLink: string;
  authId: string;
  wasNewAccount: boolean;
}

interface EmployeeAdminHubProps {
  currentUser: UserRecord;
  users: UserRecord[];
  clients: ClientRecord[];
  tasks: TaskRecord[];
  onAddEmployee: (employee: NewEmployeeInput) => Promise<void>;
  onUpdateEmployee: (userId: string, updates: EmployeeUpdateInput) => Promise<void>;
  onDeactivateEmployee: (userId: string) => Promise<void>;
  onSendInvitation: (employeeId: string) => Promise<SendInvitationResult>;
  onConfirmPortalEntry: (employeeId: string) => Promise<void>;
  // Refetches departments/custom_roles/etc. and re-registers the in-memory cache
  // (App.tsx's loadCustomRolesAndDepartments) — passed straight through to
  // RolesAndDepartmentsAdmin so it can refresh the cache after a save without a page reload.
  onCustomRolesDataChanged: () => Promise<void>;
}

const BUILT_IN_ROLES = Object.keys(AGENCY_ROLES) as UserRole[];
const isValidEmail = (val: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);

const CSV_TEMPLATE_HEADERS = ['name', 'email', 'role', 'team', 'manager_id', 'capacity_limit'];
const CSV_TEMPLATE_EXAMPLE = [
  'Fatima Al-Sayed',
  'fatima.seo@agency.com',
  'seo_agent',
  '',
  'usr-seo-lead',
  '6',
];

type RowStatus = 'added' | 'skipped' | 'failed';
interface RowResult {
  row: number;
  name: string;
  email: string;
  status: RowStatus;
  reason?: string;
}

// One row's persistence request shouldn't be able to hang the whole bulk import forever —
// races the real request against a timeout and rejects (never resolves as a fake success) if
// the request hasn't settled in time. The underlying request isn't cancelled, just stopped
// waiting on, so the loop can move on to the next row.
const ROW_TIMEOUT_MS = 15000;
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const inputClass =
  'w-full px-3 py-2.5 rounded-xl text-sm bg-[#100c1c] border border-purple-900/50 text-white placeholder-stone-500 outline-none focus:border-purple-400 disabled:opacity-50';
const labelClass = 'block text-xs font-semibold mb-1.5 text-lilac';

export const EmployeeAdminHub: React.FC<EmployeeAdminHubProps> = ({
  currentUser,
  users,
  clients,
  tasks,
  onAddEmployee,
  onUpdateEmployee,
  onDeactivateEmployee,
  onSendInvitation,
  onConfirmPortalEntry,
  onCustomRolesDataChanged,
}) => {
  // Add Employee (single + bulk) is executive/head_of_technical only (ai_engineer de-privileged
  // at the owner's explicit request — see permissions.ts's header comment; a matching DB-side
  // migration undoing users_insert_admin_rls's with_check for ai_engineer is authored for manual
  // application, not applied from this session). Manage Employees (edit/deactivate) below is the
  // newly-broadened section: exec/HoT + all 5 team leads.
  const canAddEmployees = currentUser.role === 'executive' || currentUser.role === 'head_of_technical';
  const canManageEmployees = canManageEmployeesOrClients(currentUser.role);

  // Roles/Departments admin: executive and head_of_technical ONLY (not ai_engineer, unlike
  // canAddEmployees above) — a hardcoded literal check, same pattern as CrossTeamTaskBoard's
  // canManageTaskTypes, deliberately NOT routed through can() or isBuiltInRole (PR 6 decision 1).
  // The real enforcement is server-side (departments_insert_rls/update_rls,
  // custom_roles_insert_rls/update_rls, etc., all already executive/head_of_technical-only); this
  // is the same two-layer pattern every other admin screen in this app already uses.
  const canManageRolesAndDepartments = currentUser.role === 'executive' || currentUser.role === 'head_of_technical';
  const [isRolesAdminOpen, setIsRolesAdminOpen] = useState(false);
  const [rolesAdminInitialView, setRolesAdminInitialView] = useState<'departments' | 'roles'>('departments');

  // Built-in roles + every active custom role id, recomputed each render (not memoized with a
  // frozen dependency list) so a custom role created/activated after this component already
  // mounted shows up without needing an unrelated prop change to force it. Widening this list is
  // enough on its own to let custom roles appear in the role selects below: assignableRolesFor
  // only ever hands a team lead their own department's fixed agent-role list regardless of what
  // this contains, and canAddEmployees above already restricts the "Add Employee" role select to
  // executive/head_of_technical — so custom roles never reach a team lead's picker.
  const VALID_ROLES = [...BUILT_IN_ROLES, ...getAllActiveCustomRoleIds()] as UserRole[];
  const isValidRole = (val: string): val is UserRole => (VALID_ROLES as string[]).includes(val);

  const [mode, setMode] = useState<'single' | 'bulk'>('single');

  // --- Single form state ---
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('am_agent');
  const [team, setTeam] = useState(getRoleInfo('am_agent').team);
  const [managerId, setManagerId] = useState('');
  const [capacityLimit, setCapacityLimit] = useState<number | ''>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // --- Bulk upload state ---
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [bulkResults, setBulkResults] = useState<RowResult[] | null>(null);
  const [bulkFileError, setBulkFileError] = useState<string | null>(null);

  // --- Send/Resend Invitation state ---
  const [sendingInvitationId, setSendingInvitationId] = useState<string | null>(null);
  const [invitationError, setInvitationError] = useState<string | null>(null);
  const [invitationResult, setInvitationResult] = useState<{ employee: UserRecord } & SendInvitationResult | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [confirmingPortalEntryId, setConfirmingPortalEntryId] = useState<string | null>(null);
  const [portalEntryError, setPortalEntryError] = useState<string | null>(null);

  const handleSendInvitation = async (employee: UserRecord) => {
    setSendingInvitationId(employee.id);
    setInvitationError(null);
    setLinkCopied(false);
    try {
      const result = await onSendInvitation(employee.id);
      setInvitationResult({ employee, ...result });
    } catch (err) {
      setInvitationError(getErrorMessage(err, 'Could not send the invitation.'));
    } finally {
      setSendingInvitationId(null);
    }
  };

  const handleMarkDone = async (employee: UserRecord) => {
    if (confirmingPortalEntryId) return;
    setConfirmingPortalEntryId(employee.id);
    setPortalEntryError(null);
    try {
      await onConfirmPortalEntry(employee.id);
    } catch (err) {
      setPortalEntryError(getErrorMessage(err, 'Could not confirm employee portal entry.'));
    } finally {
      setConfirmingPortalEntryId(null);
    }
  };

  const copyInvitationLink = async () => {
    if (!invitationResult) return;
    let success = false;
    if (typeof navigator.clipboard?.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(invitationResult.actionLink);
        success = true;
      } catch { /* Fall through to the manual-select fallback below. */ }
    }
    if (!success) {
      const textarea = document.createElement('textarea');
      textarea.value = invitationResult.actionLink;
      textarea.setAttribute('aria-hidden', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      try { success = document.execCommand('copy'); } catch { success = false; }
      textarea.remove();
    }
    setLinkCopied(success);
  };

  // --- Manage Employees (edit/deactivate) state ---
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EmployeeUpdateInput>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [roleChangeWarning, setRoleChangeWarning] = useState<string | null>(null);
  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  // Executive/head_of_technical are always eligible managers (org-wide leadership); a team lead
  // is only eligible for a new hire going into their own department — not every team lead
  // regardless of which team was picked.
  const managerCandidates = useMemo(
    () =>
      users.filter(
        (u) => u.role === 'executive' || u.role === 'head_of_technical' || (u.role.includes('team_lead') && u.team === team)
      ),
    [users, team]
  );

  // Team changed out from under the current Manager pick — never leave a stale
  // cross-department selection in place.
  useEffect(() => {
    if (managerId && !managerCandidates.some((m) => m.id === managerId)) {
      setManagerId('');
    }
  }, [managerId, managerCandidates]);

  const existingEmailsLower = useMemo(() => new Set(users.map((u) => (u.email || '').toLowerCase())), [users]);

  const resetForm = () => {
    setName('');
    setEmail('');
    setCapacityLimit('');
    setManagerId('');
    setTeam(getRoleInfo(role).team);
  };

  // Team always follows Role — the admin can still override Team afterward via its own
  // dropdown for this same Role selection, but picking a different Role always resets Team to
  // that role's canonical value. (A previous "only auto-fill if untouched" version tracked a
  // separate teamTouched flag, but that flag never reset except on a successful submit, so a
  // manual Team override left over from an abandoned or failed attempt would silently suppress
  // auto-fill for every later Role pick in the same session — this always-follow version has no
  // such stale flag to get stuck.)
  const handleRoleChange = (newRole: UserRole) => {
    setRole(newRole);
    setTeam(getRoleInfo(newRole).team);
  };

  // When the selected Role is a custom role with a known department, the Team select narrows to
  // just that department's own team values (PR 6 decision 9) instead of every operational team —
  // handleRoleChange above already auto-fills `team` to the role's canonical team value
  // (getRoleInfo(customRole).team, which is that department's primary team), so this only
  // affects what the OPTIONS are, not the auto-fill itself.
  const roleDepartmentId = !isBuiltInRole(role) ? getCustomRoleDepartmentId(role) : null;
  const roleTeamOptions = roleDepartmentId ? departmentScopedTeamOptionsFor(roleDepartmentId, team) : teamOptionsFor(team);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedName) {
      setFormError('Please enter the employee\'s name.');
      return;
    }
    if (!isValidEmail(trimmedEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (existingEmailsLower.has(trimmedEmail)) {
      setFormError('An employee with this email already exists.');
      return;
    }

    setIsSubmitting(true);
    try {
      await onAddEmployee({
        name: trimmedName,
        email: trimmedEmail,
        role,
        team: team.trim() || null,
        manager_id: managerId || null,
        capacity_limit: capacityLimit === '' ? null : Number(capacityLimit),
      });
      setFormSuccess(`${trimmedName} added as a pending employee. Run the provisioning script to activate their login.`);
      resetForm();
    } catch (err: any) {
      setFormError(err?.message || 'Unable to add this employee.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const downloadTemplate = () => {
    const csv = [CSV_TEMPLATE_HEADERS.join(','), CSV_TEMPLATE_EXAMPLE.join(',')].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'employee_upload_template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // Normalizes whatever papaparse/xlsx hands back into plain string-keyed rows, lowercasing
  // headers so "Email"/"email"/"EMAIL" all match.
  const normalizeRows = (rawRows: Record<string, any>[]): Record<string, string>[] =>
    rawRows.map((raw) => {
      const normalized: Record<string, string> = {};
      for (const key of Object.keys(raw)) {
        normalized[key.trim().toLowerCase()] = String(raw[key] ?? '').trim();
      }
      return normalized;
    });

  const parseFile = (file: File): Promise<Record<string, string>[]> => {
    const isCsv = file.name.toLowerCase().endsWith('.csv');
    if (isCsv) {
      return new Promise((resolve, reject) => {
        Papa.parse<Record<string, any>>(file, {
          header: true,
          skipEmptyLines: true,
          complete: (results) => {
            const normalized = normalizeRows(results.data);
            resolve(normalized);
          },
          error: (err) => {
            reject(err);
          },
        });
      });
    }
    // xlsx (SheetJS) is a genuinely large library and, before this, was imported at the top of
    // this file unconditionally — so every visitor's very first page load downloaded and parsed
    // it, even though it's used for exactly one thing (reading a .xlsx bulk-upload file), which
    // most sessions never touch. Loading it on demand here, only once someone actually picks an
    // .xlsx file, keeps it out of the app's initial bundle entirely — meaningful on mobile data.
    return Promise.all([file.arrayBuffer(), import('xlsx')]).then(([buffer, XLSX]) => {
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' }) as Record<string, any>[];
      return normalizeRows(rows);
    });
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }

    setBulkFileError(null);
    setBulkResults(null);
    setIsProcessingFile(true);

    try {
      const rows = await parseFile(file);
      if (rows.length === 0) {
        setBulkFileError('That file has no data rows.');
        return;
      }

      const seenEmailsThisFile = new Set<string>();
      const results: RowResult[] = [];
      // Updates both the accumulator and the visible state after every row (skip, add, or
      // failure) so the results table fills in live during the import instead of appearing
      // frozen until the whole file finishes.
      const pushResult = (result: RowResult) => {
        results.push(result);
        setBulkResults([...results]);
      };

      // Row-by-row, not batched: one bad/duplicate row is skipped and reported without
      // aborting the rest of the file, and each insert is its own real DB round-trip so a
      // duplicate the client-side check missed still gets caught (and reported) individually.
      for (let i = 0; i < rows.length; i++) {
        const rowNum = i + 2; // +1 for 1-indexing, +1 for the header row
        const raw = rows[i];
        const rowName = (raw.name || '').trim();
        const rowEmail = (raw.email || '').trim().toLowerCase();
        const rowRole = (raw.role || '').trim();
        const rowTeam = (raw.team || '').trim();
        const rowManagerId = (raw.manager_id || '').trim();
        const rowCapacity = (raw.capacity_limit || '').trim();

        if (!rowName) {
          pushResult({ row: rowNum, name: rowName, email: rowEmail, status: 'skipped', reason: 'Missing name' });
          continue;
        }
        if (!isValidEmail(rowEmail)) {
          pushResult({ row: rowNum, name: rowName, email: rowEmail, status: 'skipped', reason: 'Missing or invalid email' });
          continue;
        }
        if (!isValidRole(rowRole)) {
          pushResult({ row: rowNum, name: rowName, email: rowEmail, status: 'skipped', reason: `Invalid role "${rowRole}"` });
          continue;
        }
        if (existingEmailsLower.has(rowEmail) || seenEmailsThisFile.has(rowEmail)) {
          pushResult({ row: rowNum, name: rowName, email: rowEmail, status: 'skipped', reason: 'Duplicate email' });
          continue;
        }
        if (rowCapacity && Number.isNaN(Number(rowCapacity))) {
          pushResult({ row: rowNum, name: rowName, email: rowEmail, status: 'skipped', reason: 'capacity_limit is not a number' });
          continue;
        }

        seenEmailsThisFile.add(rowEmail);
        try {
          await withTimeout(
            onAddEmployee({
              name: rowName,
              email: rowEmail,
              role: rowRole,
              team: rowTeam || getRoleInfo(rowRole).team,
              manager_id: rowManagerId || null,
              capacity_limit: rowCapacity ? Number(rowCapacity) : null,
            }),
            ROW_TIMEOUT_MS,
            `Timed out after ${ROW_TIMEOUT_MS / 1000}s waiting for the server — the row was not saved.`
          );
          pushResult({ row: rowNum, name: rowName, email: rowEmail, status: 'added' });
        } catch (err: any) {
          pushResult({ row: rowNum, name: rowName, email: rowEmail, status: 'failed', reason: err?.message || 'Insert failed' });
        }
      }
    } catch (err: any) {
      setBulkFileError(err?.message || 'Unable to parse this file. Confirm it\'s a valid .csv or .xlsx file.');
    } finally {
      setIsProcessingFile(false);
    }
  };

  const pendingEmployees = useMemo(() => users.filter(isPendingEmployee), [users]);
  const deactivatedEmployees = useMemo(() => users.filter(isDeactivatedEmployee), [users]);
  // Provisioning, recent activity, and explicit portal-entry confirmation are separate states.
  // last_seen_at remains presence-only and must never move an employee out of this list.
  const awaitingSetupEmployees = useMemo(
    () => users.filter((u) => !isPendingEmployee(u) && !isDeactivatedEmployee(u) && !u.portal_entry_confirmed_at),
    [users]
  );
  const completedSetupEmployees = useMemo(
    () => users.filter((u) => !isDeactivatedEmployee(u) && !!u.portal_entry_confirmed_at),
    [users]
  );

  // Team leads see only their own department here (a client-side approximation of what
  // employee_visible() already enforces server-side on every actual read/write) — exec/HoT see
  // everyone. Not a security boundary (RLS is), just keeping the list relevant to who's viewing.
  const manageableEmployees = useMemo(() => {
    const active = users.filter(isActiveEmployee);
    const scoped =
      currentUser.role === 'executive' || currentUser.role === 'head_of_technical'
        ? active
        : active.filter((u) => u.team === currentUser.team || u.manager_id === currentUser.id || u.id === currentUser.id);
    return scoped;
  }, [users, currentUser]);

  // Live-assignment counts for the role-change warning (point 4) — checked whenever the draft's
  // role differs from the employee's current one, right before actually saving.
  const liveAssignmentCounts = (userId: string) => {
    const activeClients = clients.filter((c) => c.am_agent_id === userId).length;
    const openTasks = tasks.filter((t) => t.assigned_to === userId && !isTaskDone(t.status)).length;
    return { activeClients, openTasks };
  };

  const startEdit = (u: UserRecord) => {
    setEditingId(u.id);
    setEditDraft({ name: u.name, email: u.email, role: u.role, team: u.team, capacity_limit: u.capacity_limit });
    setEditError(null);
    setRoleChangeWarning(null);
  };

  const startEditFromStatus = (u: UserRecord) => {
    startEdit(u);
    requestAnimationFrame(() => {
      document.getElementById(`manage-employee-${u.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const handleSaveEdit = async (originalRole: UserRole) => {
    if (!editingId) return;
    setEditError(null);

    // Non-blocking warning (point 4): shown once, saved through on a second click.
    if (editDraft.role && editDraft.role !== originalRole && !roleChangeWarning) {
      const { activeClients, openTasks } = liveAssignmentCounts(editingId);
      if (activeClients > 0 || openTasks > 0) {
        setRoleChangeWarning(
          `This employee has ${activeClients} active client assignment${activeClients === 1 ? '' : 's'} and ${openTasks} open task${openTasks === 1 ? '' : 's'} — changing their role won't reassign these. Click Save again to confirm.`
        );
        return;
      }
    }

    setIsSavingEdit(true);
    try {
      await onUpdateEmployee(editingId, editDraft);
      setEditingId(null);
      setRoleChangeWarning(null);
    } catch (err: any) {
      setEditError(err?.message || 'Unable to save changes.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeactivate = async (userId: string) => {
    setDeactivateError(null);
    setIsDeactivating(true);
    try {
      await onDeactivateEmployee(userId);
      setDeactivatingId(null);
    } catch (err: any) {
      setDeactivateError(err?.message || 'Unable to deactivate this employee.');
    } finally {
      setIsDeactivating(false);
    }
  };

  return (
    <div className="employee-admin-hub space-y-6">
      {canAddEmployees && (
      <>
      <div className="p-4 rounded-2xl border border-purple-900/30 bg-[#161224]/80">
        <div className="flex items-center justify-between gap-3 mb-1">
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0"
              style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
            >
              <UserPlus className="employee-add-icon w-4.5 h-4.5 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Add Employee</h2>
              <p className="text-[11px] text-stone-400">Executive / Head of Technical only</p>
            </div>
          </div>
          {canManageRolesAndDepartments && (
            <button
              onClick={() => {
                setRolesAdminInitialView('departments');
                setIsRolesAdminOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold text-purple-300 hover:text-white bg-purple-900/20 hover:bg-purple-800/40 border border-purple-700/30 transition-all shrink-0"
            >
              <Shield className="w-3.5 h-3.5" />
              Manage Roles &amp; Departments
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => setMode('single')}
          className={`flex-1 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
            mode === 'single' ? 'filled-purple-action text-white shadow' : 'text-stone-400 hover:text-stone-200'
          }`}
          style={{ background: mode === 'single' ? 'var(--gradient-badge)' : 'rgba(255,255,255,0.04)' }}
        >
          Single Employee
        </button>
        <button
          onClick={() => setMode('bulk')}
          className={`flex-1 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
            mode === 'bulk' ? 'filled-purple-action text-white shadow' : 'text-stone-400 hover:text-stone-200'
          }`}
          style={{ background: mode === 'bulk' ? 'var(--gradient-badge)' : 'rgba(255,255,255,0.04)' }}
        >
          Bulk Upload (CSV / Excel)
        </button>
      </div>

      {mode === 'single' ? (
        <form onSubmit={handleSubmit} className="p-5 rounded-2xl border border-purple-900/30 bg-[#161224]/80 space-y-4">
          {formError && (
            <div className="p-3 rounded-xl text-xs flex items-center gap-2" style={{ background: 'rgba(245,163,163,0.12)', color: 'var(--roas-bad)', border: '1px solid var(--roas-bad)' }}>
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {formError}
            </div>
          )}
          {formSuccess && (
            <div className="p-3 rounded-xl text-xs flex items-center gap-2" style={{ background: 'rgba(169,245,193,0.12)', color: 'var(--roas-good)', border: '1px solid var(--roas-good)' }}>
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              {formSuccess}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Full Name *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} disabled={isSubmitting} className={inputClass} placeholder="e.g. Fatima Al-Sayed" required />
            </div>
            <div>
              <label className={labelClass}>Email *</label>
              <input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} disabled={isSubmitting} className={`${inputClass} font-mono`} placeholder="name@agency.com" required />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Role *</label>
              <select
                value={role}
                onChange={(e) => {
                  if (e.target.value === NEW_ROLE_OPTION) {
                    setRolesAdminInitialView('roles');
                    setIsRolesAdminOpen(true);
                    return;
                  }
                  handleRoleChange(e.target.value as UserRole);
                }}
                disabled={isSubmitting}
                className={`${inputClass} cursor-pointer`}
              >
                {VALID_ROLES.map((r) => (
                  <option key={r} value={r} className="bg-stone-900">
                    {getRoleInfo(r).englishTitle}
                  </option>
                ))}
                {canManageRolesAndDepartments && (
                  <option value={NEW_ROLE_OPTION} className="bg-stone-900 text-purple-300">
                    + New role…
                  </option>
                )}
              </select>
            </div>
            <div>
              <label className={labelClass}>Team</label>
              <select
                value={team}
                onChange={(e) => {
                  if (e.target.value === NEW_DEPARTMENT_OPTION) {
                    setRolesAdminInitialView('departments');
                    setIsRolesAdminOpen(true);
                    return;
                  }
                  setTeam(e.target.value);
                }}
                disabled={isSubmitting}
                className={`${inputClass} cursor-pointer`}
              >
                {roleTeamOptions.map((t) => (
                  <option key={t} value={t} className="bg-stone-900">
                    {t}
                  </option>
                ))}
                {canManageRolesAndDepartments && (
                  <option value={NEW_DEPARTMENT_OPTION} className="bg-stone-900 text-purple-300">
                    + New department…
                  </option>
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Manager (optional)</label>
              <select value={managerId} onChange={(e) => setManagerId(e.target.value)} disabled={isSubmitting} className={`${inputClass} cursor-pointer`}>
                <option value="" className="bg-stone-900">
                  -- None --
                </option>
                {managerCandidates.map((m) => (
                  <option key={m.id} value={m.id} className="bg-stone-900">
                    {m.name} ({getRoleInfo(m.role).englishTitle})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Capacity Limit (optional)</label>
              <input
                type="number"
                min={0}
                value={capacityLimit}
                onChange={(e) => setCapacityLimit(e.target.value === '' ? '' : Number(e.target.value))}
                disabled={isSubmitting}
                className={inputClass}
                placeholder="e.g. 8"
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={isSubmitting}
              className="filled-purple-action px-5 py-2.5 rounded-xl text-xs font-bold text-white shadow-lg transition-all disabled:opacity-50 flex items-center gap-2"
              style={{ background: 'var(--gradient-badge)', border: '1px solid var(--border-strong)' }}
            >
              {isSubmitting ? <Loader2 className="employee-add-icon w-3.5 h-3.5 animate-spin text-white" /> : <UserPlus className="employee-add-icon w-3.5 h-3.5 text-white" />}
              <span className="text-white">{isSubmitting ? 'Adding...' : 'Add Employee'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="p-5 rounded-2xl border border-purple-900/30 bg-[#161224]/80 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-xs text-stone-400">
              Columns: <code className="font-mono">{CSV_TEMPLATE_HEADERS.join(', ')}</code> (name, email, and role are
              required; the rest are optional).
            </p>
            <button
              onClick={downloadTemplate}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-purple-200 bg-purple-900/40 hover:bg-purple-800/60 hover:text-white border border-purple-700/40 transition-all"
            >
              <Download className="w-3.5 h-3.5" />
              Download CSV Template
            </button>
          </div>

          <input ref={fileInputRef} type="file" accept=".csv,.xlsx,.xls" onChange={handleFileSelect} className="hidden" />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isProcessingFile}
            className="w-full flex flex-col items-center justify-center gap-2 py-8 rounded-xl border-2 border-dashed border-purple-900/50 hover:border-purple-500/60 transition-all disabled:opacity-50"
          >
            {isProcessingFile ? (
              <Loader2 className="w-6 h-6 text-purple-400 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-6 h-6 text-purple-400" />
            )}
            <span className="text-xs font-bold text-white">
              {isProcessingFile ? 'Processing...' : 'Click to select a .csv or .xlsx file'}
            </span>
            <span className="text-[11px] text-stone-500 flex items-center gap-1">
              <Upload className="w-3 h-3" /> Rows are inserted one at a time — a bad row is skipped and reported, not fatal.
            </span>
          </button>

          {bulkFileError && (
            <div className="p-3 rounded-xl text-xs flex items-center gap-2" style={{ background: 'rgba(245,163,163,0.12)', color: 'var(--roas-bad)', border: '1px solid var(--roas-bad)' }}>
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {bulkFileError}
            </div>
          )}

          {bulkResults && (
            <div className="space-y-2">
              <div className="flex gap-3 text-[11px]">
                <span className="text-emerald-400 font-bold">{bulkResults.filter((r) => r.status === 'added').length} added</span>
                <span className="text-amber-400 font-bold">{bulkResults.filter((r) => r.status === 'skipped').length} skipped</span>
                <span className="text-red-400 font-bold">{bulkResults.filter((r) => r.status === 'failed').length} failed</span>
              </div>
              <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-purple-900/30 custom-scrollbar">
                <table className="w-full min-w-[560px] text-[11px]">
                  <thead className="sticky top-0 bg-[#1a1428]">
                    <tr className="text-left text-stone-400">
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Email</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bulkResults.map((r) => (
                      <tr key={r.row} className="border-t border-purple-900/20">
                        <td className="px-3 py-1.5 text-stone-500 font-mono">{r.row}</td>
                        <td className="px-3 py-1.5 text-white">{r.name || '—'}</td>
                        <td className="px-3 py-1.5 text-stone-300 font-mono">{r.email || '—'}</td>
                        <td className="px-3 py-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              r.status === 'added' ? 'text-emerald-400 bg-emerald-500/10' : r.status === 'skipped' ? 'text-amber-400 bg-amber-500/10' : 'text-red-400 bg-red-500/10'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-stone-400">{r.reason || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {pendingEmployees.length > 0 && (
        <div className="p-4 rounded-2xl border border-amber-700/30 bg-[#161224]/80">
          <h3 className="text-xs font-bold text-white flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-amber-400" />
            Pending Employees ({pendingEmployees.length})
          </h3>
          <div className="space-y-1.5">
            {pendingEmployees.map((u) => (
              <div key={u.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 px-3 py-2 rounded-lg bg-black/20 text-xs">
                <div className="min-w-0">
                  <span className="text-white font-semibold">{u.name}</span>
                  <span className="text-stone-500 sm:ml-2 block sm:inline break-all">{u.email}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-stone-400">{getRoleInfo(u.role).englishTitle}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold text-amber-400 bg-amber-500/10">Pending</span>
                  {canAddEmployees && (
                    <button
                      onClick={() => handleSendInvitation(u)}
                      disabled={sendingInvitationId === u.id}
                      className="px-2.5 py-1 rounded-lg text-[10px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50 shrink-0"
                    >
                      {sendingInvitationId === u.id ? 'Sending...' : 'Send Invitation'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* A linked Auth account exists, but an authorized administrator has not explicitly
          confirmed portal entry. Recent activity and impersonation do not change this state. */}
      {awaitingSetupEmployees.length > 0 && (
        <div className="p-4 rounded-2xl border border-sky-700/30 bg-[#161224]/80">
          <h3 className="text-xs font-bold text-white flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-sky-400" />
            Awaiting Setup ({awaitingSetupEmployees.length})
          </h3>
          <div className="space-y-1.5">
            {awaitingSetupEmployees.map((u) => (
              <div key={u.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 px-3 py-2 rounded-lg bg-black/20 text-xs">
                <div className="min-w-0">
                  <span className="text-white font-semibold">{u.name}</span>
                  <span className="text-stone-500 sm:ml-2 block sm:inline break-all">{u.email}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-stone-400">{getRoleInfo(u.role).englishTitle}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold text-sky-400 bg-sky-500/10">Awaiting Setup</span>
                  {canAddEmployees && (
                    <>
                      <button
                        onClick={() => handleSendInvitation(u)}
                        disabled={sendingInvitationId === u.id}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50 shrink-0"
                      >
                        {sendingInvitationId === u.id ? 'Sending...' : 'Resend Invitation'}
                      </button>
                      <button
                        onClick={() => void handleMarkDone(u)}
                        disabled={confirmingPortalEntryId !== null}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 shrink-0"
                      >
                        {confirmingPortalEntryId === u.id ? 'Confirming...' : 'Mark Done'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {completedSetupEmployees.length > 0 && (
        <div className="p-4 rounded-2xl border border-emerald-700/30 bg-[#161224]/80">
          <h3 className="text-xs font-bold text-white flex items-center gap-2 mb-3">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            Done ({completedSetupEmployees.length})
          </h3>
          <div className="space-y-1.5">
            {completedSetupEmployees.map((u) => (
              <div key={u.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 px-3 py-2 rounded-lg bg-black/20 text-xs">
                <div className="min-w-0">
                  <span className="text-white font-semibold">{u.name}</span>
                  <span className="text-stone-500 sm:ml-2 block sm:inline break-all">{u.email}</span>
                </div>
                <div className="flex flex-wrap items-center sm:justify-end gap-2">
                  <span className="text-stone-400">{getRoleInfo(u.role).englishTitle}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold text-emerald-400 bg-emerald-500/10">Done</span>
                  {canManageEmployees && (
                    <button
                      onClick={() => startEditFromStatus(u)}
                      className="px-2.5 py-1 rounded-lg text-[10px] font-bold text-purple-200 bg-purple-900/50 hover:bg-purple-800/60 shrink-0"
                    >
                      Edit Employee
                    </button>
                  )}
                  {canAddEmployees && (
                    <button
                      onClick={() => handleSendInvitation(u)}
                      disabled={sendingInvitationId === u.id}
                      className="px-2.5 py-1 rounded-lg text-[10px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50 shrink-0"
                    >
                      {sendingInvitationId === u.id ? 'Sending...' : 'Resend Invitation'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {portalEntryError && (
        <div className="p-3 rounded-xl text-xs flex items-center gap-2" style={{ background: 'rgba(245,163,163,0.12)', color: 'var(--roas-bad)', border: '1px solid var(--roas-bad)' }}>
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          {portalEntryError}
        </div>
      )}

      {invitationError && (
        <div className="p-3 rounded-xl text-xs flex items-center gap-2" style={{ background: 'rgba(245,163,163,0.12)', color: 'var(--roas-bad)', border: '1px solid var(--roas-bad)' }}>
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          {invitationError}
        </div>
      )}

      {invitationResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl border border-purple-600/50 bg-[#1b1428] p-6 text-white shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold">
                {invitationResult.wasNewAccount ? 'Invitation ready' : 'New invitation link ready'}
              </h3>
              <button
                onClick={() => setInvitationResult(null)}
                className="p-1 rounded-lg text-stone-400 hover:text-white"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-2 text-xs text-stone-300">
              For <strong>{invitationResult.employee.name}</strong> ({invitationResult.employee.email}). Copy this
              link and send it to them yourself (WhatsApp, email, etc.) — it is single-use and does not expose or
              change their password.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <input
                readOnly
                value={invitationResult.actionLink}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3 py-2 rounded-xl text-xs bg-stone-900/80 border border-stone-800 text-white focus:outline-none"
              />
              <button
                onClick={() => void copyInvitationLink()}
                className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-purple-600 hover:bg-purple-500 shrink-0"
              >
                {linkCopied ? 'Copied ✓' : 'Copy'}
              </button>
            </div>
          </div>
        </div>
      )}
      </>
      )}

      {canManageEmployees && (
        <div className="p-4 rounded-2xl border border-purple-900/30 bg-[#161224]/80">
          <h2 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
            <Pencil className="w-4 h-4 text-purple-400" />
            Manage Employees ({manageableEmployees.length})
          </h2>
          <div className="space-y-1.5">
            {manageableEmployees.map((u) => {
              const isEditing = editingId === u.id;
              return (
                <div id={`manage-employee-${u.id}`} key={u.id} className="p-2.5 rounded-lg bg-black/20 text-xs space-y-2">
                  {isEditing ? (
                    <div className="space-y-2">
                      {editError && (
                        <div className="p-2 rounded-lg text-[11px] bg-red-950/30 text-red-300 border border-red-800/40">{editError}</div>
                      )}
                      {roleChangeWarning && (
                        <div className="p-2 rounded-lg text-[11px] bg-amber-950/30 text-amber-300 border border-amber-800/40 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{roleChangeWarning}</span>
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={editDraft.name || ''}
                          onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                          className={inputClass}
                          placeholder="Name"
                        />
                        <input
                          type="email"
                          dir="ltr"
                          value={editDraft.email || ''}
                          onChange={(e) => setEditDraft((d) => ({ ...d, email: e.target.value }))}
                          className={`${inputClass} font-mono`}
                          placeholder="Email"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={editDraft.role || u.role}
                          onChange={(e) => setEditDraft((d) => ({ ...d, role: e.target.value as UserRole }))}
                          className={`${inputClass} cursor-pointer`}
                        >
                          {/* Mirrors users_update_guard_trigger's rule 4 (confirmed gap this
                              closes: this dropdown previously offered every role to every caller
                              who can reach this form, including team leads — the trigger would
                              reject most of those choices server-side, but only after a failed
                              save). u.role is always included even if outside the caller's own
                              assignable set, so leaving it unchanged stays possible. */}
                          {assignableRolesFor(currentUser.role, u.role, VALID_ROLES).map((r) => (
                            <option key={r} value={r} className="bg-stone-900">{getRoleInfo(r).englishTitle}</option>
                          ))}
                        </select>
                        <select
                          value={editDraft.team ?? u.team ?? ''}
                          onChange={(e) => setEditDraft((d) => ({ ...d, team: e.target.value }))}
                          className={`${inputClass} cursor-pointer`}
                        >
                          {teamOptionsFor(editDraft.team ?? u.team ?? '').map((t) => (
                            <option key={t} value={t} className="bg-stone-900">
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        type="number"
                        min={0}
                        value={editDraft.capacity_limit ?? ''}
                        onChange={(e) => setEditDraft((d) => ({ ...d, capacity_limit: e.target.value === '' ? null : Number(e.target.value) }))}
                        className={inputClass}
                        placeholder="Capacity limit"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => { setEditingId(null); setRoleChangeWarning(null); setEditError(null); }}
                          className="secondary-action px-2.5 py-1.5 rounded-lg text-[11px] text-stone-400 hover:text-white"
                        >
                          <X className="w-3.5 h-3.5 inline mr-1" />
                          Cancel
                        </button>
                        <button
                          onClick={() => handleSaveEdit(u.role)}
                          disabled={isSavingEdit}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-purple-600 hover:bg-purple-500 disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          {roleChangeWarning ? 'Confirm & Save' : 'Save'}
                        </button>
                      </div>
                    </div>
                  ) : deactivatingId === u.id ? (
                    <div className="space-y-2">
                      {deactivateError && (
                        <div className="p-2 rounded-lg text-[11px] bg-red-950/30 text-red-300 border border-red-800/40">{deactivateError}</div>
                      )}
                      <p className="text-[11px] text-amber-300 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        Deactivate {u.name}? Their open tasks become unassigned, they're removed from every
                        active-employee picker, and their login is banned. Historical records keep their name — this
                        is permanent but not a delete.
                      </p>
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => { setDeactivatingId(null); setDeactivateError(null); }}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] text-stone-400 hover:text-white"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => handleDeactivate(u.id)}
                          disabled={isDeactivating}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-red-600 hover:bg-red-500 disabled:opacity-50"
                        >
                          {isDeactivating ? 'Deactivating...' : 'Confirm Deactivate'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2">
                      <div className="min-w-0">
                        <span className="text-white font-semibold">{u.name}</span>
                        <span className="text-stone-500 sm:ml-2 block sm:inline break-all">{u.email}</span>
                        <span className="text-stone-400 sm:ml-2 block sm:inline">{getRoleInfo(u.role).englishTitle}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {/* Mirrors employee_manageable() (20261101700000_users_edit_scope_hardening.sql) —
                            a team lead only edits/deactivates within their own department's set; exec/HoT
                            unaffected (canManageEmployee returns true for them unconditionally). */}
                        {canManageEmployee(currentUser, u) && (
                          <button
                            onClick={() => startEdit(u)}
                            className="p-1.5 rounded-lg text-purple-300 hover:text-white hover:bg-purple-900/40"
                            title="Edit"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {u.id !== currentUser.id && canManageEmployee(currentUser, u) && (
                          <button
                            onClick={() => { setDeactivatingId(u.id); setDeactivateError(null); }}
                            className="p-1.5 rounded-lg text-stone-500 hover:text-red-400 hover:bg-red-950/30"
                            title="Deactivate"
                          >
                            <UserX className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {canManageEmployees && deactivatedEmployees.length > 0 && (
        <div className="p-4 rounded-2xl border border-stone-800 bg-[#161224]/80">
          <h3 className="text-xs font-bold text-stone-400 flex items-center gap-2 mb-3">
            <UserX className="w-4 h-4 text-stone-500" />
            Deactivated Employees ({deactivatedEmployees.length})
          </h3>
          <div className="space-y-1.5">
            {deactivatedEmployees.map((u) => (
              <div key={u.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2 px-3 py-2 rounded-lg bg-black/20 text-xs opacity-60">
                <div className="min-w-0">
                  <span className="text-stone-300 font-semibold">{u.name}</span>
                  <span className="text-stone-500 sm:ml-2 block sm:inline break-all">{u.email}</span>
                </div>
                <span className="text-stone-500 shrink-0">{getRoleInfo(u.role).englishTitle}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {canManageRolesAndDepartments && isRolesAdminOpen && (
        <RolesAndDepartmentsAdmin
          currentUserId={currentUser.id}
          users={users}
          initialView={rolesAdminInitialView}
          onClose={() => setIsRolesAdminOpen(false)}
          onDataChanged={onCustomRolesDataChanged}
          onRoleCreated={(roleId) => handleRoleChange(roleId)}
          onDepartmentCreated={(primaryTeamValue) => setTeam(primaryTeamValue)}
        />
      )}
    </div>
  );
};
