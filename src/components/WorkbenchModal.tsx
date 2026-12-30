import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileCode2,
  FilePlus2,
  FileText,
  FolderGit2,
  Hammer,
  Layers,
  Paperclip,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { computeLineDiff } from '../lib/diff';
import type {
  LocalSkillItem,
  ModulesStatus,
  PonytailLevel,
  ProviderDescriptor,
  ProviderId,
  RepoSearchHit,
  RepoStatus,
  TicketTrack,
  WorkbenchPlan,
  Workflow,
  WorkflowRun,
} from '../types/workflow';

interface ActiveTicketInfo {
  ticketId: string;
  title: string;
  track: TicketTrack;
  moduleId: string;
}

interface WorkbenchModalProps {
  open: boolean;
  activeTicketContext: ActiveTicketInfo | null;
  activeWorkflow: Workflow;
  workflows: Workflow[];
  activeRun: WorkflowRun | null;
  providers: ProviderDescriptor[];
  skills: LocalSkillItem[];
  modulesStatus: ModulesStatus;
  repoStatus: RepoStatus;
  ponytailLevel: PonytailLevel;
  defaultSkillIds: string[];
  localOnlyMode: boolean;
  autoRedactOutbound: boolean;
  onClose: () => void;
  onChangePonytailLevel: (level: PonytailLevel) => void;
  onToggleDefaultSkill: (skillId: string) => void;
  onHandoffPlan: (targetWorkflowId: string, planMarkdown: string) => void;
  onDocSaved: () => void;
}

type StageTab = 'context' | 'plan' | 'patch';

const PONYTAIL_DESCRIPTIONS: Record<PonytailLevel, string> = {
  off: 'Standard output — no extra minimal-diff constraint.',
  lite: 'Focused and pragmatic; avoid unnecessary bloat.',
  full: 'Minimal, surgical diffs; leave unrelated code untouched.',
  ultra: 'Absolute smallest working diff, strict YAGNI, zero speculative abstractions or unrelated edits.',
};

const TRACK_OPTIONS: TicketTrack[] = [
  'BR',
  'Program',
  'Task',
  'Support',
  'Technical Requirement',
];

function pickDefaultProvider(
  providers: ProviderDescriptor[],
  localOnlyMode: boolean,
): ProviderDescriptor {
  if (localOnlyMode) {
    return (
      providers.find((p) => p.id === 'ollama' && p.configured) ||
      providers.find((p) => p.id === 'ollama') ||
      providers.find((p) => p.id === 'custom' && p.configured) ||
      providers[0]
    );
  }
  return (
    providers.find((p) => p.id === 'custom' && p.configured) ||
    providers.find((p) => p.id === 'gemini' && p.configured) ||
    providers.find((p) => p.configured) ||
    providers[0]
  );
}

