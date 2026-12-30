import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { formatCostUsd } from '../lib/pricing';
import type {
  AgentNode,
  AntigravityMeta,
  BackupMeta,
  ConditionType,
  DrawerMode,
  LocalSkillItem,
  ModulesStatus,
  NodeType,
  PonytailLevel,
  ProviderDescriptor,
  ProviderId,
  RedmineStatus,
  RepoStatus,
  SkillGroup,
  ThinkingLevel,
  TicketTrack,
  Workflow,
  WorkflowEdge,
  WorkflowRun,
} from '../types/workflow';
import { ApprovedActionsPanel } from './ApprovedActionsPanel';
import { WorkflowMap2D } from './WorkflowMap2D';

interface InspectorDrawerProps {
  mode: DrawerMode;
  workflow: Workflow;
  activeRun: WorkflowRun | null;
  runs: WorkflowRun[];
  providers: ProviderDescriptor[];
  skills: LocalSkillItem[];
  antigravity: AntigravityMeta;
  discoveryEnabled: boolean;
  rootsScanned: string[];
  backups: BackupMeta[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  isRunning: boolean;
  localOnlyMode: boolean;
  autoRedactOutbound: boolean;
  redmineStatus: RedmineStatus;
  repoStatus: RepoStatus;
  modulesStatus: ModulesStatus;
  activeTicketContext: {
    ticketId: string;
    title: string;
    track: TicketTrack;
    moduleId: string;
  } | null;
  onDocSaved: () => void;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onUpdateNode: (nodeId: string, patch: Partial<AgentNode>) => void;
  onDeleteNode: (nodeId: string) => void;
  onDuplicateNode: (nodeId: string) => void;
  onRetryFromNode: (nodeId: string) => void;
  onApproveGate: (approved: boolean, editedOutput?: string) => void;
  onUpdateEdge: (edgeId: string, patch: Partial<WorkflowEdge>) => void;
  onDeleteEdge: (edgeId: string) => void;
  onToggleLocalOnly: (value: boolean) => void;
  onToggleAutoRedact: (value: boolean) => void;
  ponytailLevel: PonytailLevel;
  defaultSkillIds: string[];
  onChangePonytailLevel: (level: PonytailLevel) => void;
  onToggleDefaultSkill: (skillId: string) => void;
  onOpenWorkbench: () => void;
  onRefreshSkills: () => void;
  onSpawnNodeFromSkill: (skill: LocalSkillItem) => void;
  onSelectRun: (run: WorkflowRun) => void;
  onCreateBackup: () => void;
  onRestoreBackup: (id: string) => void;
  onDeleteBackup: (id: string) => void;
  onExportWorkflow: () => void;
  onExportEncrypted: () => void;
  onImportFile: (file: File) => void;
  onResetTemplates: () => void;
}

const CONDITION_LABELS: Record<ConditionType, string> = {
  always: 'Always (unconditional)',
  ai_semantic: 'Semantic AI Route',
  contains: 'Contains Keyword',
  regex: 'Regex Match',
  json_equals: 'JSON Field Equals',
  fallback: 'Fallback / Default',
};

const NODE_TYPES: Array<{ value: NodeType; label: string }> = [
  { value: 'input', label: 'Input Station' },
  { value: 'agent', label: 'Agent Node' },
  { value: 'router', label: 'Router Gate' },
  { value: 'critic', label: 'Critic Node' },
  { value: 'approval', label: 'Approval Gate' },
  { value: 'output', label: 'Output Node' },
];

export function InspectorDrawer({
  mode,
  workflow,
  activeRun,
  runs,
  providers,
  skills,
  antigravity,
  discoveryEnabled,
  rootsScanned,
  backups,
  selectedNodeId,
  selectedEdgeId,
  isRunning,
  localOnlyMode,
  autoRedactOutbound,
  redmineStatus,
  repoStatus,
  modulesStatus,
  activeTicketContext,
  onDocSaved,
  onClose,
  onSelectNode,
  onSelectEdge,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  onRetryFromNode,
  onApproveGate,
  onUpdateEdge,
  onDeleteEdge,
  onToggleLocalOnly,
  onToggleAutoRedact,
  ponytailLevel,
  defaultSkillIds,
  onChangePonytailLevel,
  onToggleDefaultSkill,
  onOpenWorkbench,
  onRefreshSkills,
  onSpawnNodeFromSkill,
  onSelectRun,
  onCreateBackup,
  onRestoreBackup,
  onDeleteBackup,
  onExportWorkflow,
  onExportEncrypted,
  onImportFile,
  onResetTemplates,
}: InspectorDrawerProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [approvalDraft, setApprovalDraft] = useState('');
  const [skillQuery, setSkillQuery] = useState('');
  const [skillFilter, setSkillFilter] = useState<'all' | SkillGroup>('all');
  const [redmineTest, setRedmineTest] = useState<{
    busy: boolean;
    ok?: boolean;
    message?: string;
  }>({ busy: false });

  const handleTestRedmine = async () => {
    setRedmineTest({ busy: true });
    try {
      const res = await fetch('/api/redmine/test');
      const data = (await res.json()) as { ok?: boolean; hostLabel?: string; userLabel?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Connection test failed.');
      setRedmineTest({
        busy: false,
        ok: true,
        message: `Connected to ${data.hostLabel} as ${data.userLabel}`,
      });
    } catch (err) {
      setRedmineTest({
        busy: false,
        ok: false,
        message: err instanceof Error ? err.message : 'Connection failed.',
      });
    }
  };

  const node =
    mode.kind === 'node' ? workflow.nodes.find((n) => n.id === mode.nodeId) || null : null;
  const edge =
    mode.kind === 'edge' ? workflow.edges.find((e) => e.id === mode.edgeId) || null : null;
  const nodeState = node ? activeRun?.nodeStates[node.id] : undefined;

  useEffect(() => {
    if (node && nodeState?.status === 'awaiting_approval') {
      setApprovalDraft(nodeState.output || '');
    }
  }, [node?.id, nodeState?.status, nodeState?.output]);

  if (mode.kind === 'none') return null;

  const attachTarget = selectedNodeId
    ? workflow.nodes.find((n) => n.id === selectedNodeId) || null
    : null;

  const title =
    mode.kind === 'node'
      ? node?.label || 'Node Inspector'
      : mode.kind === 'edge'
        ? 'Branching Rule'
        : mode.kind === 'map'
          ? '2D Graph Overview'
          : mode.kind === 'providers'
            ? 'Models & Local Security'
            : mode.kind === 'skills'
              ? 'Local Skills & AGENTS.md'
              : mode.kind === 'history'
                ? 'Run History & Cost'
                : 'Backups & Encrypted Export';

  const edgeState = edge ? activeRun?.edgeStates[edge.id] : undefined;
  const activeProvider = node
    ? providers.find((p) => p.id === node.providerId) || providers[0]
    : undefined;
  const fallbackProvider = node?.fallbackProviderId
    ? providers.find((p) => p.id === node.fallbackProviderId)
    : undefined;

  const wfRuns = runs.filter((r) => r.workflowId === workflow.id);

  return (
    <aside
      aria-label={title}
      className="ui-panel fixed top-16 right-5 bottom-24 z-20 flex w-[380px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-xl border"
    >
      <div className="ui-divider-line flex items-center justify-between border-b px-4 py-3">
        <h2 className="font-display text-sm font-semibold text-[var(--ui-text-primary)] truncate">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--ui-text-faint)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer transition-colors"
          aria-label="Close inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="studio-scroll flex-1 overflow-y-auto px-4 py-4 space-y-5 text-sm">
        {/* 2D MAP */}
        {mode.kind === 'map' && (
          <WorkflowMap2D
            workflow={workflow}
            activeRun={activeRun}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            onSelectNode={onSelectNode}
            onSelectEdge={onSelectEdge}
          />
        )}

        {/* NODE EDITOR */}
        {mode.kind === 'node' && node && (
          <>
            <div className="flex items-center justify-between text-xs text-[var(--ui-text-faint)]">
              <span className="capitalize">
                {node.type.replace('_', ' ')} · {node.providerId}
              </span>
              {nodeState && nodeState.status !== 'idle' && (
                <span
                  className="font-mono font-semibold capitalize tabular-nums"
                  style={{ color: `var(--node-status-${nodeState.status})` }}
                >
                  {nodeState.status.replace('_', ' ')}
                  {nodeState.iteration ? ` #${nodeState.iteration}` : ''}
                  {nodeState.durationMs ? ` · ${(nodeState.durationMs / 1000).toFixed(1)}s` : ''}
                </span>
              )}
            </div>

            {/* Inline Human Approval Gate Review */}
            {nodeState?.status === 'awaiting_approval' && (
              <div className="ui-alert-warn space-y-2.5 rounded-lg border p-3">
                <div className="text-xs font-semibold">
                  Approval Required to Continue
                </div>
                <p className="text-[11px] text-[var(--ui-warn-subtext)]">
                  Review or edit the draft output below before passing it to downstream nodes.
                </p>
                <textarea
                  rows={5}
                  value={approvalDraft}
                  onChange={(e) => setApprovalDraft(e.target.value)}
                  className="studio-scroll ui-input w-full rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onApproveGate(true, approvalDraft)}
                    className="flex-1 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    Approve &amp; Continue
                  </button>
                  <button
                    type="button"
                    onClick={() => onApproveGate(false)}
                    className="ui-btn-danger-outline rounded-md border px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    Reject
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">Node Label</span>
                <input
                  type="text"
                  value={node.label}
                  onChange={(e) => onUpdateNode(node.id, { label: e.target.value })}
                  className="ui-input w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">Station Type</span>
                <select
                  value={node.type}
                  onChange={(e) => onUpdateNode(node.id, { type: e.target.value as NodeType })}
                  className="ui-input w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
                >
                  {NODE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">Role Summary</span>
                <input
                  type="text"
                  value={node.roleSummary}
                  onChange={(e) => onUpdateNode(node.id, { roleSummary: e.target.value })}
                  className="ui-input w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
                />
              </label>
            </div>

            {node.type !== 'input' && (
              <div className="ui-divider-line space-y-3 border-t pt-4">
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[var(--ui-text-muted)]">Provider</span>
                    <select
                      value={node.providerId}
                      onChange={(e) => {
                        const nextProv = providers.find((p) => p.id === e.target.value);
                        onUpdateNode(node.id, {
                          providerId: e.target.value as ProviderId,
                          modelId: nextProv?.models[0]?.id || node.modelId,
                        });
                      }}
                      className="ui-input w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} {p.configured ? '' : '(unset)'}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[var(--ui-text-muted)]">Thinking Depth</span>
                    <select
                      value={node.thinkingLevel}
                      onChange={(e) =>
                        onUpdateNode(node.id, { thinkingLevel: e.target.value as ThinkingLevel })
                      }
                      className="ui-input w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    >
                      <option value="minimal">Minimal</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--ui-text-muted)]">Preset Model</span>
                  <select
                    value={node.modelId}
                    onChange={(e) => onUpdateNode(node.id, { modelId: e.target.value })}
                    className="ui-input w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  >
                    {(activeProvider?.models || []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>

                {node.providerId !== 'gemini' && (
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[var(--ui-text-muted)]">
                      Custom Model ID (optional override)
                    </span>
                    <input
                      type="text"
                      value={node.customModelId || ''}
                      onChange={(e) => onUpdateNode(node.id, { customModelId: e.target.value })}
                      placeholder={
                        node.providerId === 'ollama'
                          ? 'e.g. qwen2.5-coder:14b'
                          : 'e.g. deepseek/deepseek-r1:free'
                      }
                      className="ui-input w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs outline-none"
                    />
                  </label>
                )}

                {localOnlyMode && node.providerId !== 'ollama' && (
                  <p className="ui-alert-danger rounded-lg border px-3 py-2 text-xs">
                    Blocked by Strict Local-Only Mode. Switch provider to Ollama or disable local-only mode in Models.
                  </p>
                )}

                {/* Retries & Fallback Failover */}
                <div className="ui-subtle grid grid-cols-2 gap-2.5 rounded-lg border p-2.5">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-[var(--ui-text-muted)]">Auto Retries</span>
                    <input
                      type="number"
                      min={0}
                      max={3}
                      value={node.maxRetries ?? 1}
                      onChange={(e) =>
                        onUpdateNode(node.id, {
                          maxRetries: Math.min(3, Math.max(0, Number(e.target.value) || 0)),
                        })
                      }
                      className="ui-input w-full rounded border px-2 py-1 font-mono text-xs outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-[var(--ui-text-muted)]">Fallback Provider</span>
                    <select
                      value={node.fallbackProviderId || ''}
                      onChange={(e) => {
                        const val = e.target.value as ProviderId | '';
                        const fb = providers.find((p) => p.id === val);
                        onUpdateNode(node.id, {
                          fallbackProviderId: val,
                          fallbackModelId: fb?.models[0]?.id || '',
                        });
                      }}
                      className="ui-input w-full rounded border px-2 py-1 text-xs outline-none"
                    >
                      <option value="">None</option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {node.fallbackProviderId && (
                    <label className="col-span-2 block space-y-1">
                      <span className="text-[11px] font-medium text-[var(--ui-text-muted)]">Fallback Model</span>
                      <input
                        type="text"
                        value={node.fallbackModelId || fallbackProvider?.models[0]?.id || ''}
                        onChange={(e) => onUpdateNode(node.id, { fallbackModelId: e.target.value })}
                        className="ui-input w-full rounded border px-2 py-1 font-mono text-xs outline-none"
                      />
                    </label>
                  )}
                </div>

                {/* Human approval & bounded loops */}
                <div className="ui-subtle space-y-2 rounded-lg border p-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ui-text-primary)]">
                    <input
                      type="checkbox"
                      checked={node.type === 'approval' || Boolean(node.requireApproval)}
                      disabled={node.type === 'approval'}
                      onChange={(e) =>
                        onUpdateNode(node.id, { requireApproval: e.target.checked })
                      }
                      className="accent-blue-600"
                    />
                    <span>Pause for human approval before routing</span>
                  </label>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-[var(--ui-text-muted)]">Max Loop Runs</span>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={node.maxIterations || 1}
                        onChange={(e) =>
                          onUpdateNode(node.id, {
                            maxIterations: Math.min(5, Math.max(1, Number(e.target.value) || 1)),
                          })
                        }
                        className="ui-input w-full rounded border px-2 py-1 font-mono text-xs outline-none"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-[var(--ui-text-muted)]">Stop Loop If Contains</span>
                      <input
                        type="text"
                        value={node.loopUntilContains || ''}
                        onChange={(e) =>
                          onUpdateNode(node.id, { loopUntilContains: e.target.value })
                        }
                        placeholder="e.g. APPROVED"
                        className="ui-input w-full rounded border px-2 py-1 font-mono text-xs outline-none"
                      />
                    </label>
                  </div>
                </div>

                {/* Variable Input Template */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-[var(--ui-text-muted)]">
                    Input Template (optional)
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {['{{goal}}', '{{prev}}'].map((tok) => (
                      <button
                        key={tok}
                        type="button"
                        onClick={() =>
                          onUpdateNode(node.id, {
                            inputTemplate: `${node.inputTemplate ? `${node.inputTemplate}\n` : ''}${tok}`,
                          })
                        }
                        className="ui-btn-outline rounded border px-1.5 py-0.5 font-mono text-[10px] cursor-pointer"
                      >
                        +{tok}
                      </button>
                    ))}
                    {workflow.nodes
                      .filter((n) => n.id !== node.id)
                      .slice(0, 3)
                      .map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() =>
                            onUpdateNode(node.id, {
                              inputTemplate: `${node.inputTemplate ? `${node.inputTemplate}\n` : ''}{{node:${n.label}}}`,
                            })
                          }
                          className="ui-btn-outline rounded border px-1.5 py-0.5 font-mono text-[10px] cursor-pointer"
                        >
                          +{n.label}
                        </button>
                      ))}
                  </div>
                  <textarea
                    rows={2}
                    value={node.inputTemplate || ''}
                    onChange={(e) => onUpdateNode(node.id, { inputTemplate: e.target.value })}
                    placeholder="Default: goal + upstream outputs"
                    className="ui-input w-full rounded-lg border px-2.5 py-1.5 font-mono text-[11px] outline-none"
                  />
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--ui-text-muted)]">System Instructions</span>
                  <textarea
                    rows={3}
                    value={node.systemPrompt}
                    onChange={(e) => onUpdateNode(node.id, { systemPrompt: e.target.value })}
                    className="studio-scroll ui-input w-full rounded-lg border px-3 py-2 text-xs leading-relaxed outline-none"
                  />
                </label>

                {skills.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[var(--ui-text-muted)]">
                      Attached Local Skills &amp; AGENTS.md
                    </span>
                    <div className="ui-subtle space-y-1 rounded-lg border p-2">
                      {skills.map((sk) => {
                        const checked = node.attachedSkillIds.includes(sk.id);
                        return (
                          <label
                            key={sk.id}
                            className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 hover:bg-[var(--ui-hover-surface)]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = checked
                                  ? node.attachedSkillIds.filter((id) => id !== sk.id)
                                  : [...node.attachedSkillIds, sk.id];
                                onUpdateNode(node.id, { attachedSkillIds: next });
                              }}
                              className="mt-0.5 accent-blue-600"
                            />
                            <span className="text-xs leading-tight">
                              <span className="font-medium text-[var(--ui-text-primary)]">{sk.name}</span>
                              <span className="block text-[11px] text-[var(--ui-text-faint)]">
                                {sk.sourceLabel} · {sk.kind.replace('_', ' ')}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Latest Output & Usage Metrics */}
            {nodeState && (nodeState.output || nodeState.error || nodeState.thought) && (
              <div className="ui-divider-line space-y-2 border-t pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--ui-text-muted)]">Latest Output</span>
                  {!isRunning && activeRun && (
                    <button
                      type="button"
                      onClick={() => onRetryFromNode(node.id)}
                      className="flex items-center gap-1 text-xs font-medium text-[var(--ui-accent-text)] hover:underline cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Run from here</span>
                    </button>
                  )}
                </div>

                {nodeState.usage && (
                  <div className="text-[11px] font-mono text-[var(--ui-text-faint)] tabular-nums">
                    {nodeState.usage.inputTokens + nodeState.usage.outputTokens} tok
                    {nodeState.usage.isEstimated ? ' est.' : ''} ·{' '}
                    {formatCostUsd(nodeState.usage.estimatedCostUsd)}
                    {nodeState.failoverUsed ? ' · failover' : ''}
                    {nodeState.redactedCount ? ` · ${nodeState.redactedCount} redacted` : ''}
                  </div>
                )}

                {nodeState.error && (
                  <div className="ui-alert-danger flex items-start gap-2 rounded-lg border p-3 text-xs">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{nodeState.error}</span>
                  </div>
                )}

                {nodeState.thought && (
                  <details className="ui-subtle rounded-lg border p-2.5 text-xs">
                    <summary className="cursor-pointer font-medium text-[var(--ui-text-muted)]">
                      Reasoning Summary
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-[var(--ui-text-secondary)]">
                      {nodeState.thought}
                    </pre>
                  </details>
                )}

                {nodeState.output && (
                  <pre className="studio-scroll ui-subtle max-h-[220px] overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 font-mono text-xs leading-relaxed text-[var(--ui-text-primary)]">
                    {nodeState.output}
                  </pre>
                )}

                {nodeState.output && (node.type === 'output' || node.type === 'approval') && (
                  <>
                    <button
                      type="button"
                      onClick={onOpenWorkbench}
                      className="ui-btn-outline flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer"
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      <span>Open Full Plan &amp; Patch in Workbench</span>
                    </button>
                    <ApprovedActionsPanel
                      key={`${node.id}:${nodeState.endedAt || 'live'}:${activeTicketContext?.ticketId || 'none'}`}
                      defaultText={nodeState.output}
                      redmineStatus={redmineStatus}
                      repoStatus={repoStatus}
                      modules={modulesStatus.modules}
                      docsDirLabel={modulesStatus.docsDirLabel}
                      autoRedactOutbound={autoRedactOutbound}
                      defaultTicketId={activeTicketContext?.ticketId}
                      defaultModuleId={activeTicketContext?.moduleId}
                      defaultTrack={activeTicketContext?.track}
                      defaultTitle={activeTicketContext?.title}
                      onDocSaved={onDocSaved}
                    />
                  </>
                )}
              </div>
            )}

            <div className="ui-divider-line flex items-center gap-2 border-t pt-3">
              <button
                type="button"
                onClick={() => onDuplicateNode(node.id)}
                disabled={isRunning}
                className="ui-btn-outline flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteNode(node.id)}
                disabled={isRunning}
                className="ui-btn-danger-outline flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </>
        )}

        {/* EDGE RULE EDITOR */}
        {mode.kind === 'edge' && edge && (
          <div className="space-y-4">
            <div className="text-xs text-[var(--ui-text-faint)]">
              {workflow.nodes.find((n) => n.id === edge.sourceId)?.label || edge.sourceId}
              <span className="mx-1.5">→</span>
              {workflow.nodes.find((n) => n.id === edge.targetId)?.label || edge.targetId}
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--ui-text-muted)]">Route Label</span>
              <input
                type="text"
                value={edge.label}
                onChange={(e) => onUpdateEdge(edge.id, { label: e.target.value })}
                className="ui-input w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[var(--ui-text-muted)]">Branching Condition</span>
              <select
                value={edge.conditionType}
                onChange={(e) =>
                  onUpdateEdge(edge.id, { conditionType: e.target.value as ConditionType })
                }
                className="ui-input w-full rounded-lg border px-3 py-1.5 text-sm outline-none"
              >
                {(Object.keys(CONDITION_LABELS) as ConditionType[]).map((ct) => (
                  <option key={ct} value={ct}>
                    {CONDITION_LABELS[ct]}
                  </option>
                ))}
              </select>
            </label>

            {edge.conditionType !== 'always' && edge.conditionType !== 'fallback' && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">
                  {edge.conditionType === 'ai_semantic'
                    ? 'Routing Criteria (natural language)'
                    : edge.conditionType === 'json_equals'
                      ? 'Field Path = Value (e.g. status=approve)'
                      : 'Expression'}
                </span>
                <textarea
                  rows={3}
                  value={edge.conditionValue}
                  onChange={(e) => onUpdateEdge(edge.id, { conditionValue: e.target.value })}
                  className="ui-input w-full rounded-lg border px-3 py-2 text-xs outline-none"
                />
              </label>
            )}

            <div className="flex items-center justify-between gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">Priority</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={edge.priority}
                  onChange={(e) =>
                    onUpdateEdge(edge.id, { priority: Math.max(1, Number(e.target.value) || 1) })
                  }
                  className="ui-input w-20 rounded-lg border px-3 py-1.5 font-mono text-xs outline-none"
                />
              </label>

              <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-[var(--ui-text-secondary)]">
                <input
                  type="checkbox"
                  checked={Boolean(edge.isLoopBack)}
                  onChange={(e) => onUpdateEdge(edge.id, { isLoopBack: e.target.checked })}
                  className="accent-blue-600"
                />
                <span>Loop-back arc</span>
              </label>
            </div>

            {edgeState && (
              <div className="ui-subtle rounded-lg border p-3 text-xs space-y-1">
                <div className="font-medium capitalize text-[var(--ui-text-primary)]">
                  Last Run: {edgeState.status}
                </div>
                {edgeState.rationale && (
                  <div className="text-[var(--ui-text-muted)]">{edgeState.rationale}</div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => onDeleteEdge(edge.id)}
              disabled={isRunning}
              className="ui-btn-danger-outline flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Remove Conduit</span>
            </button>
          </div>
        )}

        {/* PROVIDERS & SECURITY TOGGLES */}
        {mode.kind === 'providers' && (
          <div className="space-y-4">
            <div className="ui-subtle space-y-2.5 rounded-lg border p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ui-text-primary)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" />
                <span>Runtime Security Controls</span>
              </div>
              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={localOnlyMode}
                  onChange={(e) => onToggleLocalOnly(e.target.checked)}
                  className="mt-0.5 accent-emerald-600"
                />
                <span>
                  <span className="font-medium text-[var(--ui-text-primary)]">Strict local-only mode</span>
                  <span className="block text-[11px] text-[var(--ui-text-faint)]">
                    Blocks all cloud LLM calls on the server; allows only loopback Ollama.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={autoRedactOutbound}
                  onChange={(e) => onToggleAutoRedact(e.target.checked)}
                  className="mt-0.5 accent-blue-600"
                />
                <span>
                  <span className="font-medium text-[var(--ui-text-primary)]">Auto-redact outbound secrets</span>
                  <span className="block text-[11px] text-[var(--ui-text-faint)]">
                    Scans intermediate outputs and attached skills before calling cloud models.
                  </span>
                </span>
              </label>
            </div>

            <div className="ui-subtle space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--ui-text-primary)]">
                  Session Defaults (Every Run)
                </span>
                <span className="font-mono text-[10px] text-[var(--ui-text-faint)]">
                  {defaultSkillIds.length} pinned
                </span>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--ui-text-muted)]">
                  Ponytail Discipline Mode
                </span>
                <select
                  value={ponytailLevel}
                  onChange={(e) => onChangePonytailLevel(e.target.value as PonytailLevel)}
                  className="ui-input w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none cursor-pointer"
                >
                  <option value="ultra">Ultra (smallest diff, strict YAGNI)</option>
                  <option value="full">Full (minimal surgical diffs)</option>
                  <option value="lite">Lite (pragmatic &amp; focused)</option>
                  <option value="off">Off</option>
                </select>
              </label>
              <p className="text-[10.5px] text-[var(--ui-text-faint)]">
                Automatically injected into every workflow execution, Workbench plan, and patch draft.
              </p>
            </div>

            <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">
              API keys load strictly from your server <span className="font-mono">.env</span> environment and are never entered in or sent to the browser.
            </p>
            <div className="ui-divide-y ui-divider-line divide-y border-y">
              {providers.map((p) => (
                <div key={p.id} className="flex items-start justify-between gap-3 py-3">
                  <div>
                    <div className="text-sm font-medium text-[var(--ui-text-primary)]">{p.label}</div>
                    <div className="font-mono text-[11px] text-[var(--ui-text-faint)]">{p.envKeyName}</div>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    {p.configured ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ui-success-text)]" />
                        <span className="text-[var(--ui-success-text)]">Ready</span>
                      </>
                    ) : (
                      <span className="text-[var(--ui-text-faint)]">Not set</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="ui-divider-line space-y-2 border-t pt-3">
              <div className="text-xs font-semibold text-[var(--ui-text-primary)]">
                Local Integrations (Server .env)
              </div>
              <div className="ui-subtle ui-divide-y divide-y rounded-lg border px-3">
                <div className="space-y-1.5 py-2.5 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-medium text-[var(--ui-text-primary)]">Redmine Ticket Portal</div>
                      <div className="font-mono text-[10.5px] text-[var(--ui-text-faint)]">
                        {redmineStatus.configured
                          ? `Host: ${redmineStatus.hostLabel}`
                          : 'REDMINE_BASE_URL + REDMINE_API_KEY'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {redmineStatus.configured && (
                        <button
                          type="button"
                          disabled={redmineTest.busy}
                          onClick={() => void handleTestRedmine()}
                          className="ui-btn-outline rounded border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50 cursor-pointer"
                        >
                          {redmineTest.busy ? 'Testing…' : 'Test'}
                        </button>
                      )}
                      <span
                        className="font-medium"
                        style={{
                          color: redmineStatus.configured
                            ? 'var(--ui-success-text)'
                            : 'var(--ui-text-faint)',
                        }}
                      >
                        {redmineStatus.configured ? 'Ready' : 'Not set'}
                      </span>
                    </div>
                  </div>
                  {redmineTest.message && (
                    <div
                      className="text-[10.5px]"
                      style={{
                        color: redmineTest.ok ? 'var(--ui-success-text)' : 'var(--ui-danger-text)',
                      }}
                    >
                      {redmineTest.message}
                    </div>
                  )}
                </div>

                <div className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[var(--ui-text-primary)]">Local Code Repository</div>
                    <div className="font-mono text-[10.5px] text-[var(--ui-text-faint)]">
                      {repoStatus.enabled
                        ? `Folder: ${repoStatus.rootLabel}`
                        : 'ENABLE_LOCAL_REPO_ACCESS + LOCAL_REPO_ROOT'}
                    </div>
                  </div>
                  <span
                    className="font-medium"
                    style={{
                      color: repoStatus.enabled ? 'var(--ui-success-text)' : 'var(--ui-text-faint)',
                    }}
                  >
                    {repoStatus.enabled ? 'Ready' : 'Off'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* LOCAL SKILLS & ANTIGRAVITY AGENTS */}
        {mode.kind === 'skills' && (() => {
          const q = skillQuery.trim().toLowerCase();
          const filteredSkills = skills.filter((sk) => {
            if (skillFilter !== 'all' && (sk.group || 'skill') !== skillFilter) return false;
            if (!q) return true;
            return (
              sk.name.toLowerCase().includes(q) ||
              sk.description.toLowerCase().includes(q) ||
              (sk.pluginName || '').toLowerCase().includes(q) ||
              sk.sourceLabel.toLowerCase().includes(q)
            );
          });

          const countByGroup = (g: SkillGroup) =>
            skills.filter((s) => (s.group || 'skill') === g).length;

          return (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-[var(--ui-text-muted)]">
                  Read-only Antigravity agents, rules &amp; skills.
                </p>
                <button
                  type="button"
                  onClick={onRefreshSkills}
                  className="ui-btn-outline flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium shrink-0 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Refresh</span>
                </button>
              </div>

              {antigravity.configured && (
                <div className="ui-subtle rounded-lg border p-2.5 text-[11px] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--ui-text-primary)]">
                      Antigravity Connected
                    </span>
                    <span className="font-mono text-[10px] text-[var(--ui-text-faint)]">
                      {antigravity.configLabel}
                    </span>
                  </div>
                  <div className="text-[var(--ui-text-muted)]">
                    {skills.length} items indexed
                    {antigravity.hasHooksJson ? ' · safety_guard hooks present' : ''}
                  </div>
                  {antigravity.mcpServerNames.length > 0 && (
                    <div className="text-[var(--ui-text-faint)]">
                      <span className="font-medium text-[var(--ui-text-secondary)]">MCPs: </span>
                      <span className="font-mono text-[10px]">
                        {antigravity.mcpServerNames.join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {skills.length === 0 ? (
                <div className="ui-subtle rounded-lg border p-3 text-xs leading-relaxed space-y-2">
                  <p className="font-medium text-[var(--ui-text-primary)]">No local agents or skills discovered yet</p>
                  <p className="text-[var(--ui-text-muted)]">
                    When running locally, set{' '}
                    <span className="font-mono">ENABLE_LOCAL_SKILL_DISCOVERY=true</span> and point{' '}
                    <span className="font-mono">ANTIGRAVITY_CONFIG_DIR</span> to your{' '}
                    <span className="font-mono">.gemini</span> folder (or list folders in{' '}
                    <span className="font-mono">LOCAL_SKILLS_DIRS</span>).
                  </p>
                  <p className="text-[11px] text-[var(--ui-text-faint)]">
                    Global discovery: {discoveryEnabled ? 'enabled' : 'disabled'} · Scanned: {rootsScanned.join(', ') || 'Workspace'}
                  </p>
                </div>
              ) : (
                <>
                  <input
                    type="text"
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                    placeholder="Filter agents, plugins, or skills..."
                    className="ui-input w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  />

                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'all', label: `All (${skills.length})` },
                        { id: 'skill', label: `Skills (${countByGroup('skill')})` },
                        { id: 'plugin_skill', label: `Plugins (${countByGroup('plugin_skill')})` },
                        { id: 'rule', label: `Rules (${countByGroup('rule')})` },
                        { id: 'memory', label: `Guides (${countByGroup('memory')})` },
                        { id: 'builtin', label: `Built-in (${countByGroup('builtin')})` },
                      ] as Array<{ id: 'all' | SkillGroup; label: string }>
                    )
                      .filter((tab) => tab.id === 'all' || countByGroup(tab.id as SkillGroup) > 0)
                      .map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setSkillFilter(tab.id)}
                          className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium cursor-pointer transition-colors ${
                            skillFilter === tab.id
                              ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                              : 'ui-btn-outline'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                  </div>

                  <div className="space-y-2">
                    {filteredSkills.length === 0 ? (
                      <p className="text-xs text-[var(--ui-text-faint)]">
                        No matches for &ldquo;{skillQuery}&rdquo;.
                      </p>
                    ) : (
                      filteredSkills.map((sk) => {
                        const attached = attachTarget?.attachedSkillIds.includes(sk.id) || false;
                        return (
                          <div
                            key={sk.id}
                            className="ui-card rounded-lg border p-2.5 space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-[var(--ui-text-primary)]">
                                  {sk.name}
                                </div>
                                <div className="truncate text-[10.5px] text-[var(--ui-text-faint)]">
                                  {sk.pluginName ? `${sk.pluginName} · ` : ''}
                                  {sk.suggestedNodeType || 'agent'}
                                  {sk.nested ? ' · nested' : ''}
                                  {' · '}
                                  {(sk.byteSize / 1024).toFixed(1)} KB
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={isRunning}
                                  onClick={() => onSpawnNodeFromSkill(sk)}
                                  className="ui-btn-outline rounded-md border px-2 py-1 text-[10.5px] font-medium whitespace-nowrap disabled:opacity-45 cursor-pointer"
                                  title={`Create a new ${sk.suggestedNodeType || 'agent'} node using ${sk.name}`}
                                >
                                  + Node
                                </button>
                                {attachTarget && attachTarget.type !== 'input' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = attached
                                        ? attachTarget.attachedSkillIds.filter((id) => id !== sk.id)
                                        : [...attachTarget.attachedSkillIds, sk.id];
                                      onUpdateNode(attachTarget.id, { attachedSkillIds: next });
                                    }}
                                    className={`rounded-md px-2 py-1 text-[10.5px] font-medium whitespace-nowrap cursor-pointer ${
                                      attached
                                        ? 'bg-blue-600 text-white hover:bg-blue-700'
                                        : 'ui-btn-outline border'
                                    }`}
                                  >
                                    {attached ? 'Attached' : 'Attach'}
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="line-clamp-2 text-[11px] text-[var(--ui-text-muted)]">
                              {sk.description}
                            </p>
                            <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--ui-text-secondary)]">
                              <input
                                type="checkbox"
                                checked={defaultSkillIds.includes(sk.id)}
                                onChange={() => onToggleDefaultSkill(sk.id)}
                                className="accent-blue-600"
                              />
                              <span>Pin as session default (apply to every run &amp; plan)</span>
                            </label>
                            {sk.requiresApprovalHint && (
                              <p className="text-[10.5px] font-medium text-[var(--ui-warn-text)]">
                                Tip: Spawns with human approval gate enabled.
                              </p>
                            )}
                            <details className="text-[11px]">
                              <summary className="cursor-pointer font-medium text-[var(--ui-text-faint)]">
                                Preview text
                              </summary>
                              <pre className="studio-scroll ui-subtle mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap rounded border p-2 font-mono text-[10.5px] text-[var(--ui-text-secondary)]">
                                {sk.contentPreview}
                              </pre>
                            </details>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {/* RUN HISTORY & COST */}
        {mode.kind === 'history' && (
          <div className="space-y-3">
            {activeRun?.totals && (
              <div className="ui-subtle grid grid-cols-3 gap-2 rounded-lg border p-2.5 text-center">
                <div>
                  <div className="font-mono text-xs font-semibold text-[var(--ui-text-primary)] tabular-nums">
                    {activeRun.totals.inputTokens + activeRun.totals.outputTokens}
                  </div>
                  <div className="text-[10px] text-[var(--ui-text-faint)]">
                    Tokens{activeRun.totals.isEstimated ? ' (est.)' : ''}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-xs font-semibold text-[var(--ui-text-primary)] tabular-nums">
                    {formatCostUsd(activeRun.totals.estimatedCostUsd)}
                  </div>
                  <div className="text-[10px] text-[var(--ui-text-faint)]">Est. Cost</div>
                </div>
                <div>
                  <div className="font-mono text-xs font-semibold capitalize text-[var(--ui-text-primary)]">
                    {activeRun.mode === 'dry_run' ? 'Dry' : 'Live'}
                  </div>
                  <div className="text-[10px] text-[var(--ui-text-faint)]">Mode</div>
                </div>
              </div>
            )}

            {activeRun && (
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">
                  Stage-by-Stage Token &amp; Status Breakdown
                </span>
                <div className="ui-card ui-divide-y divide-y overflow-hidden rounded-lg border">
                  {workflow.nodes.map((wfNode, idx) => {
                    const st = activeRun.nodeStates[wfNode.id];
                    const inTok = st?.usage?.inputTokens || 0;
                    const outTok = st?.usage?.outputTokens || 0;
                    const total = inTok + outTok;
                    const statusKey = st?.status || 'idle';
                    const statusText = st?.status ? st.status.replace('_', ' ') : 'idle';

                    return (
                      <button
                        key={wfNode.id}
                        type="button"
                        onClick={() => onSelectNode(wfNode.id)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--ui-hover-surface)] cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-[var(--ui-text-primary)]">
                            {idx + 1}. {wfNode.label}
                          </div>
                          <div className="truncate text-[10.5px] text-[var(--ui-text-faint)]">
                            <span
                              className="font-semibold capitalize"
                              style={{ color: `var(--node-status-${statusKey})` }}
                            >
                              {statusText}
                            </span>
                            {st?.providerId ? ` · ${st.providerId}` : ''}
                            {st?.modelUsed ? ` (${st.modelUsed})` : ''}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className="text-[11px] font-semibold text-[var(--ui-text-primary)]">
                            {total > 0 ? `${total.toLocaleString()} tok` : '—'}
                          </div>
                          <div className="text-[10px] text-[var(--ui-text-faint)]">
                            {total > 0
                              ? `${inTok}/${outTok} · ${formatCostUsd(st?.usage?.estimatedCostUsd || 0)}`
                              : '0 in / 0 out'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {wfRuns.length === 0 ? (
              <p className="ui-subtle rounded-lg border p-4 text-xs text-[var(--ui-text-muted)]">
                No runs recorded yet for this workflow. Click Run Workflow to stream your first live execution or test a dry run.
              </p>
            ) : (
              wfRuns.map((r) => {
                const isSelectedRun = activeRun?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onSelectRun(r)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                      isSelectedRun
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
                        : 'ui-card hover:bg-[var(--ui-hover-surface)]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-medium">
                      <span className="capitalize text-[var(--ui-text-primary)]">
                        {r.status.replace('_', ' ')} · {r.mode === 'dry_run' ? 'dry' : 'live'}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ui-text-faint)] tabular-nums">
                        {r.totals ? formatCostUsd(r.totals.estimatedCostUsd) : '$0.00'}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-[var(--ui-text-muted)]">{r.prompt}</p>
                  </button>
                );
              })
            )}

            {activeRun && activeRun.events.length > 0 && (
              <div className="ui-divider-line space-y-1.5 border-t pt-3">
                <span className="text-xs font-medium text-[var(--ui-text-muted)]">Execution Trace</span>
                <div className="studio-scroll ui-subtle max-h-56 overflow-y-auto space-y-1 rounded-lg border p-2.5">
                  {activeRun.events.map((ev) => (
                    <div key={ev.id} className="text-[11px] leading-snug text-[var(--ui-text-secondary)]">
                      <span className="mr-1.5 font-mono text-[var(--ui-text-faint)] tabular-nums">
                        {new Date(ev.timestamp).toLocaleTimeString([], {
                          hour12: false,
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                      <span
                        className={ev.level === 'security' ? 'font-medium' : ''}
                        style={
                          ev.level === 'error'
                            ? { color: 'var(--ui-danger-text)' }
                            : ev.level === 'security'
                              ? { color: 'var(--ui-warn-text)' }
                              : undefined
                        }
                      >
                        {ev.message}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* BACKUPS & ENCRYPTED PORTABILITY */}
        {mode.kind === 'backups' && (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">
              Workflows auto-save to browser storage and mirror integrity-checked snapshots. Encrypted bundles use AES-256-GCM strictly inside your browser.
            </p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onCreateBackup}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
              >
                <span>Save Snapshot</span>
              </button>
              <button
                type="button"
                onClick={onExportEncrypted}
                className="ui-btn-outline flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Encrypted Export</span>
              </button>
              <button
                type="button"
                onClick={onExportWorkflow}
                className="ui-btn-outline flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Plain JSON</span>
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="ui-btn-outline flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import File</span>
              </button>
              <button
                type="button"
                onClick={onResetTemplates}
                className="ui-btn-outline col-span-2 flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Starter Templates</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportFile(file);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="ui-divider-line space-y-2 border-t pt-3">
              <span className="text-xs font-medium text-[var(--ui-text-muted)]">
                Server Snapshots ({backups.length})
              </span>
              {backups.length === 0 ? (
                <p className="text-xs text-[var(--ui-text-faint)]">
                  No snapshots saved yet. Click Save Snapshot to store an atomic local recovery copy.
                </p>
              ) : (
                <div className="space-y-2">
                  {backups.map((b) => (
                    <div
                      key={b.id}
                      className="ui-card flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--ui-text-primary)] tabular-nums">
                          {new Date(b.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                        <div className="text-[11px] text-[var(--ui-text-faint)] tabular-nums">
                          {b.workflowCount} workflows · {b.runCount} runs · {b.reason.replace('_', ' ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRestoreBackup(b.id)}
                          className="rounded px-2 py-1 text-[11px] font-medium text-[var(--ui-accent-text)] hover:bg-[var(--ui-accent-soft)] cursor-pointer transition-colors"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteBackup(b.id)}
                          className="rounded p-1 text-[var(--ui-text-faint)] hover:bg-[var(--ui-danger-soft)] hover:text-[var(--ui-danger-text)] cursor-pointer transition-colors"
                          aria-label="Delete snapshot"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
