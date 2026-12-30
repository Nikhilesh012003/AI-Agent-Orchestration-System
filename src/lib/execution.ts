import type {
  AgentNode,
  EdgeRunState,
  NodeRunState,
  PonytailLevel,
  ProviderId,
  RunEvent,
  UsageMetrics,
  Workflow,
  WorkflowEdge,
  WorkflowRun,
} from '../types/workflow';
import { computeUsageCost, estimateTokensFromText } from './pricing';

export interface RunOptions {
  mode: 'live' | 'dry_run';
  localOnly: boolean;
  autoRedactOutbound: boolean;
  ponytailLevel?: PonytailLevel;
  defaultSkillIds?: string[];
  onUpdate: (run: WorkflowRun) => void;
  onPacket: (edgeId: string) => void;
  onAwaitApproval: (nodeId: string, draftOutput: string) => Promise<{ approved: boolean; editedOutput?: string }>;
}

function makeEvent(
  level: RunEvent['level'],
  message: string,
  nodeId?: string,
  edgeId?: string,
): RunEvent {
  return {
    id: `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    level,
    message,
    nodeId,
    edgeId,
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => resolve(), ms);
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

function interpolateTemplate(
  template: string | undefined,
  goal: string,
  prevBundle: string,
  workflowNodes: AgentNode[],
  nodeStates: Record<string, NodeRunState>,
): string {
  if (!template || !template.trim()) {
    return prevBundle ? `Original Workflow Goal:\n${goal}\n\n${prevBundle}` : goal;
  }

  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, rawKey: string) => {
    const key = rawKey.trim();
    if (key.toLowerCase() === 'goal') return goal;
    if (key.toLowerCase() === 'prev') return prevBundle || goal;
    if (key.toLowerCase().startsWith('node:')) {
      const ref = key.slice(5).trim().toLowerCase();
      const target = workflowNodes.find(
        (n) => n.id.toLowerCase() === ref || n.label.toLowerCase() === ref,
      );
      if (target) return nodeStates[target.id]?.output || '';
    }
    return match;
  });
}

function sumRunTotals(nodeStates: Record<string, NodeRunState>): UsageMetrics {
  let inputTokens = 0;
  let outputTokens = 0;
  let estimatedCostUsd = 0;
  let isEstimated = false;

  for (const ns of Object.values(nodeStates)) {
    if (!ns.usage) continue;
    inputTokens += ns.usage.inputTokens;
    outputTokens += ns.usage.outputTokens;
    estimatedCostUsd += ns.usage.estimatedCostUsd;
    if (ns.usage.isEstimated) isEstimated = true;
  }

  return {
    inputTokens,
    outputTokens,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    isEstimated,
  };
}

function checkDeterministicEdge(edge: WorkflowEdge, upstreamText: string): boolean | null {
  if (edge.conditionType === 'always') return true;
  if (edge.conditionType === 'fallback') return null;

  if (edge.conditionType === 'contains') {
    const needle = edge.conditionValue.trim().toLowerCase();
    if (!needle) return true;
    return upstreamText.toLowerCase().includes(needle);
  }

  if (edge.conditionType === 'regex') {
    try {
      const rx = new RegExp(edge.conditionValue, 'i');
      return rx.test(upstreamText);
    } catch {
      return false;
    }
  }

  if (edge.conditionType === 'json_equals') {
    const [rawPath, expected] = edge.conditionValue.split('=').map((s) => s.trim());
    if (!rawPath) return false;
    try {
      const cleaned = upstreamText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const obj = JSON.parse(cleaned) as Record<string, unknown>;
      const val = rawPath.split('.').reduce<unknown>((acc, key) => {
        if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
          return (acc as Record<string, unknown>)[key];
        }
        return undefined;
      }, obj);
      return String(val ?? '').toLowerCase() === (expected || '').toLowerCase();
    } catch {
      return false;
    }
  }

  return null;
}

async function streamNodeAttempt(
  providerId: ProviderId,
  modelId: string,
  node: AgentNode,
  userInput: string,
  options: RunOptions,
  signal: AbortSignal,
  onDelta: (chunk: string) => void,
  onThought: (chunk: string) => void,
  onRedacted: (count: number) => void,
): Promise<{
  output: string;
  thought: string;
  modelUsed: string;
  usage: UsageMetrics;
  redactedCount: number;
}> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.localOnly) headers['x-orbital-local-only'] = '1';

  const res = await fetch('/api/workflow/execute-step', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      providerId,
      modelId,
      nodeLabel: node.label,
      systemPrompt: node.systemPrompt,
      thinkingLevel: node.thinkingLevel,
      attachedSkillIds: Array.from(
        new Set([...(options.defaultSkillIds || []), ...(node.attachedSkillIds || [])]),
      ),
      ponytailLevel: options.ponytailLevel || 'off',
      localOnly: options.localOnly,
      autoRedactOutbound: options.autoRedactOutbound,
      userInput,
    }),
    signal,
  });

  if (!res.ok || !res.body) {
    const errPayload = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errPayload?.error || `Execution failed (${res.status}).`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  let thought = '';
  let modelUsed = modelId;
  let redactedCount = 0;
  let usage: UsageMetrics = computeUsageCost(
    providerId,
    modelId,
    estimateTokensFromText(userInput),
    0,
    true,
  );

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() || '';

    for (const frame of frames) {
      const eventLine = frame.split('\n').find((l) => l.startsWith('event:'));
      const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
      if (!eventLine || !dataLine) continue;
      const event = eventLine.slice(6).trim();
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (event === 'meta' && typeof payload.redactedCount === 'number' && payload.redactedCount > 0) {
        redactedCount = payload.redactedCount;
        onRedacted(redactedCount);
      } else if (event === 'delta' && typeof payload.text === 'string') {
        output += payload.text;
        onDelta(payload.text);
      } else if (event === 'thought' && typeof payload.text === 'string') {
        thought += payload.text;
        onThought(payload.text);
      } else if (event === 'done') {
        if (typeof payload.output === 'string' && payload.output.length >= output.length) {
          output = payload.output;
        }
        if (typeof payload.modelUsed === 'string') {
          modelUsed = payload.modelUsed;
        }
        if (typeof payload.redactedCount === 'number') {
          redactedCount = Math.max(redactedCount, payload.redactedCount);
        }
        const rawUsage = payload.usage as {
          inputTokens?: number;
          outputTokens?: number;
          isEstimated?: boolean;
        } | undefined;
        if (rawUsage && typeof rawUsage.inputTokens === 'number' && typeof rawUsage.outputTokens === 'number') {
          usage = computeUsageCost(
            providerId,
            modelUsed,
            rawUsage.inputTokens,
            rawUsage.outputTokens,
            rawUsage.isEstimated !== false,
          );
        } else {
          usage = computeUsageCost(
            providerId,
            modelUsed,
            estimateTokensFromText(userInput),
            estimateTokensFromText(output),
            true,
          );
        }
      } else if (event === 'error') {
        throw new Error(typeof payload.error === 'string' ? payload.error : 'Agent step failed.');
      }
    }
  }

  return { output, thought, modelUsed, usage, redactedCount };
}

async function evaluateOutgoingBranches(
  sourceNode: AgentNode,
  outgoingEdges: WorkflowEdge[],
  upstreamOutput: string,
  options: RunOptions,
  signal: AbortSignal,
): Promise<{ chosen: WorkflowEdge[]; skipped: WorkflowEdge[]; rationales: Record<string, string> }> {
  const sorted = [...outgoingEdges].sort((a, b) => a.priority - b.priority);
  const rationales: Record<string, string> = {};

  if (sorted.length <= 1 && (!sorted[0] || sorted[0].conditionType === 'always')) {
    for (const e of sorted) rationales[e.id] = 'Unconditional route';
    return { chosen: sorted, skipped: [], rationales };
  }

  const unconditional = sorted.filter((e) => e.conditionType === 'always');
  const conditional = sorted.filter((e) => e.conditionType !== 'always');

  // Check deterministic rules first (used in both live and dry-run modes)
  if (sourceNode.type !== 'router' && conditional.every((e) => e.conditionType !== 'ai_semantic')) {
    const matched: WorkflowEdge[] = [...unconditional];
    const skipped: WorkflowEdge[] = [];
    let anyMatched = false;

    for (const edge of conditional) {
      if (edge.conditionType === 'fallback') continue;
      const hit = checkDeterministicEdge(edge, upstreamOutput);
      if (hit) {
        matched.push(edge);
        rationales[edge.id] = `Matched ${edge.conditionType} rule`;
        anyMatched = true;
      } else {
        skipped.push(edge);
        rationales[edge.id] = `Did not match ${edge.conditionType} rule`;
      }
    }

    const fallbacks = conditional.filter((e) => e.conditionType === 'fallback');
    for (const fb of fallbacks) {
      if (!anyMatched) {
        matched.push(fb);
        rationales[fb.id] = 'Fallback route selected';
      } else {
        skipped.push(fb);
        rationales[fb.id] = 'Bypassed (higher-priority rule matched)';
      }
    }
    return { chosen: matched, skipped, rationales };
  }

  for (const edge of conditional) {
    if (edge.conditionType === 'contains' || edge.conditionType === 'regex' || edge.conditionType === 'json_equals') {
      const hit = checkDeterministicEdge(edge, upstreamOutput);
      if (hit === true) {
        rationales[edge.id] = `Matched "${edge.conditionValue}"`;
        return {
          chosen: [...unconditional, edge],
          skipped: conditional.filter((e) => e.id !== edge.id),
          rationales,
        };
      }
    }
  }

  const aiCandidates = conditional.filter(
    (e) => e.conditionType === 'ai_semantic' || e.conditionType === 'fallback',
  );

  // In dry-run mode or strict local-only with non-ollama router, skip external LLM branch calls
  const skipCloudCall = options.mode === 'dry_run' || (options.localOnly && sourceNode.providerId !== 'ollama');

  if (!skipCloudCall && aiCandidates.length > 0 && !signal.aborted) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (options.localOnly) headers['x-orbital-local-only'] = '1';

      const res = await fetch('/api/workflow/evaluate-branch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          providerId: sourceNode.providerId,
          modelId: sourceNode.customModelId?.trim() || sourceNode.modelId,
          upstreamOutput,
          localOnly: options.localOnly,
          autoRedactOutbound: options.autoRedactOutbound,
          candidates: aiCandidates.map((e) => ({
            edgeId: e.id,
            label: e.label,
            criteria: e.conditionType === 'fallback' ? 'Default fallback when no other branch applies.' : e.conditionValue,
          })),
        }),
        signal,
      });

      if (res.ok) {
        const data = (await res.json()) as { selectedEdgeId: string; rationale: string };
        const selected = conditional.find((e) => e.id === data.selectedEdgeId) || aiCandidates[0];
        rationales[selected.id] = data.rationale || 'Selected by routing gate';
        for (const e of conditional) {
          if (e.id !== selected.id) {
            rationales[e.id] = 'Not selected by routing gate';
          }
        }
        return {
          chosen: [...unconditional, selected],
          skipped: conditional.filter((e) => e.id !== selected.id),
          rationales,
        };
      }
    } catch {
      // Fall back deterministically below
    }
  }

  const fallbackEdge =
    options.mode === 'dry_run'
      ? aiCandidates[0] || conditional[0]
      : conditional.find((e) => e.conditionType === 'fallback') || conditional[0];

  if (fallbackEdge) {
    rationales[fallbackEdge.id] =
      options.mode === 'dry_run'
        ? 'Dry run picked highest-priority route (no API call)'
        : 'Fallback route selected';
    for (const e of conditional) {
      if (e.id !== fallbackEdge.id) rationales[e.id] = 'Skipped';
    }
    return {
      chosen: [...unconditional, fallbackEdge],
      skipped: conditional.filter((e) => e.id !== fallbackEdge.id),
      rationales,
    };
  }

  return { chosen: sorted, skipped: [], rationales };
}

export async function runWorkflowGraph(
  workflow: Workflow,
  prompt: string,
  signal: AbortSignal,
  options: RunOptions,
  seedFromRun?: WorkflowRun,
  resumeNodeId?: string,
): Promise<WorkflowRun> {
  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  const incomingMap = new Map<string, WorkflowEdge[]>();
  const outgoingMap = new Map<string, WorkflowEdge[]>();

  for (const n of workflow.nodes) {
    incomingMap.set(n.id, []);
    outgoingMap.set(n.id, []);
  }
  for (const e of workflow.edges) {
    if (e.isLoopBack) continue;
    if (incomingMap.has(e.targetId) && outgoingMap.has(e.sourceId)) {
      incomingMap.get(e.targetId)!.push(e);
      outgoingMap.get(e.sourceId)!.push(e);
    }
  }

  const nodeStates: Record<string, NodeRunState> = {};
  const edgeStates: Record<string, EdgeRunState> = {};

  for (const n of workflow.nodes) {
    if (seedFromRun && resumeNodeId && n.id !== resumeNodeId && seedFromRun.nodeStates[n.id]?.status === 'completed') {
      nodeStates[n.id] = { ...seedFromRun.nodeStates[n.id] };
    } else {
      nodeStates[n.id] = { status: 'idle', output: '', thought: '' };
    }
  }
  for (const e of workflow.edges) {
    if (seedFromRun && resumeNodeId && seedFromRun.edgeStates[e.id]?.status === 'traversed' && e.sourceId !== resumeNodeId) {
      edgeStates[e.id] = { ...seedFromRun.edgeStates[e.id] };
    } else {
      edgeStates[e.id] = { status: 'idle' };
    }
  }

  const run: WorkflowRun = {
    id: `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    workflowId: workflow.id,
    workflowName: workflow.name,
    prompt,
    mode: options.mode,
    startedAt: new Date().toISOString(),
    status: 'running',
    nodeStates,
    edgeStates,
    events: [
      makeEvent(
        'info',
        options.mode === 'dry_run'
          ? `Started dry run for "${workflow.name}" (no API calls)`
          : `Started live run for "${workflow.name}"${options.localOnly ? ' [local-only]' : ''}`,
      ),
    ],
    totals: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, isEstimated: true },
  };

  const emit = () => {
    run.totals = sumRunTotals(run.nodeStates);
    options.onUpdate({
      ...run,
      nodeStates: { ...run.nodeStates },
      edgeStates: { ...run.edgeStates },
      events: [...run.events],
      totals: { ...run.totals },
    });
  };
  emit();

  const markReachableSkips = () => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const node of workflow.nodes) {
        if (run.nodeStates[node.id].status !== 'idle') continue;
        const inc = incomingMap.get(node.id) || [];
        if (inc.length > 0 && inc.every((e) => run.edgeStates[e.id].status === 'skipped')) {
          run.nodeStates[node.id] = { status: 'skipped', output: '', thought: '' };
          for (const outEdge of outgoingMap.get(node.id) || []) {
            if (run.edgeStates[outEdge.id].status === 'idle') {
              run.edgeStates[outEdge.id] = { status: 'skipped', rationale: 'Upstream node skipped' };
            }
          }
          changed = true;
        }
      }
    }
  };

  const executeSingleNode = async (node: AgentNode) => {
    const incEdges = (incomingMap.get(node.id) || []).filter(
      (e) => run.edgeStates[e.id].status === 'traversed' || run.edgeStates[e.id].status === 'active',
    );
    const startTs = Date.now();
    const maxIterations = Math.min(5, Math.max(1, node.maxIterations || 1));
    const effectiveModel = node.customModelId?.trim() || node.modelId;

    const prevBundle =
      incEdges.length > 0
        ? incEdges
            .map((e) => {
              const src = nodeMap.get(e.sourceId);
              return `### Input from ${src?.label || e.sourceId}\n${run.nodeStates[e.sourceId]?.output || ''}`;
            })
            .join('\n\n')
        : '';

    let latestOutput = '';
    let latestThought = '';
    let latestModelUsed = effectiveModel;
    let totalUsage: UsageMetrics = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, isEstimated: true };
    let totalRedacted = 0;
    let usedFailover = false;

    for (let iter = 1; iter <= maxIterations; iter += 1) {
      if (signal.aborted) break;

      const iterationPromptBase = interpolateTemplate(
        node.inputTemplate,
        prompt,
        prevBundle,
        workflow.nodes,
        run.nodeStates,
      );
      const userInput =
        iter > 1
          ? `${iterationPromptBase}\n\n--- Refinement Iteration ${iter}/${maxIterations} ---\nPrevious draft:\n${latestOutput}\nImprove clarity and address any missing details.`
          : iterationPromptBase;

      run.nodeStates[node.id] = {
        status: 'running',
        output: iter > 1 ? '' : '',
        thought: '',
        startedAt: new Date(startTs).toISOString(),
        providerId: node.providerId,
        modelUsed: effectiveModel,
        iteration: iter,
      };
      run.events.push(
        makeEvent(
          'info',
          `Running ${node.label}${maxIterations > 1 ? ` (iteration ${iter}/${maxIterations})` : ''}`,
          node.id,
        ),
      );
      emit();

      if (node.type === 'input') {
        latestOutput = prompt;
        latestModelUsed = 'intake';
        break;
      }

      if (options.mode === 'dry_run') {
        await sleep(480, signal);
        if (signal.aborted) break;
        const preview = userInput.slice(0, 140).replace(/\s+/g, ' ');
        latestOutput =
          node.type === 'router'
            ? `[Dry Run · ${node.label}] Evaluated upstream input ("${preview}…"). VERDICT: READY.`
            : `[Dry Run · ${node.label}] Simulated response using ${node.providerId}/${effectiveModel}.\nReceived prompt preview: "${preview}…"`;
        latestThought = `[Dry Run] Template interpolated (${userInput.length} chars). No external API call sent.`;
        latestModelUsed = `${effectiveModel} (dry run)`;
        totalUsage = {
          inputTokens: totalUsage.inputTokens + estimateTokensFromText(userInput),
          outputTokens: totalUsage.outputTokens + estimateTokensFromText(latestOutput),
          estimatedCostUsd: 0,
          isEstimated: true,
        };
      } else {
        // Live call with exponential backoff retry + optional fallback provider failover
        const attempts: Array<{ providerId: ProviderId; modelId: string; isFallback: boolean }> = [];
        const retries = Math.min(3, Math.max(0, node.maxRetries || 0));
        for (let r = 0; r <= retries; r += 1) {
          attempts.push({ providerId: node.providerId, modelId: effectiveModel, isFallback: false });
        }
        if (node.fallbackProviderId) {
          const fbAllowed = !options.localOnly || node.fallbackProviderId === 'ollama';
          if (fbAllowed) {
            attempts.push({
              providerId: node.fallbackProviderId,
              modelId: node.fallbackModelId?.trim() || node.modelId,
              isFallback: true,
            });
          }
        }

        let succeeded = false;
        let lastErr = 'Execution error.';

        for (let a = 0; a < attempts.length; a += 1) {
          if (signal.aborted) break;
          const target = attempts[a];
          if (a > 0) {
            if (target.isFallback) {
              usedFailover = true;
              run.events.push(
                makeEvent(
                  'info',
                  `${node.label}: Failing over to ${target.providerId}/${target.modelId}`,
                  node.id,
                ),
              );
            } else {
              const backoffMs = 600 * Math.pow(2, a - 1);
              run.events.push(
                makeEvent('info', `${node.label}: Retrying in ${(backoffMs / 1000).toFixed(1)}s…`, node.id),
              );
              emit();
              await sleep(backoffMs, signal);
            }
            run.nodeStates[node.id] = {
              ...run.nodeStates[node.id],
              output: '',
              thought: '',
              providerId: target.providerId,
              modelUsed: target.modelId,
            };
            emit();
          }

          try {
            const res = await streamNodeAttempt(
              target.providerId,
              target.modelId,
              node,
              userInput,
              options,
              signal,
              (delta) => {
                run.nodeStates[node.id] = {
                  ...run.nodeStates[node.id],
                  output: (run.nodeStates[node.id]?.output || '') + delta,
                };
                emit();
              },
              (thoughtDelta) => {
                run.nodeStates[node.id] = {
                  ...run.nodeStates[node.id],
                  thought: (run.nodeStates[node.id]?.thought || '') + thoughtDelta,
                };
                emit();
              },
              (count) => {
                run.events.push(
                  makeEvent(
                    'security',
                    `Leak guard redacted ${count} secret pattern(s) before calling ${target.providerId}`,
                    node.id,
                  ),
                );
              },
            );

            latestOutput = res.output;
            latestThought = res.thought;
            latestModelUsed = res.modelUsed;
            totalRedacted += res.redactedCount;
            totalUsage = {
              inputTokens: totalUsage.inputTokens + res.usage.inputTokens,
              outputTokens: totalUsage.outputTokens + res.usage.outputTokens,
              estimatedCostUsd: Number((totalUsage.estimatedCostUsd + res.usage.estimatedCostUsd).toFixed(6)),
              isEstimated: totalUsage.isEstimated || res.usage.isEstimated,
            };
            succeeded = true;
            break;
          } catch (err) {
            lastErr = signal.aborted
              ? 'Stopped by user.'
              : err instanceof Error
                ? err.message
                : 'Execution error.';
          }
        }

        if (!succeeded) {
          run.nodeStates[node.id] = {
            ...run.nodeStates[node.id],
            status: 'failed',
            error: lastErr,
            endedAt: new Date().toISOString(),
            durationMs: Date.now() - startTs,
            failoverUsed: usedFailover,
          };
          run.events.push(makeEvent('error', `${node.label}: ${lastErr}`, node.id));
          emit();
          return;
        }
      }

      if (
        node.loopUntilContains?.trim() &&
        latestOutput.toLowerCase().includes(node.loopUntilContains.trim().toLowerCase())
      ) {
        run.events.push(
          makeEvent(
            'info',
            `${node.label} met loop exit condition on iteration ${iter}`,
            node.id,
          ),
        );
        break;
      }
    }

    if (signal.aborted) return;

    // Human Approval Gate pause
    if (node.type === 'approval' || node.requireApproval) {
      run.status = 'awaiting_approval';
      run.pendingApprovalNodeId = node.id;
      run.nodeStates[node.id] = {
        ...run.nodeStates[node.id],
        status: 'awaiting_approval',
        output: latestOutput || prevBundle || prompt,
        thought: latestThought,
        providerId: node.providerId,
        modelUsed: latestModelUsed,
        redactedCount: totalRedacted,
        failoverUsed: usedFailover,
        usage: totalUsage,
      };
      run.events.push(makeEvent('info', `Paused at approval gate "${node.label}"`, node.id));
      emit();

      const decision = await options.onAwaitApproval(node.id, run.nodeStates[node.id].output);
      run.pendingApprovalNodeId = undefined;

      if (!decision.approved || signal.aborted) {
        run.status = 'stopped';
        run.nodeStates[node.id] = {
          ...run.nodeStates[node.id],
          status: 'failed',
          error: 'Rejected at approval gate.',
          endedAt: new Date().toISOString(),
          durationMs: Date.now() - startTs,
        };
        run.events.push(makeEvent('error', `Rejected at "${node.label}"`, node.id));
        emit();
        return;
      }

      if (typeof decision.editedOutput === 'string') {
        latestOutput = decision.editedOutput;
      }
      run.status = 'running';
      run.events.push(makeEvent('success', `Approved "${node.label}" to continue`, node.id));
    }

    run.nodeStates[node.id] = {
      status: 'completed',
      output: latestOutput,
      thought: latestThought,
      startedAt: new Date(startTs).toISOString(),
      endedAt: new Date().toISOString(),
      durationMs: Date.now() - startTs,
      providerId: node.providerId,
      modelUsed: latestModelUsed,
      checkpointedAt: new Date().toISOString(),
      iteration: maxIterations > 1 ? Math.min(run.nodeStates[node.id].iteration || 1, maxIterations) : undefined,
      redactedCount: totalRedacted || undefined,
      failoverUsed: usedFailover || undefined,
      usage: totalUsage,
    };
    run.events.push(makeEvent('success', `Completed ${node.label} (${latestModelUsed})`, node.id));
    emit();

    const outs = outgoingMap.get(node.id) || [];
    if (outs.length === 0) return;

    for (const oe of outs) {
      run.edgeStates[oe.id] = { status: 'evaluating' };
    }
    emit();

    const { chosen, skipped, rationales } = await evaluateOutgoingBranches(
      node,
      outs,
      run.nodeStates[node.id].output,
      options,
      signal,
    );

    for (const oe of skipped) {
      run.edgeStates[oe.id] = { status: 'skipped', rationale: rationales[oe.id] };
    }
    for (const oe of chosen) {
      run.edgeStates[oe.id] = {
        status: 'traversed',
        rationale: rationales[oe.id],
        packetPulseAt: Date.now(),
      };
      options.onPacket(oe.id);
      run.events.push(
        makeEvent(
          'route',
          `Routed ${node.label} → ${nodeMap.get(oe.targetId)?.label || oe.targetId} (${oe.label})`,
          node.id,
          oe.id,
        ),
      );
    }
    markReachableSkips();
    emit();
  };

  let hadFailure = false;
  let safety = 0;

  while (!signal.aborted && safety < 40) {
    safety += 1;
    markReachableSkips();

    const ready = workflow.nodes.filter((node) => {
      const state = run.nodeStates[node.id]?.status;
      if (state !== 'idle') return false;
      const inc = incomingMap.get(node.id) || [];
      if (inc.length === 0) return true;
      const allResolved = inc.every((e) => {
        const es = run.edgeStates[e.id]?.status;
        return es === 'traversed' || es === 'skipped';
      });
      if (!allResolved) return false;
      return inc.some((e) => run.edgeStates[e.id]?.status === 'traversed');
    });

    if (ready.length === 0) break;

    await Promise.all(ready.map((node) => executeSingleNode(node)));
    if (ready.some((n) => run.nodeStates[n.id].status === 'failed')) {
      hadFailure = true;
      break;
    }
  }

  run.endedAt = new Date().toISOString();
  if (run.status === 'running' || run.status === 'awaiting_approval') {
    run.status = signal.aborted ? 'stopped' : hadFailure ? 'failed' : 'completed';
  }
  run.events.push(
    makeEvent(
      run.status === 'completed' ? 'success' : 'error',
      run.status === 'completed'
        ? `Workflow ${options.mode === 'dry_run' ? 'dry run' : 'run'} completed`
        : run.status === 'stopped'
          ? 'Workflow run stopped'
          : 'Workflow run stopped due to a step error',
    ),
  );
  emit();

  return run;
}
