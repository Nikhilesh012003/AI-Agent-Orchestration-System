import { useState } from 'react';
import {
  CheckCircle2,
  FileCode2,
  FileText,
  MessageSquarePlus,
} from 'lucide-react';
import type {
  ModuleRepoItem,
  RedmineStatus,
  RepoStatus,
  TicketTrack,
} from '../types/workflow';

interface ApprovedActionsPanelProps {
  defaultText: string;
  redmineStatus: RedmineStatus;
  repoStatus: RepoStatus;
  modules: ModuleRepoItem[];
  docsDirLabel: string;
  autoRedactOutbound: boolean;
  defaultTicketId?: string;
  defaultModuleId?: string;
  defaultTrack?: TicketTrack;
  defaultTitle?: string;
  onDocSaved?: () => void;
}

const TRACK_OPTIONS: TicketTrack[] = [
  'BR',
  'Program',
  'Task',
  'Support',
  'Technical Requirement',
];

export function ApprovedActionsPanel({
  defaultText,
  redmineStatus,
  repoStatus,
  modules,
  docsDirLabel,
  autoRedactOutbound,
  defaultTicketId = '',
  defaultModuleId = '',
  defaultTrack = 'Task',
  defaultTitle = '',
  onDocSaved,
}: ApprovedActionsPanelProps) {
  const [issueId, setIssueId] = useState(defaultTicketId);
  const [noteText, setNoteText] = useState(defaultText);
  const [redmineConfirmed, setRedmineConfirmed] = useState(false);
  const [redmineBusy, setRedmineBusy] = useState(false);
  const [redmineMsg, setRedmineMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [docTicketId, setDocTicketId] = useState(defaultTicketId || '2048');
  const [docTrack, setDocTrack] = useState<TicketTrack>(defaultTrack);
  const [docTitle, setDocTitle] = useState(defaultTitle || 'Resolution Record');
  const [docModuleId, setDocModuleId] = useState(defaultModuleId);
  const [docText, setDocText] = useState(defaultText);
  const [docConfirmed, setDocConfirmed] = useState(false);
  const [docBusy, setDocBusy] = useState(false);
  const [docMsg, setDocMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [selectedModuleId, setSelectedModuleId] = useState(defaultModuleId);
  const [repoPath, setRepoPath] = useState('');
  const [repoFiles, setRepoFiles] = useState<string[]>([]);
  const [currentContent, setCurrentContent] = useState<string | null>(null);
  const [patchContent, setPatchContent] = useState(defaultText);
  const [repoConfirmed, setRepoConfirmed] = useState(false);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoMsg, setRepoMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const availableModules = modules.filter((m) => m.available);
  const canPatch = repoStatus.enabled || availableModules.length > 0;

  const handleSaveDoc = async () => {
    if (!docConfirmed || !docText.trim()) return;
    setDocBusy(true);
    setDocMsg(null);
    try {
      const moduleName =
        modules.find((m) => m.id === docModuleId)?.label || docModuleId || 'Unassigned';
      const res = await fetch('/api/tickets/save-doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketId: docTicketId.trim().replace(/^#/, '') || 'draft',
          track: docTrack,
          moduleName,
          title: docTitle.trim() || 'Resolution Record',
          markdown: docText,
          approvedByHuman: true,
          autoRedactOutbound,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        fileName?: string;
        docsDirLabel?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not save Markdown doc.');
      setDocMsg({
        ok: true,
        text: `Saved ${data.fileName} to ${data.docsDirLabel || docsDirLabel}.`,
      });
      setDocConfirmed(false);
      onDocSaved?.();
    } catch (err) {
      setDocMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Save failed.',
      });
    } finally {
      setDocBusy(false);
    }
  };

  const handlePostComment = async () => {
    if (!redmineConfirmed || !issueId.trim() || !noteText.trim()) return;
    setRedmineBusy(true);
    setRedmineMsg(null);
    try {
      const res = await fetch(
        `/api/redmine/issues/${encodeURIComponent(issueId.trim().replace(/^#/, ''))}/comment`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            note: noteText,
            approvedByHuman: true,
            autoRedactOutbound,
          }),
        },
      );
      const data = (await res.json()) as { ok?: boolean; issueId?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not post comment.');
      setRedmineMsg({ ok: true, text: `Posted approved comment to Redmine #${data.issueId}.` });
      setRedmineConfirmed(false);
    } catch (err) {
      setRedmineMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to post comment.',
      });
    } finally {
      setRedmineBusy(false);
    }
  };

  const handleLoadFiles = async () => {
    try {
      const qs = new URLSearchParams({ prefix: repoPath.trim() });
      if (selectedModuleId) qs.set('moduleId', selectedModuleId);
      const res = await fetch(`/api/repo/files?${qs.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { files?: string[] };
        setRepoFiles(Array.isArray(data.files) ? data.files : []);
      }
    } catch {
      // Ignore transient error
    }
  };

  const handleLoadFile = async (rel: string) => {
    setRepoBusy(true);
    setRepoMsg(null);
    try {
      const qs = new URLSearchParams({ path: rel });
      if (selectedModuleId) qs.set('moduleId', selectedModuleId);
      const res = await fetch(`/api/repo/file?${qs.toString()}`);
      const data = (await res.json()) as {
        content?: string;
        relativePath?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not read file.');
      setRepoPath(data.relativePath || rel);
      setCurrentContent(data.content ?? '');
      setPatchContent(data.content ?? '');
    } catch (err) {
      setRepoMsg({ ok: false, text: err instanceof Error ? err.message : 'Read failed.' });
    } finally {
      setRepoBusy(false);
    }
  };

  const handleApplyPatch = async () => {
    if (!repoConfirmed || !repoPath.trim()) return;
    setRepoBusy(true);
    setRepoMsg(null);
    try {
      const res = await fetch('/api/repo/apply-patch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relativePath: repoPath.trim(),
          newContent: patchContent,
          moduleId: selectedModuleId || undefined,
          approvedByHuman: true,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        relativePath?: string;
        backupId?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Patch rejected.');
      setRepoMsg({
        ok: true,
        text: data.backupId
          ? `Saved ${data.relativePath} (backup ${data.backupId}).`
          : `Created ${data.relativePath}.`,
      });
      setCurrentContent(patchContent);
      setRepoConfirmed(false);
    } catch (err) {
      setRepoMsg({ ok: false, text: err instanceof Error ? err.message : 'Patch failed.' });
    } finally {
      setRepoBusy(false);
    }
  };

  return (
    <div className="ui-divider-line space-y-3 border-t pt-3">
      {/* Always-available Approved Markdown Resolution Doc Saver */}
      <div className="ui-subtle space-y-2 rounded-lg border p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
            <FileText className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" />
            <span>Save Resolution MD Doc</span>
          </div>
          <span className="font-mono text-[10px] text-[var(--ui-text-faint)] truncate max-w-[110px]">
            {docsDirLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="text"
            value={docTicketId}
            onChange={(e) => setDocTicketId(e.target.value)}
            placeholder="Ticket # (e.g. 2048)"
            className="ui-input rounded-md border px-2 py-1 font-mono text-[11px] outline-none"
          />
          <select
            value={docTrack}
            onChange={(e) => setDocTrack(e.target.value as TicketTrack)}
            className="ui-input rounded-md border px-2 py-1 text-[11px] outline-none"
          >
            {TRACK_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="text"
            value={docTitle}
            onChange={(e) => setDocTitle(e.target.value)}
            placeholder="Short title"
            className="ui-input rounded-md border px-2 py-1 text-[11px] outline-none"
          />
          <select
            value={docModuleId}
            onChange={(e) => setDocModuleId(e.target.value)}
            className="ui-input rounded-md border px-2 py-1 text-[11px] outline-none"
          >
            <option value="">Unassigned module</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} {m.available ? '' : '(missing)'}
              </option>
            ))}
          </select>
        </div>

        <textarea
          rows={4}
          value={docText}
          onChange={(e) => setDocText(e.target.value)}
          className="studio-scroll ui-input w-full rounded-md border px-2.5 py-1.5 font-mono text-[11px] outline-none"
        />

        <label className="flex cursor-pointer items-start gap-2 text-[11px] text-[var(--ui-text-secondary)]">
          <input
            type="checkbox"
            checked={docConfirmed}
            onChange={(e) => setDocConfirmed(e.target.checked)}
            className="mt-0.5 accent-blue-600"
          />
          <span>I reviewed this resolution note and approve saving it as a Markdown file.</span>
        </label>

        <button
          type="button"
          disabled={!docConfirmed || !docText.trim() || docBusy}
          onClick={() => void handleSaveDoc()}
          className="w-full rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
        >
          {docBusy ? 'Saving…' : 'Approve & Save .md Record'}
        </button>

        {docMsg && (
          <div
            className="flex items-start gap-1.5 text-[11px]"
            style={{
              color: docMsg.ok ? 'var(--ui-success-text)' : 'var(--ui-danger-text)',
            }}
          >
            {docMsg.ok && <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
            <span>{docMsg.text}</span>
          </div>
        )}
      </div>

      {redmineStatus.configured && (
        <div className="ui-subtle space-y-2 rounded-lg border p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
            <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" />
            <span>Post Approved Redmine Note</span>
          </div>
          <input
            type="text"
            value={issueId}
            onChange={(e) => setIssueId(e.target.value)}
            placeholder="Redmine ticket # (e.g. 1042)"
            className="ui-input w-full rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
          />
          <textarea
            rows={3}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            className="studio-scroll ui-input w-full rounded-md border px-2.5 py-1.5 font-mono text-[11px] outline-none"
          />
          <label className="flex cursor-pointer items-start gap-2 text-[11px] text-[var(--ui-text-secondary)]">
            <input
              type="checkbox"
              checked={redmineConfirmed}
              onChange={(e) => setRedmineConfirmed(e.target.checked)}
              className="mt-0.5 accent-blue-600"
            />
            <span>I reviewed this note and approve posting it to Redmine.</span>
          </label>
          <button
            type="button"
            disabled={!redmineConfirmed || !issueId.trim() || !noteText.trim() || redmineBusy}
            onClick={() => void handlePostComment()}
            className="w-full rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {redmineBusy ? 'Posting…' : 'Approve & Post Comment'}
          </button>
          {redmineMsg && (
            <div
              className="flex items-start gap-1.5 text-[11px]"
              style={{
                color: redmineMsg.ok ? 'var(--ui-success-text)' : 'var(--ui-danger-text)',
              }}
            >
              {redmineMsg.ok && <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>{redmineMsg.text}</span>
            </div>
          )}
        </div>
      )}

      {canPatch && (
        <div className="ui-subtle space-y-2 rounded-lg border p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
            <FileCode2 className="h-3.5 w-3.5 text-[var(--ui-success-text)]" />
            <span>
              Apply Approved Patch (
              {modules.find((m) => m.id === selectedModuleId)?.rootLabel || repoStatus.rootLabel})
            </span>
          </div>
          {availableModules.length > 0 && (
            <select
              value={selectedModuleId}
              onChange={(e) => setSelectedModuleId(e.target.value)}
              className="ui-input w-full rounded-md border px-2 py-1 text-[11px] outline-none"
            >
              {repoStatus.enabled && (
                <option value="">Default repo ({repoStatus.rootLabel})</option>
              )}
              {availableModules.map((m) => (
                <option key={m.id} value={m.id}>
                  Module: {m.label} ({m.rootLabel})
                </option>
              ))}
            </select>
          )}
          <div className="flex gap-1.5">
            <input
              type="text"
              value={repoPath}
              onChange={(e) => setRepoPath(e.target.value)}
              placeholder="Relative path (e.g. src/auth.ts)"
              className="ui-input min-w-0 flex-1 rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
            />
            <button
              type="button"
              onClick={() => void handleLoadFiles()}
              className="ui-btn-outline rounded-md border px-2 py-1.5 text-[11px] font-medium shrink-0 cursor-pointer"
            >
              Find
            </button>
            <button
              type="button"
              disabled={!repoPath.trim() || repoBusy}
              onClick={() => void handleLoadFile(repoPath.trim())}
              className="ui-btn-outline rounded-md border px-2 py-1.5 text-[11px] font-medium disabled:opacity-50 shrink-0 cursor-pointer"
            >
              Load
            </button>
          </div>
          {repoFiles.length > 0 && (
            <div className="studio-scroll ui-card max-h-24 overflow-y-auto rounded border p-1">
              {repoFiles.slice(0, 20).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => void handleLoadFile(f)}
                  className="block w-full truncate rounded px-2 py-1 text-left font-mono text-[10.5px] text-[var(--ui-text-secondary)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer"
                >
                  {f}
                </button>
              ))}
            </div>
          )}
          {currentContent !== null && (
            <details className="text-[11px]">
              <summary className="cursor-pointer font-medium text-[var(--ui-text-muted)]">
                View current file content ({currentContent.length} chars)
              </summary>
              <pre className="studio-scroll ui-card mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap rounded border p-2 font-mono text-[10.5px] text-[var(--ui-text-muted)]">
                {currentContent}
              </pre>
            </details>
          )}
          <textarea
            rows={4}
            value={patchContent}
            onChange={(e) => setPatchContent(e.target.value)}
            placeholder="Approved full file content to write..."
            className="studio-scroll ui-input w-full rounded-md border px-2.5 py-1.5 font-mono text-[11px] outline-none"
          />
          <label className="flex cursor-pointer items-start gap-2 text-[11px] text-[var(--ui-text-secondary)]">
            <input
              type="checkbox"
              checked={repoConfirmed}
              onChange={(e) => setRepoConfirmed(e.target.checked)}
              className="mt-0.5 accent-emerald-600"
            />
            <span>I reviewed this exact file content and approve writing it (backup saved first).</span>
          </label>
          <button
            type="button"
            disabled={!repoConfirmed || !repoPath.trim() || repoBusy}
            onClick={() => void handleApplyPatch()}
            className="w-full rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            {repoBusy ? 'Applying…' : 'Backup & Apply Patch'}
          </button>
          {repoMsg && (
            <div
              className="flex items-start gap-1.5 text-[11px]"
              style={{
                color: repoMsg.ok ? 'var(--ui-success-text)' : 'var(--ui-danger-text)',
              }}
            >
              {repoMsg.ok && <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>{repoMsg.text}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