export function WorkbenchModal({
  open,
  activeTicketContext,
  activeWorkflow,
  workflows,
  activeRun,
  providers,
  skills,
  modulesStatus,
  repoStatus,
  ponytailLevel,
  defaultSkillIds,
  localOnlyMode,
  autoRedactOutbound,
  onClose,
  onChangePonytailLevel,
  onToggleDefaultSkill,
  onHandoffPlan,
  onDocSaved,
}: WorkbenchModalProps) {
  const [stage, setStage] = useState<StageTab>('context');

  // Provider / model selection
  const initialProvider = useMemo(
    () => pickDefaultProvider(providers, localOnlyMode),
    [providers, localOnlyMode],
  );
  const [providerId, setProviderId] = useState<ProviderId>(initialProvider?.id || 'gemini');
  const [modelId, setModelId] = useState<string>(initialProvider?.models[0]?.id || 'gemini-helium');

  // Stage 1: Context, module repo & skills
  const [brief, setBrief] = useState('');
  const [selectedModuleId, setSelectedModuleId] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [filePrefix, setFilePrefix] = useState('');
  const [repoFiles, setRepoFiles] = useState<string[]>([]);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<RepoSearchHit[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [attachedPaths, setAttachedPaths] = useState<string[]>([]);
  const [previewFile, setPreviewFile] = useState<{ path: string; content: string } | null>(null);

  // Stage 2: Plan & handoff
  const [plan, setPlan] = useState<WorkbenchPlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [handoffWorkflowId, setHandoffWorkflowId] = useState('');
  const [showRunOutputs, setShowRunOutputs] = useState(false);

  // Stage 3: Patch builder, diff review & MD save
  const [patchPath, setPatchPath] = useState('');
  const [patchAction, setPatchAction] = useState<'modify' | 'create'>('modify');
  const [patchInstructions, setPatchInstructions] = useState('');
  const [patchBusy, setPatchBusy] = useState(false);
  const [patchError, setPatchError] = useState<string | null>(null);
  const [patchSummary, setPatchSummary] = useState('');
  const [patchIsNewFile, setPatchIsNewFile] = useState(false);
  const [originalContent, setOriginalContent] = useState('');
  const [proposedContent, setProposedContent] = useState('');
  const [hasDraft, setHasDraft] = useState(false);
  const [patchViewMode, setPatchViewMode] = useState<'diff' | 'edit'>('diff');
  const [patchConfirmed, setPatchConfirmed] = useState(false);
  const [applyBusy, setApplyBusy] = useState(false);
  const [applyMsg, setApplyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [appliedFiles, setAppliedFiles] = useState<
    Array<{ path: string; backupId: string | null; at: string }>
  >([]);

  // Resolution MD doc save
  const [docTicketId, setDocTicketId] = useState('');
  const [docTrack, setDocTrack] = useState<TicketTrack>('Task');
  const [docTitle, setDocTitle] = useState('');
  const [docConfirmed, setDocConfirmed] = useState(false);
  const [docBusy, setDocBusy] = useState(false);
  const [docMsg, setDocMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const availableModules = modulesStatus.modules.filter((m) => m.available);
  const canBrowseRepo = repoStatus.enabled || availableModules.length > 0;
  const activeProvider = providers.find((p) => p.id === providerId) || providers[0];

  // Sync ticket & defaults whenever the modal opens
  useEffect(() => {
    if (!open) return;
    const chosenProv = pickDefaultProvider(providers, localOnlyMode);
    if (chosenProv && !providers.some((p) => p.id === providerId && p.configured)) {
      setProviderId(chosenProv.id);
      setModelId(chosenProv.models[0]?.id || 'gemini-helium');
    }

    if (activeTicketContext) {
      setSelectedModuleId(activeTicketContext.moduleId || availableModules[0]?.id || '');
      setDocTicketId(activeTicketContext.ticketId);
      setDocTrack(activeTicketContext.track);
      setDocTitle(activeTicketContext.title);
    } else {
      setSelectedModuleId((prev) => prev || availableModules[0]?.id || '');
      if (!docTicketId) setDocTicketId('draft');
      if (!docTitle) setDocTitle(activeWorkflow.name);
    }

    setBrief((prev) => (prev.trim() ? prev : activeWorkflow.samplePrompt || ''));

    const otherWf = workflows.find((w) => w.id !== activeWorkflow.id);
    setHandoffWorkflowId(otherWf?.id || activeWorkflow.id);
  }, [open, activeTicketContext?.ticketId, activeWorkflow.id]);

  // Refresh brief if user explicitly loads a different ticket
  useEffect(() => {
    if (activeTicketContext && activeWorkflow.samplePrompt) {
      setBrief(activeWorkflow.samplePrompt);
    }
  }, [activeTicketContext?.ticketId]);

  const diffResult = useMemo(
    () => (hasDraft ? computeLineDiff(originalContent, proposedContent) : null),
    [hasDraft, originalContent, proposedContent],
  );

  const filteredSkills = useMemo(() => {
    const q = skillFilter.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        (s.pluginName || '').toLowerCase().includes(q),
    );
  }, [skills, skillFilter]);

  const runNodeOutputs = useMemo(() => {
    if (!activeRun) return [];
    return activeWorkflow.nodes
      .map((node) => ({ node, state: activeRun.nodeStates[node.id] }))
      .filter((entry) => entry.state && (entry.state.output || entry.state.error));
  }, [activeRun, activeWorkflow.nodes]);

  if (!open) return null;

  const selectedModule = modulesStatus.modules.find((m) => m.id === selectedModuleId);

  const handleLoadFiles = async () => {
    setRepoBusy(true);
    setRepoError(null);
    try {
      const qs = new URLSearchParams({ prefix: filePrefix.trim() });
      if (selectedModuleId) qs.set('moduleId', selectedModuleId);
      const res = await fetch(`/api/repo/files?${qs.toString()}`);
      const data = (await res.json()) as { files?: string[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not list repository files.');
      setRepoFiles(Array.isArray(data.files) ? data.files : []);
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Could not list files.');
    } finally {
      setRepoBusy(false);
    }
  };

  const handleSearchRepo = async () => {
    if (!searchQuery.trim()) return;
    setSearchBusy(true);
    setRepoError(null);
    try {
      const res = await fetch('/api/repo/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: searchQuery.trim(),
          moduleId: selectedModuleId || undefined,
        }),
      });
      const data = (await res.json()) as { hits?: RepoSearchHit[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Search failed.');
      setSearchHits(Array.isArray(data.hits) ? data.hits : []);
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearchBusy(false);
    }
  };

  const handlePreviewFile = async (rel: string) => {
    setRepoError(null);
    try {
      const qs = new URLSearchParams({ path: rel });
      if (selectedModuleId) qs.set('moduleId', selectedModuleId);
      const res = await fetch(`/api/repo/file?${qs.toString()}`);
      const data = (await res.json()) as {
        relativePath?: string;
        content?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not read file.');
      setPreviewFile({ path: data.relativePath || rel, content: data.content || '' });
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Could not read file.');
    }
  };

  const toggleAttachPath = (rel: string) => {
    setAttachedPaths((prev) =>
      prev.includes(rel) ? prev.filter((p) => p !== rel) : [...prev, rel].slice(-8),
    );
  };

  const handleGeneratePlan = async () => {
    if (!brief.trim()) {
      setPlanError('Enter a ticket brief or task description first.');
      return;
    }
    setPlanBusy(true);
    setPlanError(null);
    setStage('plan');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (localOnlyMode) headers['x-orbital-local-only'] = '1';
      const res = await fetch('/api/workbench/plan', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          brief,
          ticketId: activeTicketContext?.ticketId,
          track: activeTicketContext?.track,
          moduleId: selectedModuleId || undefined,
          moduleName: selectedModule?.label,
          title: activeTicketContext?.title || docTitle || activeWorkflow.name,
          attachedPaths,
          ponytailLevel,
          attachedSkillIds: defaultSkillIds,
          providerId,
          modelId,
          localOnly: localOnlyMode,
          autoRedactOutbound,
        }),
      });
      const data = (await res.json()) as WorkbenchPlan & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not generate plan.');
      setPlan(data);
      if (data.files.length > 0 && !patchPath) {
        setPatchPath(data.files[0].path);
        setPatchAction(data.files[0].action);
        setPatchInstructions(data.files[0].steps.join('\n'));
      }
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Plan generation failed.');
    } finally {
      setPlanBusy(false);
    }
  };

  const jumpToPatchForFile = (filePath: string, action: 'modify' | 'create', steps?: string[]) => {
    setPatchPath(filePath);
    setPatchAction(action);
    setPatchInstructions(steps && steps.length > 0 ? steps.join('\n') : '');
    setHasDraft(false);
    setPatchConfirmed(false);
    setPatchError(null);
    setApplyMsg(null);
    setStage('patch');
  };

  const handleDraftPatch = async () => {
    if (!patchPath.trim()) {
      setPatchError('Specify a relative file path to patch.');
      return;
    }
    setPatchBusy(true);
    setPatchError(null);
    setApplyMsg(null);
    setPatchConfirmed(false);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (localOnlyMode) headers['x-orbital-local-only'] = '1';
      const planText =
        plan?.markdown ||
        runNodeOutputs.map((e) => `## ${e.node.label}\n${e.state.output}`).join('\n\n') ||
        brief;
      const res = await fetch('/api/workbench/draft-file-patch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          relativePath: patchPath.trim(),
          moduleId: selectedModuleId || undefined,
          action: patchAction,
          planText,
          fileInstructions: patchInstructions.trim() || undefined,
          ponytailLevel,
          attachedSkillIds: defaultSkillIds,
          providerId,
          modelId,
          localOnly: localOnlyMode,
          autoRedactOutbound,
        }),
      });
      const data = (await res.json()) as {
        relativePath?: string;
        originalContent?: string;
        proposedContent?: string;
        changeSummary?: string;
        isNewFile?: boolean;
        error?: string;
      };
      if (!res.ok || typeof data.proposedContent !== 'string') {
        throw new Error(data.error || 'Could not draft patch.');
      }
      setPatchPath(data.relativePath || patchPath.trim());
      setOriginalContent(data.originalContent || '');
      setProposedContent(data.proposedContent);
      setPatchSummary(data.changeSummary || '');
      setPatchIsNewFile(Boolean(data.isNewFile));
      setHasDraft(true);
      setPatchViewMode('diff');
    } catch (err) {
      setPatchError(err instanceof Error ? err.message : 'Patch drafting failed.');
    } finally {
      setPatchBusy(false);
    }
  };

  const handleApplyPatch = async () => {
    if (!patchConfirmed || !hasDraft || !patchPath.trim()) return;
    setApplyBusy(true);
    setApplyMsg(null);
    try {
      const res = await fetch('/api/repo/apply-patch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relativePath: patchPath.trim(),
          newContent: proposedContent,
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
      if (!res.ok) throw new Error(data.error || 'Could not apply patch.');
      const appliedRel = data.relativePath || patchPath.trim();
      setApplyMsg({
        ok: true,
        text: data.backupId
          ? `Applied ${appliedRel} (backup ${data.backupId} saved).`
          : `Created ${appliedRel}.`,
      });
      setOriginalContent(proposedContent);
      setPatchConfirmed(false);
      setAppliedFiles((prev) => [
        { path: appliedRel, backupId: data.backupId ?? null, at: new Date().toLocaleTimeString() },
        ...prev.filter((x) => x.path !== appliedRel),
      ]);
    } catch (err) {
      setApplyMsg({ ok: false, text: err instanceof Error ? err.message : 'Apply failed.' });
    } finally {
      setApplyBusy(false);
    }
  };

  const handleSaveResolutionDoc = async () => {
    if (!docConfirmed) return;
    setDocBusy(true);
    setDocMsg(null);
    try {
      const appliedSection =
        appliedFiles.length > 0
          ? appliedFiles
              .map(
                (f) =>
                  `- \`${f.path}\` (${f.backupId ? `backup: ${f.backupId}` : 'new file'}, applied at ${f.at})`,
              )
              .join('\n')
          : '_No local patches applied via Workbench yet._';

      const compiledMarkdown = [
        plan?.markdown || `# ${docTitle || activeWorkflow.name}\n\n${brief}`,
        '',
        '## Applied Patches (Approved)',
        appliedSection,
        '',
        `## Session Discipline`,
        `- Ponytail mode: \`${ponytailLevel}\``,
        `- Default skills pinned: ${defaultSkillIds.length}`,
      ].join('\n');

      const res = await fetch('/api/tickets/save-doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketId: docTicketId.trim().replace(/^#/, '') || 'draft',
          track: docTrack,
          moduleName: selectedModule?.label || selectedModuleId || 'Unassigned',
          title: docTitle.trim() || activeWorkflow.name,
          markdown: compiledMarkdown,
          approvedByHuman: true,
          autoRedactOutbound,
        }),
      });
      const data = (await res.json()) as {
        fileName?: string;
        docsDirLabel?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not save Markdown record.');
      setDocMsg({
        ok: true,
        text: `Saved ${data.fileName} to ${data.docsDirLabel || modulesStatus.docsDirLabel}.`,
      });
      setDocConfirmed(false);
      onDocSaved();
    } catch (err) {
      setDocMsg({ ok: false, text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setDocBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[var(--ui-overlay)] p-3 sm:p-5">
      <div className="ui-card flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border shadow-2xl">
        {/* Header */}
        <div className="ui-divider-line flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] shrink-0">
              <Wrench className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display truncate text-sm font-semibold text-[var(--ui-text-primary)]">
                Engineering Workbench
              </h2>
              <div className="truncate text-[11px] text-[var(--ui-text-faint)]">
                {activeTicketContext
                  ? `#${activeTicketContext.ticketId} · ${activeTicketContext.track} · ${selectedModule?.label || activeTicketContext.moduleId || 'Unassigned'}`
                  : `Workflow: ${activeWorkflow.name}`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Provider */}
            <select
              aria-label="Workbench provider"
              value={providerId}
              onChange={(e) => {
                const nextId = e.target.value as ProviderId;
                setProviderId(nextId);
                const nextProv = providers.find((p) => p.id === nextId);
                setModelId(nextProv?.models[0]?.id || 'gemini-helium');
              }}
              className="ui-input h-8 rounded-lg border px-2 text-xs outline-none cursor-pointer"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} {p.configured ? '' : '(unset)'}
                </option>
              ))}
            </select>

            {/* Model */}
            <select
              aria-label="Workbench model"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              className="ui-input h-8 max-w-[170px] rounded-lg border px-2 text-xs outline-none cursor-pointer"
            >
              {(activeProvider?.models || []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            {/* Ponytail discipline */}
            <select
              aria-label="Ponytail mode"
              value={ponytailLevel}
              onChange={(e) => onChangePonytailLevel(e.target.value as PonytailLevel)}
              className="ui-input h-8 rounded-lg border px-2 text-xs font-medium outline-none cursor-pointer"
              title="Applied automatically to Workbench plans, patches, and every workflow run"
            >
              <option value="ultra">Ponytail: Ultra</option>
              <option value="full">Ponytail: Full</option>
              <option value="lite">Ponytail: Lite</option>
              <option value="off">Ponytail: Off</option>
            </select>

            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ui-text-faint)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer transition-colors"
              aria-label="Close Workbench"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Stage Navigation Tabs */}
        <div className="ui-divider-line flex items-center gap-1 border-b px-4 py-2 overflow-x-auto">
          {(
            [
              {
                id: 'context',
                label: '1. Context & Rules',
                icon: FolderGit2,
                meta: `${attachedPaths.length} files · ${defaultSkillIds.length} skills`,
              },
              {
                id: 'plan',
                label: '2. Implementation Plan',
                icon: Layers,
                meta: plan ? `${plan.files.length} files` : runNodeOutputs.length > 0 ? `${runNodeOutputs.length} run outputs` : 'ready',
              },
              {
                id: 'patch',
                label: '3. Build & Apply Patches',
                icon: FileCode2,
                meta: appliedFiles.length > 0 ? `${appliedFiles.length} applied` : 'approval gated',
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = stage === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStage(tab.id)}
                className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                    : 'ui-btn-ghost border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] opacity-75">{tab.meta}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="studio-scroll flex-1 overflow-y-auto p-4 sm:p-5">
          {/* STAGE 1: CONTEXT & RULES */}
          {stage === 'context' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left column: Brief + Discipline + Default Skills */}
              <div className="space-y-4 lg:col-span-6">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--ui-text-primary)]">
                      Ticket / Task Brief
                    </label>
                    <button
                      type="button"
                      disabled={planBusy || !brief.trim()}
                      onClick={() => void handleGeneratePlan()}
                      className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{planBusy ? 'Planning…' : 'Generate Repo-Aware Plan'}</span>
                    </button>
                  </div>
                  <textarea
                    rows={8}
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                    placeholder="Paste a requirement, bug report, or load a Redmine ticket from Tickets..."
                    className="studio-scroll ui-input w-full rounded-lg border px-3 py-2 text-xs leading-relaxed outline-none"
                  />
                </div>

                {/* Ponytail discipline readout */}
                <div className="ui-subtle flex items-start gap-2.5 rounded-lg border p-3 text-xs">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ui-accent-text)]" />
                  <div className="space-y-0.5">
                    <div className="font-semibold text-[var(--ui-text-primary)]">
                      Active Session Discipline: Ponytail {ponytailLevel.toUpperCase()}
                    </div>
                    <p className="text-[11px] text-[var(--ui-text-muted)]">
                      {PONYTAIL_DESCRIPTIONS[ponytailLevel]} Injected automatically into Workbench plans, patch drafts, and every workflow run.
                    </p>
                  </div>
                </div>

                {/* Pinned Default Antigravity Skills */}
                <div className="ui-subtle space-y-2 rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--ui-text-primary)]">
                      Pinned Default Skills &amp; Rules ({defaultSkillIds.length})
                    </span>
                    <input
                      type="text"
                      value={skillFilter}
                      onChange={(e) => setSkillFilter(e.target.value)}
                      placeholder="Filter skills..."
                      className="ui-input w-40 rounded-md border px-2 py-1 text-[11px] outline-none"
                    />
                  </div>
                  {skills.length === 0 ? (
                    <p className="text-[11px] text-[var(--ui-text-faint)]">
                      No local Antigravity skills discovered yet. Enable{' '}
                      <span className="font-mono">ENABLE_LOCAL_SKILL_DISCOVERY=true</span> in your server{' '}
                      <span className="font-mono">.env</span> to index rules, skills, and plugins automatically.
                    </p>
                  ) : (
                    <div className="studio-scroll max-h-52 space-y-1 overflow-y-auto pr-1">
                      {filteredSkills.map((sk) => {
                        const checked = defaultSkillIds.includes(sk.id);
                        return (
                          <label
                            key={sk.id}
                            className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-[var(--ui-hover-surface)]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => onToggleDefaultSkill(sk.id)}
                              className="mt-0.5 accent-blue-600"
                            />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[var(--ui-text-primary)]">
                                {sk.name}
                              </div>
                              <div className="truncate text-[10.5px] text-[var(--ui-text-faint)]">
                                {sk.pluginName ? `${sk.pluginName} · ` : ''}
                                {sk.sourceLabel}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right column: Module Repo Explorer & Attach Context */}
              <div className="space-y-3 lg:col-span-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ui-text-primary)]">
                    Module Repository Context
                  </span>
                  {canBrowseRepo && availableModules.length > 0 && (
                    <select
                      aria-label="Target module repo"
                      value={selectedModuleId}
                      onChange={(e) => {
                        setSelectedModuleId(e.target.value);
                        setRepoFiles([]);
                        setSearchHits([]);
                        setPreviewFile(null);
                      }}
                      className="ui-input rounded-lg border px-2 py-1 text-xs outline-none cursor-pointer"
                    >
                      {repoStatus.enabled && (
                        <option value="">Default repo ({repoStatus.rootLabel})</option>
                      )}
                      {availableModules.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} ({m.rootLabel})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {!canBrowseRepo ? (
                  <div className="ui-subtle rounded-lg border p-4 text-xs leading-relaxed text-[var(--ui-text-muted)] space-y-1.5">
                    <div className="font-semibold text-[var(--ui-text-primary)]">
                      Local repo access is currently disabled
                    </div>
                    <p>
                      Configure <span className="font-mono">.env.modules</span> or{' '}
                      <span className="font-mono">ENABLE_LOCAL_REPO_ACCESS=true</span> +{' '}
                      <span className="font-mono">LOCAL_REPO_ROOT</span> in your local server{' '}
                      <span className="font-mono">.env</span> so Workbench can search real files, ground plans, and draft minimal diffs.
                    </p>
                  </div>
                ) : (
                  <div className="ui-subtle space-y-3 rounded-lg border p-3">
                    {/* Browse files by prefix */}
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={filePrefix}
                        onChange={(e) => setFilePrefix(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleLoadFiles();
                        }}
                        placeholder="Path prefix (e.g. src/services)"
                        className="ui-input min-w-0 flex-1 rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                      />
                      <button
                        type="button"
                        disabled={repoBusy}
                        onClick={() => void handleLoadFiles()}
                        className="ui-btn-outline rounded-md border px-3 py-1.5 text-xs font-medium shrink-0 disabled:opacity-50 cursor-pointer"
                      >
                        {repoBusy ? 'Listing…' : 'List Files'}
                      </button>
                    </div>

                    {/* Substring code search */}
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSearchRepo();
                        }}
                        placeholder="Search code (e.g. exportCsv, timeout, invoice)"
                        className="ui-input min-w-0 flex-1 rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                      />
                      <button
                        type="button"
                        disabled={searchBusy || !searchQuery.trim()}
                        onClick={() => void handleSearchRepo()}
                        className="ui-btn-outline flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-medium shrink-0 disabled:opacity-50 cursor-pointer"
                      >
                        <Search className="h-3.5 w-3.5" />
                        <span>{searchBusy ? 'Searching…' : 'Search'}</span>
                      </button>
                    </div>

                    {repoError && (
                      <div className="ui-alert-danger flex items-start gap-2 rounded-md border p-2 text-[11px]">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{repoError}</span>
                      </div>
                    )}

                    {/* Attached files */}
                    {attachedPaths.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                          Attached to Plan Context ({attachedPaths.length}/8)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {attachedPaths.map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => toggleAttachPath(p)}
                              className="flex items-center gap-1 rounded-md border border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ui-accent-text)] cursor-pointer"
                              title="Click to detach"
                            >
                              <Paperclip className="h-3 w-3" />
                              <span className="truncate max-w-[200px]">{p}</span>
                              <X className="h-3 w-3" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Search hits */}
                    {searchHits.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                          Search Matches ({searchHits.length})
                        </div>
                        <div className="studio-scroll ui-card max-h-40 overflow-y-auto rounded-md border divide-y ui-divide-y">
                          {searchHits.map((hit, idx) => {
                            const attached = attachedPaths.includes(hit.relativePath);
                            return (
                              <div
                                key={`${hit.relativePath}:${hit.line}:${idx}`}
                                className="flex items-start justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                              >
                                <button
                                  type="button"
                                  onClick={() => void handlePreviewFile(hit.relativePath)}
                                  className="min-w-0 flex-1 text-left cursor-pointer hover:underline"
                                >
                                  <div className="truncate font-mono font-medium text-[var(--ui-text-primary)]">
                                    {hit.relativePath}:{hit.line}
                                  </div>
                                  <div className="truncate font-mono text-[10px] text-[var(--ui-text-faint)]">
                                    {hit.snippet}
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleAttachPath(hit.relativePath)}
                                  className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                                    attached
                                      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                                      : 'ui-btn-outline'
                                  }`}
                                >
                                  {attached ? 'Attached' : 'Attach'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* File list */}
                    {repoFiles.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                          Files ({repoFiles.length})
                        </div>
                        <div className="studio-scroll ui-card max-h-44 overflow-y-auto rounded-md border divide-y ui-divide-y">
                          {repoFiles.slice(0, 80).map((f) => {
                            const attached = attachedPaths.includes(f);
                            return (
                              <div
                                key={f}
                                className="flex items-center justify-between gap-2 px-2.5 py-1 text-[11px]"
                              >
                                <button
                                  type="button"
                                  onClick={() => void handlePreviewFile(f)}
                                  className="min-w-0 flex-1 truncate text-left font-mono text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)] cursor-pointer"
                                >
                                  {f}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleAttachPath(f)}
                                  className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                                    attached
                                      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                                      : 'ui-btn-outline'
                                  }`}
                                >
                                  {attached ? 'Attached' : 'Attach'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* File preview */}
                    {previewFile && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[11px] font-semibold text-[var(--ui-text-primary)]">
                            Preview: {previewFile.path}
                          </span>
                          <button
                            type="button"
                            onClick={() => jumpToPatchForFile(previewFile.path, 'modify')}
                            className="text-[11px] font-medium text-[var(--ui-accent-text)] hover:underline shrink-0 cursor-pointer"
                          >
                            Open in Patch Builder →
                          </button>
                        </div>
                        <pre className="studio-scroll ui-card max-h-48 overflow-auto rounded-md border p-2.5 font-mono text-[10.5px] leading-relaxed text-[var(--ui-text-secondary)]">
                          {previewFile.content}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STAGE 2: IMPLEMENTATION PLAN */}
          {stage === 'plan' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={planBusy || !brief.trim()}
                    onClick={() => void handleGeneratePlan()}
                    className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      {planBusy
                        ? 'Analyzing Repo & Planning…'
                        : plan
                          ? 'Regenerate Plan'
                          : 'Generate Repo-Aware Plan'}
                    </span>
                  </button>
                  {runNodeOutputs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowRunOutputs((v) => !v)}
                      className="ui-btn-outline rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer"
                    >
                      {showRunOutputs
                        ? 'Hide Live Workflow Outputs'
                        : `Show Live Workflow Outputs (${runNodeOutputs.length})`}
                    </button>
                  )}
                </div>

                {/* Send Plan -> Next Workflow handoff */}
                {(plan || runNodeOutputs.length > 0) && workflows.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Target workflow for handoff"
                      value={handoffWorkflowId}
                      onChange={(e) => setHandoffWorkflowId(e.target.value)}
                      className="ui-input h-8.5 max-w-[200px] rounded-lg border px-2 text-xs outline-none cursor-pointer"
                    >
                      {workflows.map((wf) => (
                        <option key={wf.id} value={wf.id}>
                          {wf.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const markdownToSend =
                          plan?.markdown ||
                          runNodeOutputs
                            .map((entry) => `## ${entry.node.label}\n${entry.state.output}`)
                            .join('\n\n');
                        onHandoffPlan(handoffWorkflowId || activeWorkflow.id, markdownToSend);
                      }}
                      className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      <span>Send Plan → Workflow</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {planError && (
                <div className="ui-alert-danger flex items-start gap-2 rounded-lg border p-3 text-xs">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{planError}</span>
                </div>
              )}

              {!plan && !planBusy && (
                <div className="ui-subtle rounded-xl border p-6 text-center space-y-2">
                  <Layers className="mx-auto h-6 w-6 text-[var(--ui-text-faint)]" />
                  <h3 className="text-sm font-semibold text-[var(--ui-text-primary)]">
                    No implementation plan generated yet
                  </h3>
                  <p className="mx-auto max-w-md text-xs text-[var(--ui-text-muted)]">
                    Click <span className="font-semibold">Generate Repo-Aware Plan</span> to analyze your ticket brief, attached files ({attachedPaths.length}), pinned Antigravity skills ({defaultSkillIds.length}), and Ponytail <span className="font-mono">{ponytailLevel}</span> discipline.
                  </p>
                </div>
              )}

              {plan && (
                <div className="space-y-4">
                  {/* Summary & Root Cause */}
                  <div className="ui-subtle rounded-xl border p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--ui-text-primary)]">
                        Plan Summary
                      </span>
                      <span className="font-mono text-[10.5px] text-[var(--ui-text-faint)]">
                        Provider: {plan.providerUsed}
                        {plan.redactedCount > 0 ? ` · ${plan.redactedCount} secret(s) redacted` : ''}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[var(--ui-text-primary)]">{plan.summary}</p>
                    <p className="text-xs leading-relaxed text-[var(--ui-text-secondary)]">
                      {plan.rootCauseOrGoal}
                    </p>
                  </div>

                  {/* File-by-File Plan */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[var(--ui-text-primary)]">
                      File-by-File Plan ({plan.files.length})
                    </h3>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {plan.files.map((f, idx) => (
                        <div
                          key={`${f.path}:${idx}`}
                          className="ui-card flex flex-col justify-between gap-3 rounded-lg border p-3.5"
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span
                                  className={`mr-1.5 inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                    f.action === 'create'
                                      ? 'bg-emerald-500/15 text-[var(--ui-success-text)]'
                                      : 'bg-blue-500/15 text-[var(--ui-accent-text)]'
                                  }`}
                                >
                                  {f.action}
                                </span>
                                <span className="break-all font-mono text-xs font-semibold text-[var(--ui-text-primary)]">
                                  {f.path}
                                </span>
                              </div>
                            </div>
                            <p className="text-xs text-[var(--ui-text-muted)]">{f.reason}</p>
                            {f.steps.length > 0 && (
                              <ul className="space-y-1 pl-4 text-[11px] text-[var(--ui-text-secondary)] list-disc">
                                {f.steps.map((s, sIdx) => (
                                  <li key={sIdx}>{s}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => jumpToPatchForFile(f.path, f.action, f.steps)}
                            className="ui-btn-outline flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                          >
                            <Hammer className="h-3.5 w-3.5" />
                            <span>Draft Patch for This File →</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Verification & Precautions */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="ui-subtle rounded-lg border p-3.5 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
                        <ClipboardCheck className="h-3.5 w-3.5 text-[var(--ui-success-text)]" />
                        <span>Verification Checklist</span>
                      </div>
                      <ul className="space-y-1 pl-4 text-xs text-[var(--ui-text-secondary)] list-disc">
                        {plan.verificationSteps.map((v, i) => (
                          <li key={i}>{v}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="ui-subtle rounded-lg border p-3.5 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
                        <ShieldCheck className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" />
                        <span>Precautions for the Future</span>
                      </div>
                      <ul className="space-y-1 pl-4 text-xs text-[var(--ui-text-secondary)] list-disc">
                        {plan.futurePrecautions.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Full-width Live Workflow Node Outputs */}
              {(showRunOutputs || (!plan && runNodeOutputs.length > 0)) && runNodeOutputs.length > 0 && (
                <div className="ui-divider-line space-y-3 border-t pt-4">
                  <h3 className="text-xs font-semibold text-[var(--ui-text-primary)]">
                    Latest Workflow Run Outputs ({activeRun?.workflowName})
                  </h3>
                  <div className="space-y-2.5">
                    {runNodeOutputs.map(({ node, state }) => (
                      <div key={node.id} className="ui-card rounded-lg border p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--ui-text-primary)]">
                            {node.label}
                          </span>
                          <span className="font-mono text-[10.5px] capitalize text-[var(--ui-text-faint)]">
                            {state.status.replace('_', ' ')}
                            {state.providerId ? ` · ${state.providerId}` : ''}
                          </span>
                        </div>
                        {state.error ? (
                          <p className="text-xs text-[var(--ui-danger-text)]">{state.error}</p>
                        ) : (
                          <pre className="studio-scroll ui-subtle max-h-60 overflow-auto whitespace-pre-wrap rounded border p-2.5 font-mono text-[11px] leading-relaxed text-[var(--ui-text-secondary)]">
                            {state.output}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STAGE 3: BUILD & APPLY PATCHES */}
          {stage === 'patch' && (
            <div className="space-y-4">
              {/* Quick picks from plan */}
              {plan && plan.files.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                    Planned Files (click to target)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {plan.files.map((f, idx) => (
                      <button
                        key={`${f.path}:${idx}`}
                        type="button"
                        onClick={() => jumpToPatchForFile(f.path, f.action, f.steps)}
                        className={`flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-[11px] cursor-pointer transition-colors ${
                          patchPath === f.path
                            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                            : 'ui-btn-outline'
                        }`}
                      >
                        {f.action === 'create' ? (
                          <FilePlus2 className="h-3 w-3" />
                        ) : (
                          <FileCode2 className="h-3 w-3" />
                        )}
                        <span>{f.path}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Patch Controls */}
              <div className="ui-subtle grid grid-cols-1 gap-3 rounded-xl border p-4 md:grid-cols-12">
                <div className="space-y-1 md:col-span-5">
                  <label className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                    Target File (relative to module repo)
                  </label>
                  <input
                    type="text"
                    value={patchPath}
                    onChange={(e) => setPatchPath(e.target.value)}
                    placeholder="e.g. src/services/exportService.ts"
                    className="ui-input w-full rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                  />
                </div>

                <div className="space-y-1 md:col-span-2">
                  <label className="text-[11px] font-medium text-[var(--ui-text-muted)]">Action</label>
                  <select
                    value={patchAction}
                    onChange={(e) => setPatchAction(e.target.value as 'modify' | 'create')}
                    className="ui-input w-full rounded-md border px-2 py-1.5 text-xs outline-none cursor-pointer"
                  >
                    <option value="modify">Modify</option>
                    <option value="create">Create</option>
                  </select>
                </div>

                <div className="space-y-1 md:col-span-3">
                  <label className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                    Module Repo
                  </label>
                  <select
                    value={selectedModuleId}
                    onChange={(e) => setSelectedModuleId(e.target.value)}
                    className="ui-input w-full rounded-md border px-2 py-1.5 text-xs outline-none cursor-pointer"
                  >
                    {repoStatus.enabled && (
                      <option value="">Default ({repoStatus.rootLabel})</option>
                    )}
                    {availableModules.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end md:col-span-2">
                  <button
                    type="button"
                    disabled={patchBusy || !patchPath.trim() || !canBrowseRepo}
                    onClick={() => void handleDraftPatch()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Hammer className="h-3.5 w-3.5" />
                    <span>{patchBusy ? 'Drafting…' : 'Draft Patch'}</span>
                  </button>
                </div>

                <div className="space-y-1 md:col-span-12">
                  <label className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                    Specific Instructions for This File (optional)
                  </label>
                  <textarea
                    rows={2}
                    value={patchInstructions}
                    onChange={(e) => setPatchInstructions(e.target.value)}
                    placeholder="Optional constraints, edge cases, or exact function names to touch..."
                    className="ui-input w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
                  />
                </div>
              </div>

              {patchError && (
                <div className="ui-alert-danger flex items-start gap-2 rounded-lg border p-3 text-xs">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{patchError}</span>
                </div>
              )}

              {/* Diff Review & Human Approval */}
              {hasDraft && diffResult && (
                <div className="ui-card overflow-hidden rounded-xl border">
                  <div className="ui-divider-line flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-[var(--ui-text-primary)]">
                          {patchPath}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--ui-success-text)]">
                          +{diffResult.added}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--ui-danger-text)]">
                          -{diffResult.removed}
                        </span>
                        {patchIsNewFile && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ui-success-text)]">
                            NEW FILE
                          </span>
                        )}
                      </div>
                      {patchSummary && (
                        <p className="mt-0.5 text-[11px] text-[var(--ui-text-muted)]">
                          {patchSummary}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 rounded-md border p-0.5">
                      <button
                        type="button"
                        onClick={() => setPatchViewMode('diff')}
                        className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                          patchViewMode === 'diff'
                            ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                            : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'
                        }`}
                      >
                        Diff View
                      </button>
                      <button
                        type="button"
                        onClick={() => setPatchViewMode('edit')}
                        className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                          patchViewMode === 'edit'
                            ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                            : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'
                        }`}
                      >
                        Edit Full File
                      </button>
                    </div>
                  </div>

                  {patchViewMode === 'diff' ? (
                    <div className="studio-scroll max-h-[340px] overflow-auto bg-[var(--ui-subtle-bg,transparent)] font-mono text-[11px] leading-5">
                      {diffResult.lines.map((line, i) => (
                        <div
                          key={i}
                          className={`flex whitespace-pre px-2 ${
                            line.kind === 'add'
                              ? 'bg-emerald-500/12 text-[var(--ui-text-primary)]'
                              : line.kind === 'remove'
                                ? 'bg-rose-500/12 text-[var(--ui-text-primary)]'
                                : 'text-[var(--ui-text-muted)]'
                          }`}
                        >
                          <span className="w-9 shrink-0 select-none pr-2 text-right opacity-55">
                            {line.oldNum ?? ''}
                          </span>
                          <span className="w-9 shrink-0 select-none pr-2 text-right opacity-55">
                            {line.newNum ?? ''}
                          </span>
                          <span
                            className={`w-4 shrink-0 select-none font-bold ${
                              line.kind === 'add'
                                ? 'text-[var(--ui-success-text)]'
                                : line.kind === 'remove'
                                  ? 'text-[var(--ui-danger-text)]'
                                  : 'opacity-40'
                            }`}
                          >
                            {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                          </span>
                          <span className="flex-1">{line.text}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3">
                      <textarea
                        rows={14}
                        value={proposedContent}
                        onChange={(e) => setProposedContent(e.target.value)}
                        className="studio-scroll ui-input w-full rounded-md border px-3 py-2 font-mono text-[11px] leading-relaxed outline-none"
                      />
                    </div>
                  )}

                  <div className="ui-divider-line flex flex-wrap items-center justify-between gap-3 border-t px-3.5 py-3">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ui-text-secondary)]">
                      <input
                        type="checkbox"
                        checked={patchConfirmed}
                        onChange={(e) => setPatchConfirmed(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      <span>
                        I reviewed this exact diff and approve writing it (backup saved first).
                      </span>
                    </label>
                    <button
                      type="button"
                      disabled={!patchConfirmed || applyBusy}
                      onClick={() => void handleApplyPatch()}
                      className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      {applyBusy ? 'Applying…' : 'Backup & Apply Patch'}
                    </button>
                  </div>
                </div>
              )}

              {applyMsg && (
                <div
                  className="flex items-center gap-2 text-xs"
                  style={{
                    color: applyMsg.ok ? 'var(--ui-success-text)' : 'var(--ui-danger-text)',
                  }}
                >
                  {applyMsg.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{applyMsg.text}</span>
                </div>
              )}

              {/* Applied files log & Resolution MD Record */}
              <div className="ui-divider-line grid grid-cols-1 gap-4 border-t pt-4 md:grid-cols-2">
                <div className="ui-subtle rounded-lg border p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-[var(--ui-text-primary)]">
                    Applied This Session ({appliedFiles.length})
                  </div>
                  {appliedFiles.length === 0 ? (
                    <p className="text-[11px] text-[var(--ui-text-faint)]">
                      No files modified yet. Every approved patch creates a server backup before writing.
                    </p>
                  ) : (
                    <ul className="space-y-1 text-[11px]">
                      {appliedFiles.map((f) => (
                        <li
                          key={f.path}
                          className="flex items-center justify-between gap-2 font-mono text-[var(--ui-text-secondary)]"
                        >
                          <span className="truncate">{f.path}</span>
                          <span className="shrink-0 text-[10px] text-[var(--ui-text-faint)]">
                            {f.backupId ? f.backupId : 'new'} · {f.at}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="ui-subtle rounded-lg border p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
                      <FileText className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" />
                      <span>Save Resolution .md Record</span>
                    </div>
                    <span className="truncate font-mono text-[10px] text-[var(--ui-text-faint)]">
                      {modulesStatus.docsDirLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={docTicketId}
                      onChange={(e) => setDocTicketId(e.target.value)}
                      placeholder="Ticket #"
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
                  <input
                    type="text"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="Record title"
                    className="ui-input w-full rounded-md border px-2 py-1 text-[11px] outline-none"
                  />
                  <label className="flex cursor-pointer items-start gap-2 text-[11px] text-[var(--ui-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={docConfirmed}
                      onChange={(e) => setDocConfirmed(e.target.checked)}
                      className="mt-0.5 accent-blue-600"
                    />
                    <span>
                      I approve saving the ticket brief, plan, applied files, and precautions as a Markdown doc.
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={!docConfirmed || docBusy}
                    onClick={() => void handleSaveResolutionDoc()}
                    className="w-full rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    {docBusy ? 'Saving…' : 'Approve & Save Resolution .md Doc'}
                  </button>
                  {docMsg && (
                    <div
                      className="text-[11px]"
                      style={{
                        color: docMsg.ok ? 'var(--ui-success-text)' : 'var(--ui-danger-text)',
                      }}
                    >
                      {docMsg.text}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
