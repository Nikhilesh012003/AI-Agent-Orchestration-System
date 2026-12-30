import { resolveSkillContext } from './localSkills.ts';
import {
  isCustomProviderLoopback,
  isValidProviderId,
  runStructuredJson,
  streamProviderStep,
  type ProviderId,
} from './providers.ts';
import { listRepoFiles, readRepoFile } from './repo.ts';
import { redactSecrets, scanSecrets } from './security.ts';

export type PonytailLevel = 'off' | 'lite' | 'full' | 'ultra';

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

export function normalizePonytailLevel(value: unknown): PonytailLevel {
  if (value === 'lite' || value === 'full' || value === 'ultra') return value;
  return 'off';
}

export function buildPonytailDirective(level: PonytailLevel): string {
  if (level === 'ultra') {
    return [
      'ACTIVE CODING DISCIPLINE: PONYTAIL ULTRA MODE.',
      '- Make the absolute smallest working diff that solves the requirement cleanly.',
      '- Strict YAGNI: zero speculative abstractions, zero unrelated refactors, zero decorative helpers, zero untouched-file edits.',
      '- Reuse existing project patterns and utilities before writing new code.',
      '- Every line changed must trace directly to the ticket requirement.',
    ].join('\n');
  }
  if (level === 'full') {
    return [
      'ACTIVE CODING DISCIPLINE: PONYTAIL FULL MODE.',
      '- Prefer minimal, surgical diffs over broad rewrites.',
      '- Keep functions direct, avoid unnecessary abstractions, and leave unrelated code untouched.',
    ].join('\n');
  }
  if (level === 'lite') {
    return 'ACTIVE CODING DISCIPLINE: PONYTAIL LITE MODE. Keep changes focused and pragmatic; avoid unnecessary bloat.';
  }
  return '';
}

function chooseProvider(rawProvider: unknown, localOnly: boolean): ProviderId {
  const requested: ProviderId = isValidProviderId(rawProvider) ? rawProvider : 'gemini';
  const isLocalAllowed =
    requested === 'ollama' || (requested === 'custom' && isCustomProviderLoopback());
  if (localOnly && !isLocalAllowed) {
    throw new Error(
      `Strict local-only mode blocked outbound call to "${requested}". Switch to Ollama (or a loopback wrapper) or disable local-only mode.`,
    );
  }
  return requested;
}

function parseLooseJson<T>(raw: string): T {
  const stripped = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(stripped) as T;
  } catch {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1)) as T;
    }
    throw new Error('Model returned an invalid JSON payload. Try again or switch model.');
  }
}

