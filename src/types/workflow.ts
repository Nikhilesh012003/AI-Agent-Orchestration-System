export type NodeType = 'input' | 'agent' | 'router' | 'critic' | 'approval' | 'output';

export type ProviderId =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'mistral'
  | 'ollama'
  | 'custom';

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export type ConditionType =
  | 'always'
  | 'ai_semantic'
  | 'contains'
  | 'regex'
  | 'json_equals'
  | 'fallback';

export type NodeRunStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'skipped'
  | 'failed';

export type EdgeRunStatus = 'idle' | 'evaluating' | 'active' | 'traversed' | 'skipped';

export interface ProviderDescriptor {
  id: ProviderId;
  label: string;
  configured: boolean;
  local: boolean;
  supportsStreaming: boolean;
  models: Array<{ id: string; label: string }>;
  envKeyName: string;
}

export interface RedmineStatus {
  configured: boolean;
  hostLabel: string | null;
}

export interface RepoStatus {
  enabled: boolean;
  rootLabel: string | null;
}

export type TicketTrack =
  | 'BR'
  | 'Program'
  | 'Task'
  | 'Support'
  | 'Technical Requirement';

export interface ModuleRepoItem {
  id: string;
  key: string;
  label: string;
  rootLabel: string;
  available: boolean;
}

export interface ModulesStatus {
  fileFound: boolean;
  modules: ModuleRepoItem[];
  docsDirLabel: string;
  docsUsingCustomDir: boolean;
}

export interface RedmineIssueSummary {
  id: number;
  subject: string;
  project: string;
  tracker: string;
  status: string;
  priority: string;
  assignedTo: string;
  updatedOn: string;
  descriptionPreview: string;
  isDemo?: boolean;
}

export interface TicketDocMeta {
  fileName: string;
  ticketId: string | null;
  moduleId: string | null;
  track: string | null;
  title: string;
  updatedAt: string;
  byteSize: number;
}

export type PonytailLevel = 'off' | 'lite' | 'full' | 'ultra';

export interface RepoSearchHit {
  relativePath: string;
  line: number;
  snippet: string;
}

export interface WorkbenchPlanFile {
  path: string;
  action: 'modify' | 'create';
  reason: string;
  steps: string[];
}

export interface WorkbenchPlan {
  summary: string;
  rootCauseOrGoal: string;
  files: WorkbenchPlanFile[];
  verificationSteps: string[];
  futurePrecautions: string[];
  markdown: string;
  redactedCount: number;
  providerUsed: ProviderId;
}

export type SkillGroup = 'rule' | 'memory' | 'skill' | 'plugin_skill' | 'builtin';

export interface AntigravityMeta {
  configured: boolean;
  configLabel: string | null;
  mcpServerNames: string[];
  hasHooksJson: boolean;
  builtinSkillsFound: number;
}

export interface LocalSkillItem {
  id: string;
  name: string;
  kind: 'agents_md' | 'skill' | 'plugin';
  group?: SkillGroup;
  pluginName?: string;
  nested?: boolean;
  suggestedNodeType?: 'agent' | 'critic' | 'router' | 'approval' | 'output';
  requiresApprovalHint?: boolean;
  sourceLabel: string;
  description: string;
  contentPreview: string;
  byteSize: number;
}

export interface AgentNode {
  id: string;
  type: NodeType;
  label: string;
  roleSummary: string;
  providerId: ProviderId;
  modelId: string;
  customModelId?: string;
  fallbackProviderId?: ProviderId | '';
  fallbackModelId?: string;
  thinkingLevel: ThinkingLevel;
  systemPrompt: string;
  inputTemplate?: string;
  requireApproval?: boolean;
  maxIterations?: number;
  loopUntilContains?: string;
  attachedSkillIds: string[];
  position: { x: number; z: number };
  maxRetries: number;
}

export interface WorkflowEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  conditionType: ConditionType;
  conditionValue: string;
  priority: number;
  isLoopBack?: boolean;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  samplePrompt: string;
  updatedAt: string;
  nodes: AgentNode[];
  edges: WorkflowEdge[];
}

export interface UsageMetrics {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  isEstimated: boolean;
}

export interface NodeRunState {
  status: NodeRunStatus;
  output: string;
  thought: string;
  error?: string;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  providerId?: ProviderId;
  modelUsed?: string;
  checkpointedAt?: string;
  iteration?: number;
  redactedCount?: number;
  failoverUsed?: boolean;
  usage?: UsageMetrics;
}

export interface EdgeRunState {
  status: EdgeRunStatus;
  rationale?: string;
  packetPulseAt?: number;
}

export interface RunEvent {
  id: string;
  timestamp: string;
  nodeId?: string;
  edgeId?: string;
  level: 'info' | 'route' | 'success' | 'error' | 'security';
  message: string;
}

export interface WorkflowRun {
  id: string;
  workflowId: string;
  workflowName: string;
  prompt: string;
  mode: 'live' | 'dry_run';
  startedAt: string;
  endedAt?: string;
  status: 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'stopped';
  pendingApprovalNodeId?: string;
  nodeStates: Record<string, NodeRunState>;
  edgeStates: Record<string, EdgeRunState>;
  events: RunEvent[];
  totals?: UsageMetrics;
}

export interface BackupMeta {
  id: string;
  createdAt: string;
  reason: 'auto' | 'manual' | 'pre_delete' | 'pre_import';
  workflowCount: number;
  runCount: number;
  checksum: string;
  byteSize: number;
}

export interface StoreSnapshot {
  version: number;
  workflows: Workflow[];
  activeWorkflowId: string;
  runs: WorkflowRun[];
  localOnlyMode?: boolean;
  autoRedactOutbound?: boolean;
  ponytailLevel?: PonytailLevel;
  defaultSkillIds?: string[];
}

export type CameraPreset = 'overview' | 'top' | 'front' | 'focus';

export type DrawerMode =
  | { kind: 'none' }
  | { kind: 'node'; nodeId: string }
  | { kind: 'edge'; edgeId: string }
  | { kind: 'map' }
  | { kind: 'providers' }
  | { kind: 'skills' }
  | { kind: 'history' }
  | { kind: 'backups' };
