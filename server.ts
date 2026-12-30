import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { deleteBackup, listBackups, readBackup, saveBackup } from './server/backups.ts';
import {
  discoverLocalSkills,
  getValidSkillIds,
  resolveSkillContext,
} from './server/localSkills.ts';
import {
  isCustomProviderLoopback,
  isValidProviderId,
  listProviders,
  runStructuredJson,
  streamProviderStep,
  type ProviderId,
} from './server/providers.ts';
import {
  getModulesStatus,
  listTicketDocs,
  readTicketDoc,
  saveApprovedTicketDoc,
} from './server/modules.ts';
import {
  fetchRedmineIssue,
  getRedmineStatus,
  listRedmineIssues,
  postRedmineComment,
  testRedmineConnection,
} from './server/redmine.ts';
import {
  applyApprovedRepoPatch,
  getRepoStatus,
  listRepoFiles,
  readRepoFile,
  searchRepoFiles,
} from './server/repo.ts';
import {
  buildPonytailDirective,
  draftFilePatch,
  generateRepoAwarePlan,
  normalizePonytailLevel,
} from './server/workbench.ts';
import {
  createRateLimiter,
  redactSecrets,
  sanitizeErrorMessage,
  scanSecrets,
  validateSameOrigin,
} from './server/security.ts';

const PORT = Number(process.env.PORT) || 3000;
const BIND_HOST = process.env.BIND_HOST?.trim() || '0.0.0.0';

