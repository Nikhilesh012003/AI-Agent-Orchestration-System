import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileText,
  FolderGit2,
  Play,
  RefreshCw,
  Search,
  Ticket,
  X,
} from 'lucide-react';
import type {
  ModulesStatus,
  RedmineIssueSummary,
  TicketDocMeta,
  TicketTrack,
} from '../types/workflow';

export interface LoadedTicketPayload {
  ticketId: string;
  title: string;
  track: TicketTrack;
  moduleId: string;
  moduleName: string;
  brief: string;
  autoRun: boolean;
}

interface TicketExplorerModalProps {
  open: boolean;
  redmineConfigured: boolean;
  modulesStatus: ModulesStatus;
  docsRefreshToken: number;
  onClose: () => void;
  onLoadTicket: (payload: LoadedTicketPayload) => void;
}

const TRACK_OPTIONS: TicketTrack[] = [
  'BR',
  'Program',
  'Task',
  'Support',
  'Technical Requirement',
];

const DEMO_TICKETS: Array<RedmineIssueSummary & { suggestedTrack: TicketTrack; suggestedModule: string; fullDetail: string }> = [
  {
    id: 2048,
    subject: 'Bulk CSV export times out after 30s and freezes download spinner',
    project: 'Portal Core',
    tracker: 'Support',
    status: 'In Progress',
    priority: 'High',
    assignedTo: 'You (Demo)',
    updatedOn: '2026-12-29',
    descriptionPreview: 'Exporting >5,000 rows from Reports -> Export CSV hits a 30s timeout with no error state and allows duplicate requests.',
    isDemo: true,
    suggestedTrack: 'Support',
    suggestedModule: 'reports_export',
    fullDetail: `When exporting more than 5,000 rows from Reports -> Export CSV, the HTTP request times out after 30 seconds. The browser spinner never clears, no error banner appears, and clicking Export again triggers a duplicate background query.\n\nExpected:\n- Stream rows in bounded chunks or fail cleanly with a Retry button.\n- Disable duplicate clicks while an export is in flight.`,
  },
  {
    id: 2061,
    subject: 'Add GST rounding rules and credit-note reconciliation for Q1 invoices',
    project: 'Billing',
    tracker: 'Business Requirement',
    status: 'New',
    priority: 'High',
    assignedTo: 'You (Demo)',
    updatedOn: '2026-12-28',
    descriptionPreview: 'Business requested line-item tax rounding to match ledger totals on partial credit notes.',
    isDemo: true,
    suggestedTrack: 'BR',
    suggestedModule: 'billing',
    fullDetail: `Requirement:\nMatch invoice tax totals with accounting ledger exports when partial credit notes are applied.\n\nAcceptance Criteria:\n- Apply half-up rounding at line-item level.\n- Show rounding delta explicitly on reconciled statements.`,
  },
  {
    id: 2074,
    subject: 'Refresh token rotation fails silently across concurrent browser tabs',
    project: 'Auth Service',
    tracker: 'Technical Requirement',
    status: 'Open',
    priority: 'Urgent',
    assignedTo: 'Platform Team',
    updatedOn: '2026-12-27',
    descriptionPreview: 'Two tabs hitting /auth/refresh together revoke each other’s rotating token and log the user out.',
    isDemo: true,
    suggestedTrack: 'Technical Requirement',
    suggestedModule: 'auth_service',
    fullDetail: `Technical Issue:\nConcurrent tabs trigger parallel refresh requests with the same token family, causing the second request to fail reuse detection and invalidate the session.\n\nGoal:\nIntroduce a short idempotency grace window or cross-tab mutex without weakening token theft detection.`,
  },
  {
    id: 2089,
    subject: 'Q1 Customer Self-Service Upgrade Program — Phase 2 Rollout',
    project: 'Portal Core',
    tracker: 'Program',
    status: 'Open',
    priority: 'Normal',
    assignedTo: 'You (Demo)',
    updatedOn: '2026-12-26',
    descriptionPreview: 'Coordinate backend plan-change endpoints, billing proration hooks, and support runbook updates.',
    isDemo: true,
    suggestedTrack: 'Program',
    suggestedModule: 'portal_core',
    fullDetail: `Program Scope:\nDeliver Phase 2 of self-service plan upgrades across Portal Core, Billing, and Support Tools.\n\nDeliverables:\n- Feature-flagged upgrade flow\n- Rollback checklist & operator MD documentation\n- Zero downtime migration plan`,
  },
  {
    id: 2103,
    subject: 'Clean up stale export temp files older than 24 hours via scheduled job',
    project: 'Support Tools',
    tracker: 'Task',
    status: 'Open',
    priority: 'Low',
    assignedTo: 'Operations',
    updatedOn: '2026-12-25',
    descriptionPreview: 'Disk usage slowly climbs on worker nodes because failed export scratch files are never pruned.',
    isDemo: true,
    suggestedTrack: 'Task',
    suggestedModule: 'support_tools',
    fullDetail: `Task:\nAdd a bounded cleanup routine that removes orphaned export temp files older than 24 hours while skipping active locks.\n\nSafety:\nMust dry-run log counts before deleting and never touch files outside the export scratch directory.`,
  },
];