export function formatPlanMarkdown(params: {
  ticketId?: string;
  track?: string;
  moduleName?: string;
  title?: string;
  plan: Omit<WorkbenchPlan, 'markdown' | 'redactedCount' | 'providerUsed'>;
}): string {
  const heading = params.ticketId
    ? `# Ticket #${params.ticketId}: ${params.title || 'Implementation Plan'}`
    : `# ${params.title || 'Implementation Plan'}`;
  const filesBlock =
    params.plan.files.length > 0
      ? params.plan.files
          .map(
            (f) =>
              `### [${f.action.toUpperCase()}] \`${f.path}\`\n- **Why:** ${f.reason}\n${f.steps.map((s) => `  - ${s}`).join('\n')}`,
          )
          .join('\n\n')
      : '_No specific file changes listed._';

  return [
    heading,
    '',
    params.ticketId ? `- **Ticket:** #${params.ticketId}` : '',
    params.track ? `- **Track:** ${params.track}` : '',
    params.moduleName ? `- **Module:** ${params.moduleName}` : '',
    `- **Summary:** ${params.plan.summary}`,
    '',
    '## Requirement / Root Cause',
    params.plan.rootCauseOrGoal,
    '',
    '## File-by-File Plan',
    filesBlock,
    '',
    '## Verification & Tests',
    params.plan.verificationSteps.map((v) => `- [ ] ${v}`).join('\n') || '- [ ] Verify targeted flows.',
    '',
    '## Prevention & Precautions for the Future',
    params.plan.futurePrecautions.map((p) => `- ${p}`).join('\n') || '- Keep changes minimal and documented.',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

export async function generateRepoAwarePlan(params: {
  brief: string;
  ticketId?: string;
  track?: string;
  moduleId?: string | null;
  moduleName?: string;
  title?: string;
  attachedPaths: string[];
  ponytailLevel: PonytailLevel;
  attachedSkillIds: string[];
  providerId?: unknown;
  modelId?: string;
  localOnly: boolean;
  autoRedactOutbound: boolean;
}): Promise<WorkbenchPlan> {
  const providerId = chooseProvider(params.providerId, params.localOnly);
  const isLocalAllowed =
    providerId === 'ollama' || (providerId === 'custom' && isCustomProviderLoopback());

  const cleanBrief = params.brief.trim().slice(0, 24_000);
  if (!cleanBrief) {
    throw new Error('Ticket brief or task description cannot be empty.');
  }

  let repoFilesList: string[] = [];
  const fileSnippets: string[] = [];
  if (params.moduleId || process.env.ENABLE_LOCAL_REPO_ACCESS?.trim().toLowerCase() === 'true') {
    try {
      repoFilesList = listRepoFiles('', params.moduleId || null).slice(0, 120);
    } catch {
      repoFilesList = [];
    }
    for (const rel of params.attachedPaths.slice(0, 8)) {
      if (typeof rel !== 'string' || !rel.trim()) continue;
      try {
        const read = readRepoFile(rel.trim(), params.moduleId || null);
        fileSnippets.push(
          `--- FILE: ${read.relativePath} (${read.byteSize} bytes) ---\n${read.content.slice(0, 18_000)}`,
        );
      } catch {
        fileSnippets.push(`--- FILE: ${rel.trim()} (unavailable or unreadable) ---`);
      }
    }
  }

  let skillContext = resolveSkillContext(params.attachedSkillIds);
  let contextBlock = [
    params.ticketId ? `Ticket: #${params.ticketId}` : '',
    params.track ? `Track: ${params.track}` : '',
    params.moduleName ? `Module: ${params.moduleName}` : '',
    '',
    'TICKET / REQUIREMENT BRIEF:',
    cleanBrief,
    repoFilesList.length > 0
      ? `\nMODULE REPOSITORY FILE TREE (sample):\n${repoFilesList.join('\n')}`
      : '',
    fileSnippets.length > 0
      ? `\nATTACHED REAL SOURCE FILES:\n${fileSnippets.join('\n\n')}`
      : '\n(No local source files attached — ground paths strictly in the repo tree or mark as best-guess.)',
  ]
    .filter(Boolean)
    .join('\n');

  let redactedCount = 0;
  if (!isLocalAllowed) {
    redactedCount = scanSecrets(contextBlock).length + scanSecrets(skillContext).length;
    if (redactedCount > 0 && params.autoRedactOutbound) {
      contextBlock = redactSecrets(contextBlock);
      skillContext = redactSecrets(skillContext);
    }
  }

  const ponytailText = buildPonytailDirective(params.ponytailLevel);
  const systemInstruction = [
    'You are a Principal Full-Stack Software Engineer producing a precise, minimal-diff implementation plan grounded in real repository files.',
    ponytailText,
    skillContext ? `Attached read-only engineering rules & skills:\n${skillContext}` : '',
    'Return ONLY valid JSON matching the requested schema. Every file path should be relative to the module repo root. Prefer exact existing paths when visible.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const schema = {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      rootCauseOrGoal: { type: 'string' },
      files: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            action: { type: 'string' },
            reason: { type: 'string' },
            steps: { type: 'array', items: { type: 'string' } },
          },
          required: ['path', 'action', 'reason', 'steps'],
        },
      },
      verificationSteps: { type: 'array', items: { type: 'string' } },
      futurePrecautions: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary', 'rootCauseOrGoal', 'files', 'verificationSteps', 'futurePrecautions'],
  };

  let rawResult: {
    summary?: string;
    rootCauseOrGoal?: string;
    files?: Array<{ path?: string; action?: string; reason?: string; steps?: string[] }>;
    verificationSteps?: string[];
    futurePrecautions?: string[];
  };

  try {
    rawResult = await runStructuredJson<typeof rawResult>({
      providerId,
      modelId: typeof params.modelId === 'string' ? params.modelId : undefined,
      systemInstruction,
      userInput: contextBlock,
      schema,
    });
  } catch {
    // Retry via raw streaming fallback with loose JSON parser for wrappers that omit strict schema support
    let text = '';
    await streamProviderStep({
      providerId,
      modelId: typeof params.modelId === 'string' && params.modelId.trim() ? params.modelId.trim() : 'gemini-helium',
      systemInstruction: `${systemInstruction}\nOutput strictly valid JSON with keys: summary, rootCauseOrGoal, files ([{path, action, reason, steps}]), verificationSteps, futurePrecautions.`,
      userInput: contextBlock,
      thinkingLevel: 'medium',
      onDelta: (c) => {
        text += c;
      },
    });
    rawResult = parseLooseJson<typeof rawResult>(text);
  }

  const normalizedFiles: WorkbenchPlanFile[] = (Array.isArray(rawResult.files) ? rawResult.files : [])
    .slice(0, 12)
    .map((f): WorkbenchPlanFile => ({
      path: String(f.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, ''),
      action: f.action === 'create' ? 'create' : 'modify',
      reason: String(f.reason || 'Required by ticket plan').slice(0, 300),
      steps: (Array.isArray(f.steps) ? f.steps : []).map((s) => String(s).slice(0, 260)).slice(0, 8),
    }))
    .filter((f) => f.path.length > 0);

  const planBody = {
    summary: String(rawResult.summary || 'Minimal implementation plan generated.').slice(0, 600),
    rootCauseOrGoal: String(rawResult.rootCauseOrGoal || 'See ticket brief.').slice(0, 1600),
    files: normalizedFiles,
    verificationSteps: (Array.isArray(rawResult.verificationSteps) ? rawResult.verificationSteps : [])
      .map((s) => String(s).slice(0, 260))
      .slice(0, 10),
    futurePrecautions: (Array.isArray(rawResult.futurePrecautions) ? rawResult.futurePrecautions : [])
      .map((s) => String(s).slice(0, 260))
      .slice(0, 8),
  };

  return {
    ...planBody,
    markdown: formatPlanMarkdown({
      ticketId: params.ticketId,
      track: params.track,
      moduleName: params.moduleName,
      title: params.title,
      plan: planBody,
    }),
    redactedCount,
    providerUsed: providerId,
  };
}

