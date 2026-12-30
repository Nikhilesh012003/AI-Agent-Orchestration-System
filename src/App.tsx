import { useCallback, useEffect, useRef, useState } from 'react';
import { BottomDock } from './components/BottomDock';
import { GuidedTour } from './components/GuidedTour';
import { InspectorDrawer } from './components/InspectorDrawer';
import {
  ConfirmModal,
  GenerateWorkflowModal,
  PassphraseModal,
  RunPromptModal,
} from './components/Modals';
import { TopBar } from './components/TopBar';
import {
  TicketExplorerModal,
  type LoadedTicketPayload,
} from './components/TicketExplorerModal';
import { WorkbenchModal } from './components/WorkbenchModal';
import {
  decryptWorkflowBundle,
  encryptWorkflowBundle,
  isEncryptedBundle,
} from './lib/cryptoBundle';
import { runWorkflowGraph } from './lib/execution';
import { autoArrangeNodes } from './lib/layout';
import {
  createInitialSnapshot,
  createServerBackup,
  deleteServerBackup,
  exportWorkflowJson,
  fetchServerBackups,
  loadLocalStore,
  parseImportedWorkflowJson,
  restoreServerBackup,
  saveLocalStore,
} from './lib/storage';
import { isValidThemeId, type ThemeId } from './lib/themes';
import { OrbitalScene } from './scene/OrbitalScene';
import type {
  AgentNode,
  AntigravityMeta,
  BackupMeta,
  CameraPreset,
  DrawerMode,
  LocalSkillItem,
  ModulesStatus,
  NodeType,
  PonytailLevel,
  ProviderDescriptor,
  RedmineStatus,
  RepoStatus,
  StoreSnapshot,
  TicketTrack,
  Workflow,
  WorkflowEdge,
  WorkflowRun,
} from './types/workflow';

const DEFAULT_PROMPTS_BY_TYPE: Record<NodeType, string> = {
  input: 'Forward the incoming workflow brief.',
  agent: 'Analyze the upstream input and deliver structured, actionable findings.',
  router: 'Evaluate upstream outputs and state clearly which downstream branch applies.',
  critic: 'Critique weak assumptions, spot security or reliability risks, and propose concrete improvements.',
  approval: 'Pause for human review and confirm or revise the draft before proceeding downstream.',
  output: 'Synthesize upstream work into a concise, polished final deliverable.',
};