function inferTrackFromTracker(tracker: string): TicketTrack {
  const t = tracker.toLowerCase();
  if (t.includes('business') || t === 'br' || t.includes('requirement') && t.includes('biz')) return 'BR';
  if (t.includes('program') || t.includes('epic') || t.includes('initiative')) return 'Program';
  if (t.includes('support') || t.includes('bug') || t.includes('incident') || t.includes('defect')) return 'Support';
  if (t.includes('tech') || t.includes('arch') || t.includes('infra') || t.includes('security')) return 'Technical Requirement';
  return 'Task';
}

export function TicketExplorerModal({
  open,
  redmineConfigured,
  modulesStatus,
  docsRefreshToken,
  onClose,
  onLoadTicket,
}: TicketExplorerModalProps) {
  const [tab, setTab] = useState<'assigned' | 'all' | 'docs'>('assigned');
  const [query, setQuery] = useState('');
  const [trackFilter, setTrackFilter] = useState<'All' | TicketTrack>('All');

  const [issues, setIssues] = useState<RedmineIssueSummary[]>([]);
  const [issuesLoading, setIssuesLoading] = useState(false);
  const [issuesError, setIssuesError] = useState<string | null>(null);
  const [selectedIssueId, setSelectedIssueId] = useState<number | null>(null);

  const [selectedTrack, setSelectedTrack] = useState<TicketTrack>('Support');
  const [selectedModuleId, setSelectedModuleId] = useState<string>('');
  const [loadingBrief, setLoadingBrief] = useState(false);

  const [docs, setDocs] = useState<TicketDocMeta[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [activeDocFile, setActiveDocFile] = useState<string | null>(null);
  const [activeDocContent, setActiveDocContent] = useState<string>('');

  const fetchIssues = useCallback(
    async (scope: 'assigned' | 'all', q: string) => {
      if (!redmineConfigured) {
        const filteredDemo = DEMO_TICKETS.filter((item) => {
          if (scope === 'assigned' && !item.assignedTo.includes('You')) return false;
          if (!q.trim()) return true;
          const lower = q.trim().toLowerCase();
          return (
            String(item.id).includes(lower) ||
            item.subject.toLowerCase().includes(lower) ||
            item.project.toLowerCase().includes(lower) ||
            item.descriptionPreview.toLowerCase().includes(lower)
          );
        });
        setIssues(filteredDemo);
        setIssuesError(null);
        setSelectedIssueId((prev) =>
          filteredDemo.some((i) => i.id === prev) ? prev : filteredDemo[0]?.id ?? null,
        );
        return;
      }

      setIssuesLoading(true);
      setIssuesError(null);
      try {
        const qs = new URLSearchParams({ scope, limit: '30' });
        if (q.trim()) qs.set('q', q.trim());
        const res = await fetch(`/api/redmine/issues?${qs.toString()}`);
        const data = (await res.json()) as { issues?: RedmineIssueSummary[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'Could not fetch Redmine tickets.');
        const list = Array.isArray(data.issues) ? data.issues : [];
        setIssues(list);
        setSelectedIssueId((prev) => (list.some((i) => i.id === prev) ? prev : list[0]?.id ?? null));
      } catch (err) {
        setIssuesError(err instanceof Error ? err.message : 'Failed to load tickets.');
        setIssues([]);
      } finally {
        setIssuesLoading(false);
      }
    },
    [redmineConfigured],
  );

  const fetchDocs = useCallback(async () => {
    setDocsLoading(true);
    setDocsError(null);
    try {
      const res = await fetch('/api/tickets/docs');
      const data = (await res.json()) as { docs?: TicketDocMeta[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not load saved Markdown docs.');
      const list = Array.isArray(data.docs) ? data.docs : [];
      setDocs(list);
      if (list.length > 0 && !activeDocFile) {
        setActiveDocFile(list[0].fileName);
      }
    } catch (err) {
      setDocsError(err instanceof Error ? err.message : 'Failed to load docs.');
    } finally {
      setDocsLoading(false);
    }
  }, [activeDocFile]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'docs') {
      void fetchDocs();
    } else {
      void fetchIssues(tab, query);
    }
  }, [open, tab, docsRefreshToken, fetchIssues, fetchDocs]);

  useEffect(() => {
    if (!open || tab !== 'docs' || !activeDocFile) return;
    let cancelled = false;
    fetch(`/api/tickets/docs/${encodeURIComponent(activeDocFile)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Could not read doc.'))))
      .then((data: { content?: string }) => {
        if (!cancelled) setActiveDocContent(data.content || '');
      })
      .catch(() => {
        if (!cancelled) setActiveDocContent('Could not read this Markdown document.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, activeDocFile]);

  const visibleIssues = useMemo(() => {
    return issues.filter((issue) => {
      if (trackFilter === 'All') return true;
      const detected =
        DEMO_TICKETS.find((d) => d.id === issue.id)?.suggestedTrack ||
        inferTrackFromTracker(issue.tracker);
      return detected === trackFilter;
    });
  }, [issues, trackFilter]);

  const selectedIssue = useMemo(
    () => visibleIssues.find((i) => i.id === selectedIssueId) || visibleIssues[0] || null,
    [visibleIssues, selectedIssueId],
  );

  useEffect(() => {
    if (!selectedIssue) return;
    const demo = DEMO_TICKETS.find((d) => d.id === selectedIssue.id);
    setSelectedTrack(demo ? demo.suggestedTrack : inferTrackFromTracker(selectedIssue.tracker));
    if (demo && modulesStatus.modules.some((m) => m.id === demo.suggestedModule)) {
      setSelectedModuleId(demo.suggestedModule);
    } else if (!selectedModuleId) {
      const matchedMod = modulesStatus.modules.find(
        (m) =>
          selectedIssue.project.toLowerCase().includes(m.label.toLowerCase()) ||
          selectedIssue.subject.toLowerCase().includes(m.label.toLowerCase()),
      );
      setSelectedModuleId(matchedMod?.id || modulesStatus.modules[0]?.id || '');
    }
  }, [selectedIssue?.id, modulesStatus.modules]);

  if (!open) return null;

  const handleLoadSelected = async (autoRun: boolean) => {
    if (!selectedIssue) return;
    setLoadingBrief(true);
    try {
      const moduleItem = modulesStatus.modules.find((m) => m.id === selectedModuleId);
      const moduleName = moduleItem ? moduleItem.label : selectedModuleId || 'Unassigned';
      let rawBrief = '';

      if (selectedIssue.isDemo) {
        const demo = DEMO_TICKETS.find((d) => d.id === selectedIssue.id);
        rawBrief = [
          `Redmine Ticket #${selectedIssue.id}: ${selectedIssue.subject}`,
          `Project: ${selectedIssue.project} | Tracker: ${selectedIssue.tracker} | Status: ${selectedIssue.status} | Priority: ${selectedIssue.priority}`,
          `Assigned To: ${selectedIssue.assignedTo}`,
          '',
          'Description:',
          demo?.fullDetail || selectedIssue.descriptionPreview,
        ].join('\n');
      } else {
        const res = await fetch(`/api/redmine/issues/${encodeURIComponent(String(selectedIssue.id))}`);
        const data = (await res.json()) as { issue?: { formattedBrief?: string }; error?: string };
        if (!res.ok || !data.issue?.formattedBrief) {
          throw new Error(data.error || 'Could not load full ticket details.');
        }
        rawBrief = data.issue.formattedBrief;
      }

      const fullBrief = [
        `[Selected Ticket Context]`,
        `Ticket ID: #${selectedIssue.id}`,
        `Work Track: ${selectedTrack}`,
        `Target Module: ${moduleName}${moduleItem?.rootLabel ? ` (repo: ${moduleItem.rootLabel})` : ''}`,
        '',
        rawBrief,
        '',
        `Required Deliverables:`,
        `1. Classify and confirm the ${selectedTrack} scope for module "${moduleName}".`,
        `2. Produce a minimal file-by-file fix/implementation plan with test cases.`,
        `3. Pause at Human Approval before posting updates, applying patches, or saving docs.`,
        `4. Draft a complete Markdown resolution doc (Requirement, Issue, What We Did, How We Fixed It, Where/Files, Verification, Prevention & Precautions for the Future).`,
      ].join('\n');

      onLoadTicket({
        ticketId: String(selectedIssue.id),
        title: selectedIssue.subject,
        track: selectedTrack,
        moduleId: selectedModuleId,
        moduleName,
        brief: fullBrief,
        autoRun,
      });
    } catch (err) {
      setIssuesError(err instanceof Error ? err.message : 'Failed to prepare ticket brief.');
    } finally {
      setLoadingBrief(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[var(--ui-overlay)] p-4">
      <div className="ui-card flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border shadow-2xl">
        {/* Header */}
        <div className="ui-divider-line flex items-center justify-between gap-3 border-b px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Ticket className="h-4.5 w-4.5 shrink-0 text-[var(--ui-accent-text)]" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[var(--ui-text-primary)] truncate">
                Tickets &amp; Resolution Records
              </h2>
              <p className="text-[11px] text-[var(--ui-text-faint)] truncate">
                {redmineConfigured
                  ? 'Connected to Redmine via server .env'
                  : 'Preview mode — connect REDMINE_BASE_URL & REDMINE_API_KEY in local .env for live tickets'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--ui-text-faint)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer shrink-0"
            aria-label="Close tickets explorer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs & Search */}
        <div className="ui-divider-line flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--ui-surface-muted)] p-1 border border-[var(--ui-border-subtle)]">
            {(
              [
                { id: 'assigned', label: 'Assigned to Me' },
                { id: 'all', label: 'Explore All' },
                { id: 'docs', label: 'Saved MD Docs' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-[var(--ui-surface)] text-[var(--ui-text-primary)] shadow-sm border border-[var(--ui-border)]'
                    : 'border border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab !== 'docs' ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void fetchIssues(tab, query);
              }}
            >
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ui-text-faint)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search ticket # or subject..."
                  className="ui-input w-56 rounded-md border py-1.5 pr-2.5 pl-8 text-xs outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={issuesLoading}
                className="ui-btn-outline flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${issuesLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => void fetchDocs()}
              disabled={docsLoading}
              className="ui-btn-outline flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${docsLoading ? 'animate-spin' : ''}`} />
              <span>Refresh Docs</span>
            </button>
          )}
        </div>

        {/* Body */}
        {tab !== 'docs' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Track Filter Chips */}
            <div className="ui-divider-line flex flex-wrap items-center gap-1.5 border-b px-5 py-2">
              <span className="mr-1 text-[11px] font-medium text-[var(--ui-text-faint)]">Track:</span>
              {(['All', ...TRACK_OPTIONS] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTrackFilter(t)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
                    trackFilter === t
                      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                      : 'ui-btn-outline'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {issuesError && (
              <div className="ui-alert-danger mx-5 mt-3 rounded-lg border px-3 py-2 text-xs">
                {issuesError}
              </div>
            )}

            <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[1.15fr_0.85fr]">
              {/* Ticket list */}
              <div className="studio-scroll overflow-y-auto border-b md:border-r md:border-b-0 border-[var(--ui-border-subtle)] p-3 space-y-2">
                {issuesLoading ? (
                  <p className="p-4 text-center text-xs text-[var(--ui-text-faint)]">
                    Loading tickets from Redmine…
                  </p>
                ) : visibleIssues.length === 0 ? (
                  <p className="p-4 text-center text-xs text-[var(--ui-text-faint)]">
                    No matching tickets found.
                  </p>
                ) : (
                  visibleIssues.map((issue) => {
                    const active = selectedIssue?.id === issue.id;
                    const demoTrack = DEMO_TICKETS.find((d) => d.id === issue.id)?.suggestedTrack;
                    return (
                      <button
                        key={issue.id}
                        type="button"
                        onClick={() => setSelectedIssueId(issue.id)}
                        className={`block w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
                            : 'ui-subtle hover:bg-[var(--ui-hover-surface)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono font-semibold text-[var(--ui-accent-text)]">
                            #{issue.id}
                          </span>
                          <span className="text-[var(--ui-text-faint)] truncate">
                            {issue.priority} · {issue.status}
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-semibold text-[var(--ui-text-primary)] line-clamp-2">
                          {issue.subject}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--ui-text-muted)]">
                          <span>{issue.project}</span>
                          <span>·</span>
                          <span>{demoTrack || issue.tracker}</span>
                          <span>·</span>
                          <span>{issue.assignedTo}</span>
                          {issue.isDemo && (
                            <span className="font-medium text-[var(--ui-warn-subtext)]">
                              · Demo
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Ticket Detail & Manual Assignment */}
              <div className="studio-scroll flex flex-col justify-between overflow-y-auto p-4 gap-4">
                {selectedIssue ? (
                  <>
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--ui-text-faint)]">
                          <span>Ticket #{selectedIssue.id}</span>
                          <span>·</span>
                          <span>{selectedIssue.updatedOn.slice(0, 10) || 'Recent'}</span>
                        </div>
                        <h3 className="mt-1 text-sm font-semibold text-[var(--ui-text-primary)]">
                          {selectedIssue.subject}
                        </h3>
                      </div>

                      <div className="ui-subtle rounded-lg border p-3 text-xs leading-relaxed text-[var(--ui-text-secondary)]">
                        {DEMO_TICKETS.find((d) => d.id === selectedIssue.id)?.fullDetail ||
                          selectedIssue.descriptionPreview ||
                          'No description preview available. Load into workflow to fetch full Redmine details and comments.'}
                      </div>

                      <div className="space-y-2.5 pt-1">
                        <label className="block space-y-1">
                          <span className="text-[11px] font-semibold text-[var(--ui-text-muted)]">
                            Work Track (manual override)
                          </span>
                          <select
                            value={selectedTrack}
                            onChange={(e) => setSelectedTrack(e.target.value as TicketTrack)}
                            className="ui-input w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          >
                            {TRACK_OPTIONS.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block space-y-1">
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ui-text-muted)]">
                            <FolderGit2 className="h-3.5 w-3.5" />
                            <span>Target Module Repo (.env.modules)</span>
                          </span>
                          <select
                            value={selectedModuleId}
                            onChange={(e) => setSelectedModuleId(e.target.value)}
                            className="ui-input w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                          >
                            <option value="">No module selected (plan only)</option>
                            {modulesStatus.modules.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label} ({m.rootLabel}){m.available ? '' : ' — path not found'}
                              </option>
                            ))}
                          </select>
                        </label>

                        {!modulesStatus.fileFound && (
                          <p className="text-[11px] leading-relaxed text-[var(--ui-text-faint)]">
                            Tip: Copy <span className="font-mono">.env.modules.example</span> to{' '}
                            <span className="font-mono">.env.modules</span> locally to map each module to its git repo folder.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="ui-divider-line flex flex-col gap-2 border-t pt-3 sm:flex-row">
                      <button
                        type="button"
                        disabled={loadingBrief}
                        onClick={() => void handleLoadSelected(false)}
                        className="ui-btn-outline flex-1 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50 cursor-pointer"
                      >
                        {loadingBrief ? 'Preparing…' : 'Load into Run Prompt'}
                      </button>
                      <button
                        type="button"
                        disabled={loadingBrief}
                        onClick={() => void handleLoadSelected(true)}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{loadingBrief ? 'Loading…' : 'Load & Run Plan'}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-[var(--ui-text-faint)]">
                    Select a ticket to assign its track and target module.
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* Saved Markdown Resolution Docs tab */
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[0.85fr_1.15fr]">
            <div className="studio-scroll overflow-y-auto border-b md:border-r md:border-b-0 border-[var(--ui-border-subtle)] p-3 space-y-2">
              <div className="px-1 text-[11px] text-[var(--ui-text-faint)]">
                Folder: <span className="font-mono">{modulesStatus.docsDirLabel}</span>
              </div>
              {docsError && (
                <div className="ui-alert-danger rounded-lg border px-3 py-2 text-xs">
                  {docsError}
                </div>
              )}
              {docsLoading ? (
                <p className="p-4 text-center text-xs text-[var(--ui-text-faint)]">
                  Loading saved records…
                </p>
              ) : docs.length === 0 ? (
                <div className="ui-subtle rounded-lg border p-4 text-xs leading-relaxed text-[var(--ui-text-muted)]">
                  No saved Markdown resolution docs yet. Run a ticket workflow and approve saving the{' '}
                  <strong>MD Documenter</strong> output to build your team knowledge base.
                </div>
              ) : (
                docs.map((doc) => {
                  const active = activeDocFile === doc.fileName;
                  return (
                    <button
                      key={doc.fileName}
                      type="button"
                      onClick={() => setActiveDocFile(doc.fileName)}
                      className={`block w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
                          : 'ui-subtle hover:bg-[var(--ui-hover-surface)]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--ui-accent-text)]" />
                        <span className="truncate">{doc.title}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-2 text-[10.5px] text-[var(--ui-text-faint)]">
                        {doc.ticketId && <span className="font-mono">#{doc.ticketId}</span>}
                        {doc.track && <span>{doc.track}</span>}
                        {doc.moduleId && <span>{doc.moduleId}</span>}
                        <span>{doc.updatedAt.slice(0, 10)}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="studio-scroll overflow-y-auto p-4">
              {activeDocFile && activeDocContent ? (
                <div className="space-y-2">
                  <div className="font-mono text-[11px] text-[var(--ui-text-faint)]">
                    {activeDocFile}
                  </div>
                  <pre className="ui-subtle whitespace-pre-wrap rounded-lg border p-3.5 font-mono text-xs leading-relaxed text-[var(--ui-text-primary)]">
                    {activeDocContent}
                  </pre>
                </div>
              ) : (
                <p className="text-xs text-[var(--ui-text-faint)]">
                  Select a saved resolution record to inspect requirements, root cause, fix details, and future precautions.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
