import { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { redactSecretsInText, scanForSecrets } from '../lib/redaction';

interface RunPromptModalProps {
  open: boolean;
  defaultPrompt: string;
  workflowName: string;
  localOnlyMode: boolean;
  redmineConfigured: boolean;
  onClose: () => void;
  onStart: (prompt: string, mode: 'live' | 'dry_run') => void;
}

export function RunPromptModal({
  open,
  defaultPrompt,
  workflowName,
  localOnlyMode,
  redmineConfigured,
  onClose,
  onStart,
}: RunPromptModalProps) {
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [runMode, setRunMode] = useState<'live' | 'dry_run'>('live');
  const [issueId, setIssueId] = useState('');
  const [fetchingIssue, setFetchingIssue] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPrompt(defaultPrompt);
      setRunMode('live');
      setIssueError(null);
    }
  }, [open, defaultPrompt]);

  if (!open) return null;

  const findings = runMode === 'live' ? scanForSecrets(prompt) : [];

  const handleFetchRedmine = async () => {
    const cleaned = issueId.trim().replace(/^#/, '');
    if (!cleaned) return;
    setFetchingIssue(true);
    setIssueError(null);
    try {
      const res = await fetch(`/api/redmine/issues/${encodeURIComponent(cleaned)}`);
      const data = (await res.json()) as { issue?: { formattedBrief?: string }; error?: string };
      if (!res.ok || !data.issue?.formattedBrief) {
        throw new Error(data.error || 'Could not load Redmine ticket.');
      }
      setPrompt(data.issue.formattedBrief);
    } catch (err) {
      setIssueError(err instanceof Error ? err.message : 'Ticket fetch failed.');
    } finally {
      setFetchingIssue(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[var(--ui-overlay)] p-4">
      <div className="ui-card w-full max-w-lg rounded-xl border shadow-2xl">
        <div className="ui-divider-line flex items-center justify-between border-b px-5 py-3.5">
          <h2 className="font-display text-base font-semibold text-[var(--ui-text-primary)]">
            Run {workflowName}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--ui-text-faint)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--ui-surface-muted)] p-1 border border-[var(--ui-border-subtle)]">
            <button
              type="button"
              onClick={() => setRunMode('live')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                runMode === 'live'
                  ? 'bg-[var(--ui-surface)] text-[var(--ui-text-primary)] shadow-sm border border-[var(--ui-border)]'
                  : 'border border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'
              }`}
            >
              Live Execution{localOnlyMode ? ' (Local Only)' : ''}
            </button>
            <button
              type="button"
              onClick={() => setRunMode('dry_run')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                runMode === 'dry_run'
                  ? 'bg-[var(--ui-surface)] text-[var(--ui-text-primary)] shadow-sm border border-[var(--ui-border)]'
                  : 'border border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'
              }`}
            >
              Dry Run (No API Calls)
            </button>
          </div>

          {redmineConfigured && (
            <div className="ui-subtle space-y-1.5 rounded-lg border p-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={issueId}
                  onChange={(e) => setIssueId(e.target.value)}
                  placeholder="Redmine Ticket # (e.g. 1042)"
                  className="ui-input min-w-0 flex-1 rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                />
                <button
                  type="button"
                  disabled={!issueId.trim() || fetchingIssue}
                  onClick={() => void handleFetchRedmine()}
                  className="ui-btn-solid rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  {fetchingIssue ? 'Loading…' : 'Fetch Ticket'}
                </button>
              </div>
              {issueError && (
                <p className="text-[11px] text-[var(--ui-danger-text)]">{issueError}</p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--ui-text-muted)]">Task Brief</span>
              <button
                type="button"
                onClick={() =>
                  setPrompt(`Redmine Ticket #2048: API timeout during bulk CSV export leaves download stuck at "Preparing..."
Project: Portal Core | Tracker: Bug | Status: Open | Priority: High
Author: QA Team | Assigned To: Engineering

Description:
When exporting more than 5,000 rows from Reports -> Export CSV, the HTTP request times out after 30 seconds. The browser spinner never clears, no error banner appears, and clicking Export again triggers a duplicate background query.

Steps to Reproduce:
1. Open Reports -> Monthly Activity Report.
2. Select a 90-day range (~8,500 rows).
3. Click "Export CSV" and wait 30+ seconds.

Expected Behavior:
- The export either streams in chunks without timing out or transitions cleanly to an error state with a Retry button.
- Duplicate clicks while an export is active are prevented.

Recent Comments:
- Priya (2026-12-28): Reproduced twice on staging; logs show DB query took 34s with no abort handling.
- Rahul (2026-12-29): Please keep memory usage bounded and do not alter existing CSV column headers.

Task:
Extract the ticket facts, diagnose the root cause, draft a minimal file-by-file fix plan with test cases, and pause at Human Approval before preparing the Redmine update note.`)
                }
                className="text-[11px] font-medium text-[var(--ui-accent-text)] hover:underline cursor-pointer"
              >
                Load Redmine test ticket
              </button>
            </div>
            <textarea
              rows={5}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the goal or input payload for the workflow..."
              className="studio-scroll ui-input w-full rounded-lg border px-3 py-2 text-sm leading-relaxed outline-none"
            />
          </div>

          {runMode === 'dry_run' && (
            <p className="ui-subtle rounded-lg border px-3 py-2 text-xs text-[var(--ui-text-muted)]">
              Simulates templates, deterministic branch rules, bounded loops, approval gates, and 3D packet flow without sending network requests.
            </p>
          )}

          {findings.length > 0 && (
            <div className="ui-alert-danger space-y-2 rounded-lg border p-3 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>Data Leak Guard flagged {findings.length} possible secret(s)</span>
              </div>
              <p className="text-[var(--ui-danger-subtext)]">
                Detected: {findings.map((f) => f.kind).join(', ')}. Redact sensitive values before sending to external model providers.
              </p>
            </div>
          )}
        </div>

        <div className="ui-divider-line flex items-center justify-end gap-2 border-t px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="ui-btn-outline rounded-lg border px-4 py-2 text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          {findings.length > 0 ? (
            <button
              type="button"
              onClick={() => onStart(redactSecretsInText(prompt.trim()), runMode)}
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
            >
              Redact &amp; Run
            </button>
          ) : (
            <button
              type="button"
              disabled={!prompt.trim()}
              onClick={() => onStart(prompt.trim(), runMode)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              {runMode === 'dry_run' ? 'Start Dry Run' : 'Start Execution'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface GenerateWorkflowModalProps {
  open: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onGenerate: (goal: string) => void;
}

export function GenerateWorkflowModal({
  open,
  busy,
  error,
  onClose,
  onGenerate,
}: GenerateWorkflowModalProps) {
  const [goal, setGoal] = useState('');

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[var(--ui-overlay)] p-4">
      <div className="ui-card w-full max-w-lg rounded-xl border shadow-2xl">
        <div className="ui-divider-line flex items-center justify-between border-b px-5 py-3.5">
          <h2 className="font-display text-base font-semibold text-[var(--ui-text-primary)]">
            Generate Workflow
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--ui-text-faint)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">
            Describe a multi-agent workflow goal and Gemini will assemble connected stations with branching rules directly in the 3D studio.
          </p>
          <textarea
            rows={4}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Example: Research incoming bug reports, route critical regressions to a root-cause analyst, validate the fix plan, and draft a release note."
            className="ui-input w-full rounded-lg border px-3 py-2 text-sm outline-none"
          />
          {error && (
            <div className="ui-alert-danger rounded-lg border px-3 py-2 text-xs">
              {error}
            </div>
          )}
        </div>

        <div className="ui-divider-line flex items-center justify-end gap-2 border-t px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="ui-btn-outline rounded-lg border px-4 py-2 text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!goal.trim() || busy}
            onClick={() => onGenerate(goal.trim())}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Generating…' : 'Create Workflow'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ui-overlay)] p-4">
      <div className="ui-card w-full max-w-sm rounded-xl border shadow-2xl">
        <div className="px-5 py-4 space-y-2">
          <h3 className="font-display text-sm font-semibold text-[var(--ui-text-primary)]">
            {title}
          </h3>
          <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">{message}</p>
        </div>
        <div className="ui-divider-line flex items-center justify-end gap-2 border-t px-5 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="ui-btn-outline rounded-lg border px-3.5 py-1.5 text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface PassphraseModalProps {
  open: boolean;
  mode: 'export' | 'import';
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (passphrase: string) => void;
}

export function PassphraseModal({
  open,
  mode,
  error,
  busy,
  onClose,
  onSubmit,
}: PassphraseModalProps) {
  const [passphrase, setPassphrase] = useState('');

  useEffect(() => {
    if (open) setPassphrase('');
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ui-overlay)] p-4">
      <div className="ui-card w-full max-w-sm rounded-xl border shadow-2xl">
        <div className="ui-divider-line flex items-center justify-between border-b px-5 py-3.5">
          <h3 className="font-display text-sm font-semibold text-[var(--ui-text-primary)]">
            {mode === 'export' ? 'Encrypt Export Bundle' : 'Unlock Encrypted Bundle'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--ui-text-faint)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">
            {mode === 'export'
              ? 'Encrypt this workflow bundle locally with AES-256-GCM before downloading. The passphrase never leaves your browser.'
              : 'Enter the passphrase used to encrypt this workflow bundle.'}
          </p>
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder={mode === 'export' ? 'Minimum 8 characters' : 'Bundle passphrase'}
            className="ui-input w-full rounded-lg border px-3 py-2 text-sm outline-none"
          />
          {error && (
            <div className="ui-alert-danger rounded-lg border px-3 py-2 text-xs">
              {error}
            </div>
          )}
        </div>

        <div className="ui-divider-line flex items-center justify-end gap-2 border-t px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="ui-btn-outline rounded-lg border px-3.5 py-1.5 text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || passphrase.length < (mode === 'export' ? 8 : 1)}
            onClick={() => onSubmit(passphrase)}
            className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Working…' : mode === 'export' ? 'Encrypt & Download' : 'Unlock & Import'}
          </button>
        </div>
      </div>
    </div>
  );
}
