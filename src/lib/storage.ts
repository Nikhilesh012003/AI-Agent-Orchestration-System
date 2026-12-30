import type { BackupMeta, StoreSnapshot, Workflow, WorkflowRun } from '../types/workflow';
import { redactSecretsInText } from './redaction';
import { STARTER_WORKFLOWS } from './templates';

const STORAGE_KEY = 'orbital_relay_store_v1';
const STORAGE_BACKUP_KEY = 'orbital_relay_store_v1_backup';
const MAX_RUNS = 30;

export function createInitialSnapshot(): StoreSnapshot {
  return {
    version: 1,
    workflows: STARTER_WORKFLOWS,
    activeWorkflowId: STARTER_WORKFLOWS[0].id,
    runs: [],
    localOnlyMode: false,
    autoRedactOutbound: true,
  };
}

function isValidWorkflow(item: unknown): item is Workflow {
  if (!item || typeof item !== 'object') return false;
  const w = item as Partial<Workflow>;
  return (
    typeof w.id === 'string' &&
    typeof w.name === 'string' &&
    Array.isArray(w.nodes) &&
    Array.isArray(w.edges)
  );
}

export function validateSnapshot(input: unknown): StoreSnapshot | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<StoreSnapshot>;
  if (!Array.isArray(raw.workflows) || raw.workflows.length === 0) return null;
  const validWorkflows = raw.workflows.filter(isValidWorkflow);
  if (validWorkflows.length === 0) return null;

  const activeId =
    typeof raw.activeWorkflowId === 'string' &&
    validWorkflows.some((w) => w.id === raw.activeWorkflowId)
      ? raw.activeWorkflowId
      : validWorkflows[0].id;

  const runs = Array.isArray(raw.runs)
    ? (raw.runs.filter((r) => r && typeof r === 'object' && typeof (r as WorkflowRun).id === 'string').slice(0, MAX_RUNS) as WorkflowRun[])
    : [];

  return {
    version: 1,
    workflows: validWorkflows,
    activeWorkflowId: activeId,
    runs,
    localOnlyMode: Boolean(raw.localOnlyMode),
    autoRedactOutbound: raw.autoRedactOutbound !== false,
  };
}

export function loadLocalStore(): StoreSnapshot {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = validateSnapshot(JSON.parse(raw));
      if (parsed) return parsed;
    }
    const backup = window.localStorage.getItem(STORAGE_BACKUP_KEY);
    if (backup) {
      const parsedBackup = validateSnapshot(JSON.parse(backup));
      if (parsedBackup) return parsedBackup;
    }
  } catch {
    // Fall back safely to starter templates
  }
  return createInitialSnapshot();
}

export function saveLocalStore(snapshot: StoreSnapshot): void {
  try {
    const current = window.localStorage.getItem(STORAGE_KEY);
    if (current) {
      window.localStorage.setItem(STORAGE_BACKUP_KEY, current);
    }
    const trimmed: StoreSnapshot = {
      ...snapshot,
      runs: snapshot.runs.slice(0, MAX_RUNS),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Storage quota full — avoid crashing the studio
  }
}

export function exportWorkflowJson(workflow: Workflow): string {
  const sanitized = {
    schema: 'orbital-relay-workflow-v1',
    exportedAt: new Date().toISOString(),
    workflow: {
      ...workflow,
      samplePrompt: redactSecretsInText(workflow.samplePrompt),
      nodes: workflow.nodes.map((n) => ({
        ...n,
        systemPrompt: redactSecretsInText(n.systemPrompt),
        attachedSkillIds: [],
      })),
    },
  };
  return JSON.stringify(sanitized, null, 2);
}

export function parseImportedWorkflowJson(rawText: string): Workflow | null {
  if (rawText.length > 512_000) return null;
  try {
    const parsed = JSON.parse(rawText) as { workflow?: unknown };
    const candidate = parsed.workflow ?? parsed;
    if (!isValidWorkflow(candidate)) return null;
    return {
      ...candidate,
      id: `wf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: new Date().toISOString(),
      nodes: candidate.nodes.map((n) => ({
        ...n,
        attachedSkillIds: [],
      })),
    };
  } catch {
    return null;
  }
}

export async function fetchServerBackups(): Promise<BackupMeta[]> {
  const res = await fetch('/api/backups');
  if (!res.ok) return [];
  const data = (await res.json()) as { backups?: BackupMeta[] };
  return Array.isArray(data.backups) ? data.backups : [];
}

export async function createServerBackup(
  snapshot: StoreSnapshot,
  reason: BackupMeta['reason'],
): Promise<BackupMeta | null> {
  try {
    const res = await fetch('/api/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason,
        workflowCount: snapshot.workflows.length,
        runCount: snapshot.runs.length,
        payload: snapshot,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { backup?: BackupMeta };
    return data.backup ?? null;
  } catch {
    return null;
  }
}

export async function restoreServerBackup(id: string): Promise<StoreSnapshot | null> {
  const res = await fetch(`/api/backups/${encodeURIComponent(id)}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { backup?: { payload?: unknown } };
  return validateSnapshot(data.backup?.payload);
}

export async function deleteServerBackup(id: string): Promise<boolean> {
  const res = await fetch(`/api/backups/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return res.ok;
}