export async function draftFilePatch(params: {
  relativePath: string;
  moduleId?: string | null;
  action: 'modify' | 'create';
  planText: string;
  fileInstructions?: string;
  ponytailLevel: PonytailLevel;
  attachedSkillIds: string[];
  providerId?: unknown;
  modelId?: string;
  localOnly: boolean;
  autoRedactOutbound: boolean;
}): Promise<{
  relativePath: string;
  originalContent: string;
  proposedContent: string;
  changeSummary: string;
  isNewFile: boolean;
  redactedCount: number;
}> {
  const providerId = chooseProvider(params.providerId, params.localOnly);
  const isLocalAllowed =
    providerId === 'ollama' || (providerId === 'custom' && isCustomProviderLoopback());

  const cleanRel = params.relativePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel) throw new Error('Target relative file path is required.');

  let originalContent = '';
  let isNewFile = params.action === 'create';
  try {
    const existing = readRepoFile(cleanRel, params.moduleId || null);
    originalContent = existing.content;
    isNewFile = false;
  } catch (err) {
    if (params.action !== 'create') {
      throw err instanceof Error ? err : new Error('Could not read target file from module repo.');
    }
    isNewFile = true;
  }

  let skillContext = resolveSkillContext(params.attachedSkillIds);
  let userInput = [
    `TARGET FILE: ${cleanRel} (${isNewFile ? 'NEW FILE' : 'EXISTING FILE'})`,
    '',
    'APPROVED IMPLEMENTATION PLAN:',
    params.planText.slice(0, 14_000),
    params.fileInstructions ? `\nSPECIFIC INSTRUCTIONS FOR THIS FILE:\n${params.fileInstructions}` : '',
    isNewFile
      ? '\nCreate the complete, clean, production-ready contents of this new file.'
      : `\nCURRENT FILE CONTENT:\n\`\`\`\n${originalContent}\n\`\`\``,
  ]
    .filter(Boolean)
    .join('\n');

  let redactedCount = 0;
  if (!isLocalAllowed) {
    redactedCount = scanSecrets(userInput).length + scanSecrets(skillContext).length;
    if (redactedCount > 0 && params.autoRedactOutbound) {
      userInput = redactSecrets(userInput);
      skillContext = redactSecrets(skillContext);
    }
  }

  const ponytailText = buildPonytailDirective(params.ponytailLevel);
  const systemInstruction = [
    'You are a Senior Full-Stack Engineer writing a precise, minimal-diff replacement file based strictly on the approved plan.',
    ponytailText,
    skillContext ? `Attached read-only engineering rules & skills:\n${skillContext}` : '',
    'Preserve all existing untouched code, formatting, imports, and comments verbatim. Do NOT omit unchanged lines with "// ... rest of file".',
    'Return ONLY a JSON object with keys: "changeSummary" (1-2 concise sentences) and "proposedContent" (the FULL complete file text).',
  ]
    .filter(Boolean)
    .join('\n\n');

  const schema = {
    type: 'object',
    properties: {
      changeSummary: { type: 'string' },
      proposedContent: { type: 'string' },
    },
    required: ['changeSummary', 'proposedContent'],
  };

  let parsed: { changeSummary?: string; proposedContent?: string };
  try {
    parsed = await runStructuredJson<typeof parsed>({
      providerId,
      modelId: typeof params.modelId === 'string' ? params.modelId : undefined,
      systemInstruction,
      userInput,
      schema,
    });
  } catch {
    let buffer = '';
    await streamProviderStep({
      providerId,
      modelId: typeof params.modelId === 'string' && params.modelId.trim() ? params.modelId.trim() : 'gemini-helium',
      systemInstruction: `${systemInstruction}\nReturn strictly valid JSON only.`,
      userInput,
      thinkingLevel: 'medium',
      onDelta: (c) => {
        buffer += c;
      },
    });
    parsed = parseLooseJson<typeof parsed>(buffer);
  }

  if (typeof parsed.proposedContent !== 'string' || !parsed.proposedContent.trim()) {
    throw new Error('Model returned empty replacement file content.');
  }

  return {
    relativePath: cleanRel,
    originalContent,
    proposedContent: parsed.proposedContent,
    changeSummary: String(parsed.changeSummary || 'Drafted minimal patch matching the approved plan.').slice(0, 400),
    isNewFile,
    redactedCount,
  };
}