async function bootstrap(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (avoid X-Frame-Options to remain compatible with preview iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use('/api', validateSameOrigin);

  const apiLimiter = createRateLimiter(120, 60_000);
  const execLimiter = createRateLimiter(45, 60_000);

  app.use('/api/backups', express.json({ limit: '2mb' }));
  app.use('/api', express.json({ limit: '512kb' }));

  app.get('/api/providers', apiLimiter, (_req, res) => {
    res.json({
      providers: listProviders(),
    });
  });

  app.get('/api/local-skills', apiLimiter, (req, res) => {
    const force = req.query.refresh === '1';
    const result = discoverLocalSkills(force);
    res.json(result);
  });

  app.post('/api/workflow/execute-step', execLimiter, async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request payload.' });
      return;
    }

    const providerId: ProviderId = isValidProviderId(body.providerId) ? body.providerId : 'gemini';
    const localOnly =
      body.localOnly === true || String(req.headers['x-orbital-local-only'] || '') === '1';
    const autoRedactOutbound = body.autoRedactOutbound !== false;

    const isLocalAllowedProvider =
      providerId === 'ollama' || (providerId === 'custom' && isCustomProviderLoopback());

    if (localOnly && !isLocalAllowedProvider) {
      res.status(403).json({
        error: `Strict local-only mode blocked outbound call to "${providerId}". Switch this node to Ollama (or a loopback wrapper) or disable local-only mode.`,
      });
      return;
    }

    const modelId = typeof body.modelId === 'string' ? body.modelId.trim().slice(0, 120) : 'gemini-helium';
    const rawUserInput = typeof body.userInput === 'string' ? body.userInput.slice(0, 48_000) : '';
    const baseSystemPrompt = typeof body.systemPrompt === 'string' ? body.systemPrompt.slice(0, 16_000) : '';
    const roleName = typeof body.nodeLabel === 'string' ? body.nodeLabel.slice(0, 80) : 'Agent';
    const thinkingRaw = body.thinkingLevel;
    const thinkingLevel =
      thinkingRaw === 'minimal' || thinkingRaw === 'low' || thinkingRaw === 'medium' || thinkingRaw === 'high'
        ? thinkingRaw
        : 'low';
    const attachedSkillIds = Array.isArray(body.attachedSkillIds)
      ? body.attachedSkillIds.filter((item): item is string => typeof item === 'string')
      : [];

    if (!rawUserInput.trim()) {
      res.status(400).json({ error: 'Input prompt cannot be empty.' });
      return;
    }

    const rawSkillContext = resolveSkillContext(attachedSkillIds);

    // Cross-node & skill secret leak guard before dispatching to external cloud providers
    let userInput = rawUserInput;
    let skillContext = rawSkillContext;
    let redactedCount = 0;

    if (!isLocalAllowedProvider) {
      const inputFindings = scanSecrets(userInput);
      const skillFindings = scanSecrets(skillContext);
      redactedCount = inputFindings.length + skillFindings.length;
      if (redactedCount > 0 && autoRedactOutbound) {
        userInput = redactSecrets(userInput);
        skillContext = redactSecrets(skillContext);
      }
    }

    const ponytailLevel = normalizePonytailLevel(body.ponytailLevel);
    const ponytailDirective = buildPonytailDirective(ponytailLevel);

    const systemInstruction = [
      `You are "${roleName}", a specialized node inside an orchestrated multi-agent workflow.`,
      baseSystemPrompt || 'Complete the assigned step clearly, accurately, and concisely.',
      ponytailDirective,
      skillContext
        ? `Apply the following attached read-only instructions/skills strictly as guidance context:\n${skillContext}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const abortController = new AbortController();
    req.on('close', () => {
      abortController.abort();
    });

    const writeEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      writeEvent('meta', {
        providerId,
        modelId,
        skillsAttached: attachedSkillIds.length,
        redactedCount,
      });
      const result = await streamProviderStep({
        providerId,
        modelId,
        systemInstruction,
        userInput,
        thinkingLevel,
        signal: abortController.signal,
        onThought: (text) => writeEvent('thought', { text }),
        onDelta: (text) => writeEvent('delta', { text }),
      });

      writeEvent('done', {
        output: result.text,
        thought: result.thought,
        modelUsed: result.modelUsed,
        providerId,
        redactedCount,
        usage: {
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          isEstimated: result.isEstimated,
        },
      });
    } catch (err) {
      if (!abortController.signal.aborted) {
        writeEvent('error', { error: sanitizeErrorMessage(err) });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/workflow/evaluate-branch', execLimiter, async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid branch evaluation payload.' });
      return;
    }

    const rawUpstream = typeof body.upstreamOutput === 'string' ? body.upstreamOutput.slice(0, 24_000) : '';
    const candidates = Array.isArray(body.candidates) ? body.candidates : [];
    const providerId: ProviderId = isValidProviderId(body.providerId) ? body.providerId : 'gemini';
    const localOnly =
      body.localOnly === true || String(req.headers['x-orbital-local-only'] || '') === '1';
    const autoRedactOutbound = body.autoRedactOutbound !== false;

    const isLocalBranchAllowed =
      providerId === 'ollama' || (providerId === 'custom' && isCustomProviderLoopback());

    if (localOnly && !isLocalBranchAllowed) {
      res.status(403).json({ error: 'Strict local-only mode blocked cloud branch evaluation.' });
      return;
    }

    const upstreamOutput =
      !isLocalBranchAllowed && autoRedactOutbound ? redactSecrets(rawUpstream) : rawUpstream;
    const modelId = typeof body.modelId === 'string' ? body.modelId : 'gemini-helium';

    const validCandidates = candidates
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .slice(0, 12)
      .map((c) => ({
        edgeId: String(c.edgeId || '').slice(0, 80),
        label: String(c.label || '').slice(0, 120),
        criteria: String(c.criteria || '').slice(0, 500),
      }))
      .filter((c) => c.edgeId);

    if (validCandidates.length === 0) {
      res.status(400).json({ error: 'At least one candidate branch edge is required.' });
      return;
    }

    const allowedEdgeIds = new Set(validCandidates.map((c) => c.edgeId));

    try {
      const decision = await runStructuredJson<{
        selectedEdgeId: string;
        rationale: string;
      }>({
        providerId,
        modelId,
        systemInstruction:
          'You are a strict workflow routing gate. Choose the single best outgoing edgeId matching the upstream output against each branch criteria. Always return one of the provided edgeIds.',
        userInput: JSON.stringify({
          upstreamOutput,
          branches: validCandidates,
        }),
        schema: {
          type: 'object',
          properties: {
            selectedEdgeId: { type: 'string' },
            rationale: { type: 'string' },
          },
          required: ['selectedEdgeId', 'rationale'],
        },
      });

      const chosen = allowedEdgeIds.has(decision.selectedEdgeId)
        ? decision.selectedEdgeId
        : validCandidates[0].edgeId;

      res.json({
        selectedEdgeId: chosen,
        rationale: typeof decision.rationale === 'string' ? decision.rationale.slice(0, 300) : 'Matched criteria.',
      });
    } catch (err) {
      res.status(502).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/workflow/generate-graph', execLimiter, async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const localOnly =
      body?.localOnly === true || String(req.headers['x-orbital-local-only'] || '') === '1';
    const providersList = listProviders();
    const geminiReady = providersList.some((p) => p.id === 'gemini' && p.configured);
    const customReady = providersList.some((p) => p.id === 'custom' && p.configured);
    const customIsLoopback = customReady && isCustomProviderLoopback();

    if (localOnly && !customIsLoopback) {
      res.status(403).json({
        error:
          'Strict local-only mode is enabled. Disable it in Models (or configure a loopback CUSTOM_LLM_BASE_URL) to auto-generate workflows.',
      });
      return;
    }

    const goal = typeof body?.goal === 'string' ? redactSecrets(body.goal.trim().slice(0, 2000)) : '';
    if (!goal) {
      res.status(400).json({ error: 'Please describe the workflow you want to create.' });
      return;
    }

    const discovered = discoverLocalSkills(false);
    const priorityOrder: Record<string, number> = {
      rule: 0,
      skill: 1,
      memory: 2,
      plugin_skill: 3,
      builtin: 4,
    };
    const catalogItems = [...discovered.items]
      .sort((a, b) => (priorityOrder[a.group || 'skill'] ?? 9) - (priorityOrder[b.group || 'skill'] ?? 9))
      .slice(0, 55);

    const catalogText =
      catalogItems.length > 0
        ? `\n\nAvailable local Antigravity agents/skills/rules (attach matching IDs in attachedSkillIds when useful; never invent IDs):\n${catalogItems
            .map(
              (item) =>
                `- id="${item.id}" | name="${item.name}" | type=${item.suggestedNodeType} | group=${item.group || 'skill'} | desc="${item.description.slice(0, 110)}"`,
            )
            .join('\n')}`
        : '';

    const genProviderId: ProviderId =
      localOnly && customIsLoopback
        ? 'custom'
        : geminiReady
          ? 'gemini'
          : customReady
            ? 'custom'
            : 'gemini';
    const genModelId =
      genProviderId === 'custom'
        ? process.env.CUSTOM_LLM_MODEL?.trim() || 'qwen-3.8'
        : 'gemini-helium';

    try {
      const generated = await runStructuredJson<{
        name: string;
        description: string;
        nodes: Array<{
          id: string;
          type: 'input' | 'agent' | 'router' | 'critic' | 'approval' | 'output';
          label: string;
          roleSummary: string;
          systemPrompt: string;
          attachedSkillIds?: string[];
        }>;
        edges: Array<{
          sourceId: string;
          targetId: string;
          label: string;
          conditionType: 'always' | 'ai_semantic' | 'contains' | 'fallback';
          conditionValue: string;
        }>;
      }>({
        providerId: genProviderId,
        modelId: genModelId,
        systemInstruction:
          'Design a crisp multi-agent workflow DAG with 5 to 7 nodes (including 1 input node, at least 1 router or approval gate when risky actions apply, and 1 output node). Keep labels under 4 words, node ids short alphanumeric strings, and include clear systemPrompts. When local Antigravity skills/rules are listed, reuse matching skill IDs in attachedSkillIds (array of exact id strings from the catalog) instead of ignoring them.',
        userInput: `Create an AI agent orchestration workflow for this goal:\n${goal}${catalogText}`,
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  type: { type: 'string' },
                  label: { type: 'string' },
                  roleSummary: { type: 'string' },
                  systemPrompt: { type: 'string' },
                  attachedSkillIds: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
                required: ['id', 'type', 'label', 'roleSummary', 'systemPrompt'],
              },
            },
            edges: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  sourceId: { type: 'string' },
                  targetId: { type: 'string' },
                  label: { type: 'string' },
                  conditionType: { type: 'string' },
                  conditionValue: { type: 'string' },
                },
                required: ['sourceId', 'targetId', 'label', 'conditionType', 'conditionValue'],
              },
            },
          },
          required: ['name', 'description', 'nodes', 'edges'],
        },
      });

      const sanitizedNodes = Array.isArray(generated.nodes)
        ? generated.nodes.map((node) => ({
            ...node,
            attachedSkillIds: getValidSkillIds(node.attachedSkillIds || []),
          }))
        : [];

      res.json({
        ...generated,
        nodes: sanitizedNodes,
      });
    } catch (err) {
      res.status(502).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/backups', apiLimiter, (_req, res) => {
    try {
      res.json({ backups: listBackups() });
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/backups', apiLimiter, (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || !body.payload) {
      res.status(400).json({ error: 'Backup payload is required.' });
      return;
    }
    const reason =
      body.reason === 'manual' || body.reason === 'pre_delete' || body.reason === 'pre_import'
        ? body.reason
        : 'auto';
    const workflowCount = typeof body.workflowCount === 'number' ? body.workflowCount : 0;
    const runCount = typeof body.runCount === 'number' ? body.runCount : 0;

    try {
      const meta = saveBackup({ reason, workflowCount, runCount, payload: body.payload });
      res.status(201).json({ backup: meta });
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/backups/:id', apiLimiter, (req, res) => {
    const backup = readBackup(String(req.params.id || ''));
    if (!backup) {
      res.status(404).json({ error: 'Backup snapshot not found or integrity check failed.' });
      return;
    }
    res.json({ backup });
  });

  app.delete('/api/backups/:id', apiLimiter, (req, res) => {
    const ok = deleteBackup(String(req.params.id || ''));
    if (!ok) {
      res.status(404).json({ error: 'Backup snapshot not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // Redmine ticket portal connector (server-side API key only)
  app.get('/api/redmine/status', apiLimiter, (_req, res) => {
    res.json(getRedmineStatus());
  });

  app.get('/api/redmine/test', execLimiter, async (_req, res) => {
    try {
      res.json(await testRedmineConnection());
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/redmine/issues', execLimiter, async (req, res) => {
    try {
      const scope = req.query.scope === 'all' ? 'all' : 'assigned';
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const limit = Number(req.query.limit) || 25;
      res.json(await listRedmineIssues({ scope, query, limit }));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/redmine/issues/:id', execLimiter, async (req, res) => {
    try {
      const issue = await fetchRedmineIssue(String(req.params.id || ''));
      res.json({ issue });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/redmine/issues/:id/comment', execLimiter, async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || body.approvedByHuman !== true) {
      res.status(403).json({
        error: 'Explicit human approval is required before posting to Redmine.',
      });
      return;
    }
    try {
      const result = await postRedmineComment({
        rawIssueId: String(req.params.id || ''),
        note: typeof body.note === 'string' ? body.note : '',
        redactOutbound: body.autoRedactOutbound !== false,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // Separate .env.modules registry & approved Ticket Resolution Markdown docs
  app.get('/api/modules', apiLimiter, (_req, res) => {
    res.json(getModulesStatus());
  });

  app.get('/api/tickets/docs', apiLimiter, (_req, res) => {
    try {
      res.json(listTicketDocs());
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/tickets/docs/:fileName', apiLimiter, (req, res) => {
    const doc = readTicketDoc(String(req.params.fileName || ''));
    if (!doc) {
      res.status(404).json({ error: 'Resolution document not found.' });
      return;
    }
    res.json(doc);
  });

  app.post('/api/tickets/save-doc', execLimiter, (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || body.approvedByHuman !== true) {
      res.status(403).json({
        error: 'Explicit human approval is required before saving a resolution document.',
      });
      return;
    }
    try {
      const result = saveApprovedTicketDoc({
        ticketId: typeof body.ticketId === 'string' ? body.ticketId : '',
        track: typeof body.track === 'string' ? body.track : 'Task',
        moduleName: typeof body.moduleName === 'string' ? body.moduleName : 'Unassigned',
        title: typeof body.title === 'string' ? body.title : 'Resolution Record',
        markdown: typeof body.markdown === 'string' ? body.markdown : '',
        redactOutbound: body.autoRedactOutbound !== false,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // Allowlisted local code repository read & human-approved atomic patch writer
  app.get('/api/repo/status', apiLimiter, (_req, res) => {
    res.json(getRepoStatus());
  });

  app.get('/api/repo/files', apiLimiter, (req, res) => {
    try {
      const prefix = typeof req.query.prefix === 'string' ? req.query.prefix : '';
      const moduleId = typeof req.query.moduleId === 'string' && req.query.moduleId.trim()
        ? req.query.moduleId.trim()
        : null;
      res.json({ files: listRepoFiles(prefix, moduleId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/repo/file', apiLimiter, (req, res) => {
    try {
      const rel = typeof req.query.path === 'string' ? req.query.path : '';
      const moduleId = typeof req.query.moduleId === 'string' && req.query.moduleId.trim()
        ? req.query.moduleId.trim()
        : null;
      res.json(readRepoFile(rel, moduleId));
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/repo/search', apiLimiter, (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    try {
      const query = typeof body?.query === 'string' ? body.query : '';
      const moduleId = typeof body?.moduleId === 'string' && body.moduleId.trim()
        ? body.moduleId.trim()
        : null;
      res.json({ hits: searchRepoFiles(query, moduleId) });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/workbench/plan', execLimiter, async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid planning payload.' });
      return;
    }
    try {
      const localOnly =
        body.localOnly === true || String(req.headers['x-orbital-local-only'] || '') === '1';
      const result = await generateRepoAwarePlan({
        brief: typeof body.brief === 'string' ? body.brief : '',
        ticketId: typeof body.ticketId === 'string' ? body.ticketId : undefined,
        track: typeof body.track === 'string' ? body.track : undefined,
        moduleId: typeof body.moduleId === 'string' && body.moduleId.trim() ? body.moduleId.trim() : null,
        moduleName: typeof body.moduleName === 'string' ? body.moduleName : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
        attachedPaths: Array.isArray(body.attachedPaths)
          ? body.attachedPaths.filter((p): p is string => typeof p === 'string')
          : [],
        ponytailLevel: normalizePonytailLevel(body.ponytailLevel),
        attachedSkillIds: Array.isArray(body.attachedSkillIds)
          ? body.attachedSkillIds.filter((s): s is string => typeof s === 'string')
          : [],
        providerId: body.providerId,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        localOnly,
        autoRedactOutbound: body.autoRedactOutbound !== false,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/workbench/draft-file-patch', execLimiter, async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid patch drafting payload.' });
      return;
    }
    try {
      const localOnly =
        body.localOnly === true || String(req.headers['x-orbital-local-only'] || '') === '1';
      const result = await draftFilePatch({
        relativePath: typeof body.relativePath === 'string' ? body.relativePath : '',
        moduleId: typeof body.moduleId === 'string' && body.moduleId.trim() ? body.moduleId.trim() : null,
        action: body.action === 'create' ? 'create' : 'modify',
        planText: typeof body.planText === 'string' ? body.planText : '',
        fileInstructions: typeof body.fileInstructions === 'string' ? body.fileInstructions : undefined,
        ponytailLevel: normalizePonytailLevel(body.ponytailLevel),
        attachedSkillIds: Array.isArray(body.attachedSkillIds)
          ? body.attachedSkillIds.filter((s): s is string => typeof s === 'string')
          : [],
        providerId: body.providerId,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        localOnly,
        autoRedactOutbound: body.autoRedactOutbound !== false,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/repo/apply-patch', execLimiter, (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || body.approvedByHuman !== true) {
      res.status(403).json({
        error: 'Explicit human approval is required before modifying local code files.',
      });
      return;
    }
    try {
      const moduleId = typeof body.moduleId === 'string' && body.moduleId.trim()
        ? body.moduleId.trim()
        : null;
      const result = applyApprovedRepoPatch({
        relativePath: typeof body.relativePath === 'string' ? body.relativePath : '',
        newContent: typeof body.newContent === 'string' ? body.newContent : '',
        moduleId,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, BIND_HOST, () => {
    console.log(`Orbital Relay server listening on http://${BIND_HOST}:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Orbital Relay server:', sanitizeErrorMessage(err));
  process.exit(1);
});