export default function App() {
  const [store, setStore] = useState<StoreSnapshot>(() => loadLocalStore());
  const [undoStack, setUndoStack] = useState<StoreSnapshot[]>([]);

  const [drawer, setDrawer] = useState<DrawerMode>({ kind: 'none' });
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [connectMode, setConnectMode] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const [activeRun, setActiveRun] = useState<WorkflowRun | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const approvalResolverRef = useRef<
    ((decision: { approved: boolean; editedOutput?: string }) => void) | null
  >(null);

  const [providers, setProviders] = useState<ProviderDescriptor[]>([
    {
      id: 'gemini',
      label: 'Google Gemini',
      configured: true,
      local: false,
      supportsStreaming: true,
      envKeyName: 'GEMINI_API_KEY',
      models: [
        { id: 'gemini-helium', label: 'Gemini Helium' },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
      ],
    },
  ]);
  const [skills, setSkills] = useState<LocalSkillItem[]>([]);
  const [antigravityMeta, setAntigravityMeta] = useState<AntigravityMeta>({
    configured: false,
    configLabel: null,
    mcpServerNames: [],
    hasHooksJson: false,
    builtinSkillsFound: 0,
  });
  const [discoveryEnabled, setDiscoveryEnabled] = useState(false);
  const [rootsScanned, setRootsScanned] = useState<string[]>([]);
  const [backups, setBackups] = useState<BackupMeta[]>([]);
  const [redmineStatus, setRedmineStatus] = useState<RedmineStatus>({
    configured: false,
    hostLabel: null,
  });
  const [repoStatus, setRepoStatus] = useState<RepoStatus>({
    enabled: false,
    rootLabel: null,
  });
  const [modulesStatus, setModulesStatus] = useState<ModulesStatus>({
    fileFound: false,
    modules: [],
    docsDirLabel: 'ticket-docs (local)',
    docsUsingCustomDir: false,
  });
  const [ticketsModalOpen, setTicketsModalOpen] = useState(false);
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [docsRefreshToken, setDocsRefreshToken] = useState(0);
  const [activeTicketContext, setActiveTicketContext] = useState<{
    ticketId: string;
    title: string;
    track: TicketTrack;
    moduleId: string;
  } | null>(null);

  const [runModalOpen, setRunModalOpen] = useState(false);
  const [genModalOpen, setGenModalOpen] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    action: () => void;
  } | null>(null);

  const [passphraseState, setPassphraseState] = useState<{
    mode: 'export' | 'import';
    pendingText?: string;
    error: string | null;
    busy: boolean;
  } | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const [tourOpen, setTourOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('orbital-relay-tour-v1') !== 'done';
    } catch {
      return false;
    }
  });
  const [tourStep, setTourStep] = useState(0);
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      const saved = window.localStorage.getItem('orbital-relay-theme-v1');
      return isValidThemeId(saved) ? saved : 'orbital';
    } catch {
      return 'orbital';
    }
  });

  const canvasMountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OrbitalScene | null>(null);

  const activeWorkflow =
    store.workflows.find((w) => w.id === store.activeWorkflowId) || store.workflows[0];
  const localOnlyMode = Boolean(store.localOnlyMode);
  const autoRedactOutbound = store.autoRedactOutbound !== false;
  const ponytailLevel: PonytailLevel = store.ponytailLevel ?? 'ultra';
  const defaultSkillIds = store.defaultSkillIds ?? [];
  const pendingApprovalNodeId =
    activeRun?.status === 'awaiting_approval' ? activeRun.pendingApprovalNodeId || null : null;
  const pendingApprovalLabel = pendingApprovalNodeId
    ? activeWorkflow.nodes.find((n) => n.id === pendingApprovalNodeId)?.label || 'Gate'
    : null;

  const liveStageSummary = (() => {
    if (!activeRun) return null;
    const totalTok =
      (activeRun.totals?.inputTokens || 0) + (activeRun.totals?.outputTokens || 0);
    const runningNode = activeWorkflow.nodes.find(
      (n) => activeRun.nodeStates[n.id]?.status === 'running',
    );
    if (runningNode) {
      const doneCount = activeWorkflow.nodes.filter(
        (n) => activeRun.nodeStates[n.id]?.status === 'completed',
      ).length;
      return `Working: ${runningNode.label} (${doneCount + 1}/${activeWorkflow.nodes.length}) · ${totalTok.toLocaleString()} tok`;
    }
    const modeTag = activeRun.mode === 'dry_run' ? 'Dry Run' : 'Live';
    const label =
      activeRun.status === 'completed'
        ? `${modeTag} Complete`
        : activeRun.status === 'failed'
          ? 'Run Failed'
          : activeRun.status === 'stopped'
            ? 'Run Stopped'
            : activeRun.status;
    return `${label} · ${totalTok.toLocaleString()} tok`;
  })();

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Persist local store on changes
  useEffect(() => {
    saveLocalStore(store);
  }, [store]);

  // Load server providers, local skills, and backup list
  const loadProviders = useCallback(async () => {
    try {
      const res = await fetch('/api/providers');
      if (res.ok) {
        const data = (await res.json()) as { providers?: ProviderDescriptor[] };
        if (Array.isArray(data.providers)) setProviders(data.providers);
      }
    } catch {
      // Retain default list offline
    }
  }, []);

  const loadSkills = useCallback(async (refresh = false) => {
    try {
      const res = await fetch(`/api/local-skills${refresh ? '?refresh=1' : ''}`);
      if (res.ok) {
        const data = (await res.json()) as {
          items?: LocalSkillItem[];
          discoveryEnabled?: boolean;
          rootsScanned?: string[];
          antigravity?: AntigravityMeta;
        };
        setSkills(Array.isArray(data.items) ? data.items : []);
        setDiscoveryEnabled(Boolean(data.discoveryEnabled));
        setRootsScanned(Array.isArray(data.rootsScanned) ? data.rootsScanned : []);
        if (data.antigravity) setAntigravityMeta(data.antigravity);
      }
    } catch {
      // Ignore offline error
    }
  }, []);

  const loadBackups = useCallback(async () => {
    try {
      setBackups(await fetchServerBackups());
    } catch {
      // Ignore offline error
    }
  }, []);

  const loadIntegrationStatus = useCallback(async () => {
    try {
      const [rmRes, rpRes, modRes] = await Promise.all([
        fetch('/api/redmine/status'),
        fetch('/api/repo/status'),
        fetch('/api/modules'),
      ]);
      if (rmRes.ok) {
        setRedmineStatus((await rmRes.json()) as RedmineStatus);
      }
      if (rpRes.ok) {
        setRepoStatus((await rpRes.json()) as RepoStatus);
      }
      if (modRes.ok) {
        setModulesStatus((await modRes.json()) as ModulesStatus);
      }
    } catch {
      // Ignore offline error
    }
  }, []);

  useEffect(() => {
    loadProviders();
    loadSkills(false);
    loadBackups();
    loadIntegrationStatus();
  }, [loadProviders, loadSkills, loadBackups, loadIntegrationStatus]);

  const mutateWithUndo = useCallback(
    (updater: (prev: StoreSnapshot) => StoreSnapshot) => {
      setStore((prev) => {
        setUndoStack((stack) => [...stack.slice(-14), prev]);
        return updater(prev);
      });
    },
    [],
  );

  const updateActiveWorkflow = useCallback(
    (updater: (wf: Workflow) => Workflow, pushUndo = true) => {
      const fn = (prev: StoreSnapshot): StoreSnapshot => ({
        ...prev,
        workflows: prev.workflows.map((wf) =>
          wf.id === prev.activeWorkflowId
            ? { ...updater(wf), updatedAt: new Date().toISOString() }
            : wf,
        ),
      });
      if (pushUndo) {
        mutateWithUndo(fn);
      } else {
        setStore(fn);
      }
    },
    [mutateWithUndo],
  );

  // Refs for Three.js event callbacks so WebGL never re-mounts on React state changes
  const connectModeRef = useRef(connectMode);
  const connectSourceRef = useRef(connectSourceId);
  connectModeRef.current = connectMode;
  connectSourceRef.current = connectSourceId;

  const handleSelectNodeRef = useRef<(id: string | null) => void>(() => {});
  handleSelectNodeRef.current = (nodeId: string | null) => {
    if (!nodeId) {
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setDrawer((d) => (d.kind === 'node' || d.kind === 'edge' ? { kind: 'none' } : d));
      return;
    }

    if (connectModeRef.current) {
      const srcId = connectSourceRef.current;
      if (!srcId) {
        setConnectSourceId(nodeId);
        setSelectedNodeId(nodeId);
        return;
      }
      if (srcId === nodeId) {
        setConnectSourceId(null);
        return;
      }
      updateActiveWorkflow((wf) => {
        if (wf.edges.some((e) => e.sourceId === srcId && e.targetId === nodeId)) return wf;
        const srcNode = wf.nodes.find((n) => n.id === srcId);
        const newEdge: WorkflowEdge = {
          id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          sourceId: srcId,
          targetId: nodeId,
          label: srcNode?.type === 'router' ? 'Branch' : 'Route',
          conditionType: srcNode?.type === 'router' ? 'ai_semantic' : 'always',
          conditionValue: srcNode?.type === 'router' ? 'Describe when to take this route' : '',
          priority: wf.edges.filter((e) => e.sourceId === srcId).length + 1,
        };
        return { ...wf, edges: [...wf.edges, newEdge] };
      });
      setConnectSourceId(null);
      setConnectMode(false);
      showToast('Conduit connected');
      return;
    }

    setSelectedNodeId(nodeId);
    setSelectedEdgeId(null);
    setDrawer({ kind: 'node', nodeId });
  };

  const handleSelectEdgeRef = useRef<(id: string | null) => void>(() => {});
  handleSelectEdgeRef.current = (edgeId: string | null) => {
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
    if (edgeId) {
      setDrawer({ kind: 'edge', edgeId });
    }
  };

  const handleMoveNodeEndRef = useRef<(id: string, pos: { x: number; z: number }) => void>(() => {});
  handleMoveNodeEndRef.current = (nodeId, pos) => {
    updateActiveWorkflow(
      (wf) => ({
        ...wf,
        nodes: wf.nodes.map((n) => (n.id === nodeId ? { ...n, position: pos } : n)),
      }),
      true,
    );
  };

  // Mount Three.js scene once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    const engine = new OrbitalScene(mount, {
      onSelectNode: (id) => handleSelectNodeRef.current(id),
      onSelectEdge: (id) => handleSelectEdgeRef.current(id),
      onMoveNodeEnd: (id, pos) => handleMoveNodeEndRef.current(id, pos),
      onContextLost: (lost) => setContextLost(lost),
    });
    sceneRef.current = engine;

    return () => {
      engine.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Sync workflow, selection, and run state into Three.js scene
  useEffect(() => {
    sceneRef.current?.syncWorkflow(activeWorkflow);
  }, [activeWorkflow]);

  useEffect(() => {
    sceneRef.current?.syncSelection(selectedNodeId, selectedEdgeId);
  }, [selectedNodeId, selectedEdgeId]);

  useEffect(() => {
    sceneRef.current?.syncRun(activeRun);
  }, [activeRun]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('orbital-relay-theme-v1', theme);
    } catch {
      // Ignore storage errors
    }
    sceneRef.current?.setTheme(theme);
  }, [theme]);

  // Keyboard shortcuts (H to collapse dock, Escape to close)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        setConnectMode(false);
        setConnectSourceId(null);
        setDrawer({ kind: 'none' });
        return;
      }
      if (!inField && (e.key === 'h' || e.key === 'H')) {
        setDockCollapsed((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleAddNode = (type: NodeType) => {
    const count = activeWorkflow.nodes.length;
    const angle = count * 1.1;
    const newNode: AgentNode = {
      id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      type,
      label:
        type === 'input'
          ? 'New Intake'
          : type === 'router'
            ? 'Decision Gate'
            : type === 'critic'
              ? 'Critic Review'
              : type === 'approval'
                ? 'Approval Gate'
                : type === 'output'
                  ? 'Final Output'
                  : `Agent ${count}`,
      roleSummary: 'Custom workflow station',
      providerId: 'gemini',
      modelId: 'gemini-helium',
      thinkingLevel: 'low',
      systemPrompt: DEFAULT_PROMPTS_BY_TYPE[type],
      attachedSkillIds: [],
      position: {
        x: Number((Math.cos(angle) * 4.5).toFixed(2)),
        z: Number((Math.sin(angle) * 3.8).toFixed(2)),
      },
      maxRetries: 1,
    };
    updateActiveWorkflow((wf) => ({ ...wf, nodes: [...wf.nodes, newNode] }));
    setSelectedNodeId(newNode.id);
    setSelectedEdgeId(null);
    setDrawer({ kind: 'node', nodeId: newNode.id });
    showToast(`Added ${newNode.label}`);
  };

  const handleSpawnNodeFromSkill = (skill: LocalSkillItem) => {
    const count = activeWorkflow.nodes.length;
    const angle = count * 1.1;
    const nodeType: NodeType = skill.suggestedNodeType || 'agent';
    const customProv = providers.find((p) => p.id === 'custom' && p.configured);
    const geminiProv = providers.find((p) => p.id === 'gemini' && p.configured);
    const chosenProvider = customProv && !geminiProv
      ? customProv
      : localOnlyMode
        ? providers.find((p) => p.id === 'ollama') || customProv || providers[0]
        : customProv || geminiProv || providers[0];

    const niceLabel = skill.name
      .replace(/[-_]+/g, ' ')
      .replace(/\s*\/\s*/g, ' ')
      .slice(0, 32)
      .trim();

    const newNode: AgentNode = {
      id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      type: nodeType,
      label: niceLabel || skill.name.slice(0, 32),
      roleSummary: skill.description.slice(0, 90) || `Antigravity ${skill.group || 'skill'}`,
      providerId: chosenProvider?.id || 'gemini',
      modelId: chosenProvider?.models[0]?.id || 'gemini-helium',
      thinkingLevel: nodeType === 'critic' ? 'medium' : 'low',
      systemPrompt: `Follow your attached Antigravity skill "${skill.name}" strictly.\n\nFocus: ${skill.description}\n\nProvide structured, actionable output for the next station.`,
      attachedSkillIds: [skill.id],
      requireApproval: Boolean(skill.requiresApprovalHint),
      position: {
        x: Number((Math.cos(angle) * 4.5).toFixed(2)),
        z: Number((Math.sin(angle) * 3.8).toFixed(2)),
      },
      maxRetries: 1,
    };

    updateActiveWorkflow((wf) => ({ ...wf, nodes: [...wf.nodes, newNode] }));
    setSelectedNodeId(newNode.id);
    setSelectedEdgeId(null);
    setDrawer({ kind: 'node', nodeId: newNode.id });
    showToast(`Spawned ${newNode.label} from Antigravity`);
  };

  const handleUpdateNode = (nodeId: string, patch: Partial<AgentNode>) => {
    updateActiveWorkflow(
      (wf) => ({
        ...wf,
        nodes: wf.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
      }),
      false,
    );
  };

  const handleDuplicateNode = (nodeId: string) => {
    const source = activeWorkflow.nodes.find((n) => n.id === nodeId);
    if (!source) return;
    const copy: AgentNode = {
      ...source,
      id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label: `${source.label} Copy`,
      position: {
        x: Number(Math.min(11.5, source.position.x + 2.4).toFixed(2)),
        z: Number(Math.min(11.5, source.position.z + 2.2).toFixed(2)),
      },
    };
    updateActiveWorkflow((wf) => ({ ...wf, nodes: [...wf.nodes, copy] }));
    setSelectedNodeId(copy.id);
    setDrawer({ kind: 'node', nodeId: copy.id });
  };

  const handleDeleteNode = (nodeId: string) => {
    const target = activeWorkflow.nodes.find((n) => n.id === nodeId);
    if (!target) return;
    setConfirmState({
      title: `Delete "${target.label}"?`,
      message: 'This removes the node and any conduits connected to it. You can undo afterward or restore a snapshot.',
      confirmLabel: 'Delete Node',
      action: () => {
        updateActiveWorkflow((wf) => ({
          ...wf,
          nodes: wf.nodes.filter((n) => n.id !== nodeId),
          edges: wf.edges.filter((e) => e.sourceId !== nodeId && e.targetId !== nodeId),
        }));
        setSelectedNodeId(null);
        setDrawer({ kind: 'none' });
        setConfirmState(null);
        showToast('Node removed');
      },
    });
  };

  const handleUpdateEdge = (edgeId: string, patch: Partial<WorkflowEdge>) => {
    updateActiveWorkflow(
      (wf) => ({
        ...wf,
        edges: wf.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
      }),
      false,
    );
  };

  const handleDeleteEdge = (edgeId: string) => {
    updateActiveWorkflow((wf) => ({
      ...wf,
      edges: wf.edges.filter((e) => e.id !== edgeId),
    }));
    setSelectedEdgeId(null);
    setDrawer({ kind: 'none' });
    showToast('Conduit removed');
  };

  const handleAutoArrange = () => {
    updateActiveWorkflow((wf) => ({
      ...wf,
      nodes: autoArrangeNodes(wf.nodes, wf.edges),
    }));
    showToast('Workflow arranged');
  };

  const handleCameraPreset = (preset: CameraPreset) => {
    sceneRef.current?.setCameraPreset(preset);
  };

  const executeRun = async (
    prompt: string,
    mode: 'live' | 'dry_run' = 'live',
    seedRun?: WorkflowRun,
    resumeNodeId?: string,
    workflowOverride?: Workflow,
  ) => {
    if (isRunning) return;
    const wfToRun = workflowOverride || activeWorkflow;
    setRunModalOpen(false);
    setIsRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    setStore((prev) => ({
      ...prev,
      workflows: prev.workflows.map((wf) =>
        wf.id === wfToRun.id
          ? { ...wf, samplePrompt: prompt, updatedAt: new Date().toISOString() }
          : wf,
      ),
    }));

    try {
      const finalRun = await runWorkflowGraph(
        wfToRun,
        prompt,
        controller.signal,
        {
          mode,
          localOnly: localOnlyMode,
          autoRedactOutbound,
          ponytailLevel,
          defaultSkillIds,
          onUpdate: (snap) => setActiveRun(snap),
          onPacket: (edgeId) =>
            sceneRef.current?.spawnPacket(edgeId, mode === 'dry_run' ? 0x2563eb : 0x059669),
          onAwaitApproval: (nodeId) => {
            setSelectedNodeId(nodeId);
            setSelectedEdgeId(null);
            setDrawer({ kind: 'node', nodeId });
            showToast('Paused for approval');
            return new Promise<{ approved: boolean; editedOutput?: string }>((resolve) => {
              approvalResolverRef.current = resolve;
            });
          },
        },
        seedRun,
        resumeNodeId,
      );

      setStore((prev) => {
        const next: StoreSnapshot = {
          ...prev,
          runs: [finalRun, ...prev.runs.filter((r) => r.id !== finalRun.id)].slice(0, 30),
        };
        if (mode === 'live') {
          void createServerBackup(next, 'auto').then(() => loadBackups());
        }
        return next;
      });
    } finally {
      approvalResolverRef.current = null;
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleLoadTicket = (payload: LoadedTicketPayload) => {
    setTicketsModalOpen(false);
    setActiveTicketContext({
      ticketId: payload.ticketId,
      title: payload.title,
      track: payload.track,
      moduleId: payload.moduleId,
    });

    const targetWf =
      store.workflows.find((w) => w.id === 'wf_redmine_planner') || activeWorkflow;

    setStore((prev) => ({
      ...prev,
      activeWorkflowId: targetWf.id,
      workflows: prev.workflows.map((wf) =>
        wf.id === targetWf.id
          ? { ...wf, samplePrompt: payload.brief, updatedAt: new Date().toISOString() }
          : wf,
      ),
    }));

    showToast(`Loaded #${payload.ticketId} (${payload.track} · ${payload.moduleName})`);
    if (payload.autoRun) {
      void executeRun(payload.brief, 'live', undefined, undefined, {
        ...targetWf,
        samplePrompt: payload.brief,
      });
    } else {
      setRunModalOpen(true);
    }
  };

  const handleStopRun = () => {
    if (approvalResolverRef.current) {
      approvalResolverRef.current({ approved: false });
      approvalResolverRef.current = null;
    }
    abortRef.current?.abort();
  };

  const handleApproveGate = (approved: boolean, editedOutput?: string) => {
    const resolver = approvalResolverRef.current;
    if (!resolver) return;
    approvalResolverRef.current = null;
    resolver({ approved, editedOutput });
    showToast(approved ? 'Approved and resuming' : 'Gate rejected');
  };

  const handleGenerateWorkflow = async (goal: string) => {
    setGenBusy(true);
    setGenError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (localOnlyMode) {
        headers['x-orbital-local-only'] = '1';
      }
      const res = await fetch('/api/workflow/generate-graph', {
        method: 'POST',
        headers,
        body: JSON.stringify({ goal, localOnly: localOnlyMode }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || 'Could not generate workflow.');
      }
      const data = (await res.json()) as {
        name: string;
        description: string;
        nodes: Array<{
          id: string;
          type: NodeType;
          label: string;
          roleSummary: string;
          systemPrompt: string;
          attachedSkillIds?: string[];
        }>;
        edges: Array<{
          sourceId: string;
          targetId: string;
          label: string;
          conditionType: WorkflowEdge['conditionType'];
          conditionValue: string;
        }>;
      };

      const validTypes: NodeType[] = ['input', 'agent', 'router', 'critic', 'approval', 'output'];
      const customReady = providers.find((p) => p.id === 'custom' && p.configured);
      const defaultProv =
        localOnlyMode
          ? providers.find((p) => p.id === 'ollama') || customReady || providers[0]
          : customReady || providers.find((p) => p.id === 'gemini') || providers[0];
      const idMap = new Map<string, string>();
      const rawNodes: AgentNode[] = data.nodes.slice(0, 9).map((n, idx) => {
        const newId = `g_${Date.now().toString(36)}_${idx}`;
        idMap.set(n.id, newId);
        const type: NodeType = validTypes.includes(n.type) ? n.type : 'agent';
        return {
          id: newId,
          type,
          label: n.label || `Station ${idx + 1}`,
          roleSummary: n.roleSummary || 'Generated agent station',
          providerId: defaultProv?.id || 'gemini',
          modelId: defaultProv?.models[0]?.id || 'gemini-helium',
          thinkingLevel: type === 'critic' ? 'medium' : 'low',
          systemPrompt: n.systemPrompt || DEFAULT_PROMPTS_BY_TYPE[type],
          attachedSkillIds: Array.isArray(n.attachedSkillIds) ? n.attachedSkillIds : [],
          position: { x: 0, z: 0 },
          maxRetries: 1,
        };
      });

      const validEdges: WorkflowEdge[] = data.edges
        .filter((e) => idMap.has(e.sourceId) && idMap.has(e.targetId))
        .map((e, idx) => ({
          id: `ge_${Date.now().toString(36)}_${idx}`,
          sourceId: idMap.get(e.sourceId)!,
          targetId: idMap.get(e.targetId)!,
          label: e.label || 'Route',
          conditionType:
            e.conditionType === 'ai_semantic' ||
            e.conditionType === 'contains' ||
            e.conditionType === 'fallback'
              ? e.conditionType
              : 'always',
          conditionValue: e.conditionValue || '',
          priority: idx + 1,
        }));

      const newWf: Workflow = {
        id: `wf_${Date.now().toString(36)}`,
        name: data.name || 'Generated Workflow',
        description: data.description || goal,
        samplePrompt: goal,
        updatedAt: new Date().toISOString(),
        nodes: autoArrangeNodes(rawNodes, validEdges),
        edges: validEdges,
      };

      mutateWithUndo((prev) => ({
        ...prev,
        workflows: [newWf, ...prev.workflows],
        activeWorkflowId: newWf.id,
      }));
      setActiveRun(null);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setDrawer({ kind: 'none' });
      setGenModalOpen(false);
      showToast(`Created "${newWf.name}"`);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setGenBusy(false);
    }
  };

  const handleExportWorkflow = () => {
    const content = exportWorkflowJson(activeWorkflow);
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${activeWorkflow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Exported sanitized workflow JSON');
  };

  const handleExportEncrypted = () => {
    setPassphraseState({ mode: 'export', error: null, busy: false });
  };

  const handleImportFile = async (file: File) => {
    const text = await file.text();
    if (isEncryptedBundle(text)) {
      setPassphraseState({ mode: 'import', pendingText: text, error: null, busy: false });
      return;
    }
    const parsed = parseImportedWorkflowJson(text);
    if (!parsed) {
      showToast('Invalid or oversized workflow JSON file');
      return;
    }
    await createServerBackup(store, 'pre_import');
    mutateWithUndo((prev) => ({
      ...prev,
      workflows: [parsed, ...prev.workflows],
      activeWorkflowId: parsed.id,
    }));
    loadBackups();
    showToast(`Imported "${parsed.name}"`);
  };

  const handlePassphraseSubmit = async (passphrase: string) => {
    if (!passphraseState) return;
    setPassphraseState((prev) => (prev ? { ...prev, busy: true, error: null } : null));
    try {
      if (passphraseState.mode === 'export') {
        const plain = exportWorkflowJson(activeWorkflow);
        const encrypted = await encryptWorkflowBundle(plain, passphrase);
        const blob = new Blob([encrypted], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${activeWorkflow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.encrypted.json`;
        link.click();
        URL.revokeObjectURL(url);
        setPassphraseState(null);
        showToast('Exported encrypted workflow bundle');
      } else {
        const decrypted = await decryptWorkflowBundle(passphraseState.pendingText || '', passphrase);
        const parsed = parseImportedWorkflowJson(decrypted);
        if (!parsed) {
          throw new Error('Decrypted file did not contain a valid workflow.');
        }
        await createServerBackup(store, 'pre_import');
        mutateWithUndo((prev) => ({
          ...prev,
          workflows: [parsed, ...prev.workflows],
          activeWorkflowId: parsed.id,
        }));
        loadBackups();
        setPassphraseState(null);
        showToast(`Unlocked and imported "${parsed.name}"`);
      }
    } catch (err) {
      setPassphraseState((prev) =>
        prev
          ? {
              ...prev,
              busy: false,
              error: err instanceof Error ? err.message : 'Operation failed.',
            }
          : null,
      );
    }
  };

  const handleToggleLocalOnly = (value: boolean) => {
    setStore((prev) => ({ ...prev, localOnlyMode: value }));
    showToast(value ? 'Strict local-only mode enabled' : 'Cloud providers allowed');
  };

  const handleToggleAutoRedact = (value: boolean) => {
    setStore((prev) => ({ ...prev, autoRedactOutbound: value }));
    showToast(value ? 'Outbound leak guard enabled' : 'Outbound leak guard paused');
  };

  const handleChangePonytailLevel = (level: PonytailLevel) => {
    setStore((prev) => ({ ...prev, ponytailLevel: level }));
    showToast(`Ponytail discipline set to ${level.toUpperCase()}`);
  };

  const handleToggleDefaultSkill = (skillId: string) => {
    setStore((prev) => {
      const current = prev.defaultSkillIds ?? [];
      const next = current.includes(skillId)
        ? current.filter((id) => id !== skillId)
        : [...current, skillId];
      return { ...prev, defaultSkillIds: next };
    });
  };

  const handleHandoffPlan = (targetWorkflowId: string, planMarkdown: string) => {
    const targetWf = store.workflows.find((w) => w.id === targetWorkflowId) || activeWorkflow;
    const ticketHeader = activeTicketContext
      ? `Ticket: #${activeTicketContext.ticketId} (${activeTicketContext.track}) — ${activeTicketContext.title}\n\n`
      : '';
    const handoffBrief = [
      `[Approved Plan Handoff from "${activeWorkflow.name}"]`,
      `Session Discipline: Ponytail ${ponytailLevel.toUpperCase()}`,
      '',
      `${ticketHeader}${planMarkdown}`,
      '',
      'Implement or review strictly against the approved plan above. Keep changes minimal.',
    ].join('\n');

    setStore((prev) => ({
      ...prev,
      activeWorkflowId: targetWf.id,
      workflows: prev.workflows.map((wf) =>
        wf.id === targetWf.id
          ? { ...wf, samplePrompt: handoffBrief, updatedAt: new Date().toISOString() }
          : wf,
      ),
    }));
    setWorkbenchOpen(false);
    setActiveRun(null);
    setRunModalOpen(true);
    showToast(`Plan handed off to "${targetWf.name}"`);
  };

  const handleCreateBackup = async () => {
    const meta = await createServerBackup(store, 'manual');
    if (meta) {
      await loadBackups();
      showToast('Atomic snapshot saved');
    } else {
      showToast('Could not save server snapshot');
    }
  };

  const handleRestoreBackup = async (id: string) => {
    const restored = await restoreServerBackup(id);
    if (!restored) {
      showToast('Snapshot failed integrity verification');
      return;
    }
    mutateWithUndo(() => restored);
    setActiveRun(null);
    setDrawer({ kind: 'none' });
    showToast('Snapshot restored');
  };

  const handleDeleteBackup = async (id: string) => {
    if (await deleteServerBackup(id)) {
      loadBackups();
      showToast('Snapshot deleted');
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setStore(previous);
    showToast('Undid last change');
  };

  const connectSourceLabel = connectSourceId
    ? activeWorkflow.nodes.find((n) => n.id === connectSourceId)?.label || null
    : null;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[var(--ui-bg)]">
      {/* Isolated WebGL canvas container (never tears down on HUD updates) */}
      <div ref={canvasMountRef} className="fixed inset-0 h-full w-full" />

      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ui-bg)] p-6 text-center">
          <div className="ui-card max-w-sm rounded-xl border p-6 shadow-lg space-y-2">
            <h2 className="font-display text-base font-semibold text-[var(--ui-text-primary)]">
              3D Viewport Paused
            </h2>
            <p className="text-xs text-[var(--ui-text-muted)]">
              Graphics context was interrupted by the browser. Reloading restores the orbital workspace with your saved workflows intact.
            </p>
          </div>
        </div>
      )}

      <TopBar
        workflowName={activeWorkflow.name}
        isRunning={isRunning}
        connectMode={connectMode}
        connectSourceLabel={connectSourceLabel}
        pendingApprovalLabel={pendingApprovalLabel}
        localOnlyMode={localOnlyMode}
        liveStageSummary={liveStageSummary}
        theme={theme}
        onSelectTheme={setTheme}
        onRunClick={() => setRunModalOpen(true)}
        onStopClick={handleStopRun}
        onCancelConnect={() => {
          setConnectMode(false);
          setConnectSourceId(null);
        }}
        onReviewApproval={() => {
          if (!pendingApprovalNodeId) return;
          setSelectedNodeId(pendingApprovalNodeId);
          setSelectedEdgeId(null);
          setDrawer({ kind: 'node', nodeId: pendingApprovalNodeId });
          sceneRef.current?.setCameraPreset('focus');
        }}
        onOpenGuide={() => {
          setDockCollapsed(false);
          setTourStep(0);
          setTourOpen(true);
        }}
        onOpenRunDetails={() => setDrawer({ kind: 'history' })}
      />

      {toast && (
        <div
          className="pointer-events-none fixed top-16 left-1/2 z-30 -translate-x-1/2 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-lg"
          style={{
            backgroundColor: 'var(--ui-toast-bg)',
            color: 'var(--ui-toast-text)',
            borderColor: 'var(--ui-toast-border)',
          }}
        >
          {toast}
        </div>
      )}

      <InspectorDrawer
        mode={drawer}
        workflow={activeWorkflow}
        activeRun={activeRun}
        runs={store.runs}
        providers={providers}
        skills={skills}
        antigravity={antigravityMeta}
        discoveryEnabled={discoveryEnabled}
        rootsScanned={rootsScanned}
        backups={backups}
        selectedNodeId={selectedNodeId}
        selectedEdgeId={selectedEdgeId}
        isRunning={isRunning}
        localOnlyMode={localOnlyMode}
        autoRedactOutbound={autoRedactOutbound}
        redmineStatus={redmineStatus}
        repoStatus={repoStatus}
        modulesStatus={modulesStatus}
        activeTicketContext={activeTicketContext}
        onDocSaved={() => setDocsRefreshToken((n) => n + 1)}
        onClose={() => setDrawer({ kind: 'none' })}
        onSelectNode={(nodeId) => {
          setSelectedNodeId(nodeId);
          setSelectedEdgeId(null);
          sceneRef.current?.setCameraPreset('focus');
          if (drawer.kind !== 'map') {
            setDrawer({ kind: 'node', nodeId });
          }
        }}
        onSelectEdge={(edgeId) => {
          setSelectedEdgeId(edgeId);
          setSelectedNodeId(null);
          if (drawer.kind !== 'map') {
            setDrawer({ kind: 'edge', edgeId });
          }
        }}
        onUpdateNode={handleUpdateNode}
        onDeleteNode={handleDeleteNode}
        onDuplicateNode={handleDuplicateNode}
        onRetryFromNode={(nodeId) => {
          if (activeRun) void executeRun(activeRun.prompt, activeRun.mode, activeRun, nodeId);
        }}
        onApproveGate={handleApproveGate}
        onUpdateEdge={handleUpdateEdge}
        onDeleteEdge={handleDeleteEdge}
        onToggleLocalOnly={handleToggleLocalOnly}
        onToggleAutoRedact={handleToggleAutoRedact}
        ponytailLevel={ponytailLevel}
        defaultSkillIds={defaultSkillIds}
        onChangePonytailLevel={handleChangePonytailLevel}
        onToggleDefaultSkill={handleToggleDefaultSkill}
        onOpenWorkbench={() => setWorkbenchOpen(true)}
        onRefreshSkills={() => loadSkills(true)}
        onSpawnNodeFromSkill={handleSpawnNodeFromSkill}
        onSelectRun={(run) => setActiveRun(run)}
        onCreateBackup={handleCreateBackup}
        onRestoreBackup={handleRestoreBackup}
        onDeleteBackup={handleDeleteBackup}
        onExportWorkflow={handleExportWorkflow}
        onExportEncrypted={handleExportEncrypted}
        onImportFile={handleImportFile}
        onResetTemplates={() =>
          setConfirmState({
            title: 'Reset to starter workflows?',
            message: 'A server snapshot is saved automatically before restoring the three starter templates.',
            confirmLabel: 'Reset Starters',
            action: () => {
              void createServerBackup(store, 'pre_delete').then(() => loadBackups());
              mutateWithUndo(() => createInitialSnapshot());
              setActiveRun(null);
              setDrawer({ kind: 'none' });
              setConfirmState(null);
              showToast('Starter workflows restored');
            },
          })
        }
      />

      <BottomDock
        workflows={store.workflows}
        activeWorkflowId={activeWorkflow.id}
        collapsed={dockCollapsed}
        connectMode={connectMode}
        hasSelection={Boolean(selectedNodeId)}
        canUndo={undoStack.length > 0}
        isRunning={isRunning}
        onToggleCollapse={() => setDockCollapsed((v) => !v)}
        onSelectWorkflow={(id) => {
          setStore((prev) => ({ ...prev, activeWorkflowId: id }));
          setActiveRun(null);
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
          setDrawer({ kind: 'none' });
        }}
        onAddNode={handleAddNode}
        onToggleConnect={() => {
          setConnectMode((v) => !v);
          setConnectSourceId(null);
        }}
        onAutoArrange={handleAutoArrange}
        onCameraPreset={handleCameraPreset}
        onOpenMap={() => setDrawer((d) => (d.kind === 'map' ? { kind: 'none' } : { kind: 'map' }))}
        onOpenGenerate={() => {
          setGenError(null);
          setGenModalOpen(true);
        }}
        onOpenProviders={() => setDrawer((d) => (d.kind === 'providers' ? { kind: 'none' } : { kind: 'providers' }))}
        onOpenSkills={() => setDrawer((d) => (d.kind === 'skills' ? { kind: 'none' } : { kind: 'skills' }))}
        onOpenTickets={() => setTicketsModalOpen(true)}
        onOpenWorkbench={() => setWorkbenchOpen(true)}
        onOpenHistory={() => setDrawer((d) => (d.kind === 'history' ? { kind: 'none' } : { kind: 'history' }))}
        onOpenBackups={() => setDrawer((d) => (d.kind === 'backups' ? { kind: 'none' } : { kind: 'backups' }))}
        onUndo={handleUndo}
      />

      <RunPromptModal
        open={runModalOpen}
        workflowName={activeWorkflow.name}
        defaultPrompt={activeWorkflow.samplePrompt}
        localOnlyMode={localOnlyMode}
        redmineConfigured={redmineStatus.configured}
        onClose={() => setRunModalOpen(false)}
        onStart={(prompt, mode) => void executeRun(prompt, mode)}
      />

      <TicketExplorerModal
        open={ticketsModalOpen}
        redmineConfigured={redmineStatus.configured}
        modulesStatus={modulesStatus}
        docsRefreshToken={docsRefreshToken}
        onClose={() => setTicketsModalOpen(false)}
        onLoadTicket={handleLoadTicket}
      />

      <WorkbenchModal
        open={workbenchOpen}
        activeTicketContext={activeTicketContext}
        activeWorkflow={activeWorkflow}
        workflows={store.workflows}
        activeRun={activeRun}
        providers={providers}
        skills={skills}
        modulesStatus={modulesStatus}
        repoStatus={repoStatus}
        ponytailLevel={ponytailLevel}
        defaultSkillIds={defaultSkillIds}
        localOnlyMode={localOnlyMode}
        autoRedactOutbound={autoRedactOutbound}
        onClose={() => setWorkbenchOpen(false)}
        onChangePonytailLevel={handleChangePonytailLevel}
        onToggleDefaultSkill={handleToggleDefaultSkill}
        onHandoffPlan={handleHandoffPlan}
        onDocSaved={() => setDocsRefreshToken((n) => n + 1)}
      />

      <GuidedTour
        open={tourOpen}
        stepIndex={tourStep}
        onStepChange={setTourStep}
        onClose={() => {
          setTourOpen(false);
          try {
            window.localStorage.setItem('orbital-relay-tour-v1', 'done');
          } catch {
            // Ignore storage errors in restricted contexts
          }
        }}
        onEnsureDockVisible={() => setDockCollapsed(false)}
        onAction={(kind) => {
          if (kind === 'open-map') {
            setDrawer({ kind: 'map' });
          } else if (kind === 'open-models') {
            setDrawer({ kind: 'providers' });
          } else if (kind === 'open-run') {
            setTourOpen(false);
            try {
              window.localStorage.setItem('orbital-relay-tour-v1', 'done');
            } catch {
              // Ignore storage errors
            }
            setRunModalOpen(true);
          }
        }}
      />

      <GenerateWorkflowModal
        open={genModalOpen}
        busy={genBusy}
        error={genError}
        onClose={() => setGenModalOpen(false)}
        onGenerate={(goal) => void handleGenerateWorkflow(goal)}
      />

      {passphraseState && (
        <PassphraseModal
          open
          mode={passphraseState.mode}
          error={passphraseState.error}
          busy={passphraseState.busy}
          onClose={() => setPassphraseState(null)}
          onSubmit={(passphrase) => void handlePassphraseSubmit(passphrase)}
        />
      )}

      {confirmState && (
        <ConfirmModal
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={confirmState.action}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </main>
  );
}
