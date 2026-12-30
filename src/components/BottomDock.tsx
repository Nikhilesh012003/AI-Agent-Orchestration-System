import { useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileCode2,
  GitBranch,
  History,
  LayoutGrid,
  Map as MapIcon,
  Plus,
  ShieldCheck,
  Sparkles,
  Ticket,
  Undo2,
  Wrench,
} from 'lucide-react';
import type { CameraPreset, NodeType, Workflow } from '../types/workflow';

interface BottomDockProps {
  workflows: Workflow[];
  activeWorkflowId: string;
  collapsed: boolean;
  connectMode: boolean;
  hasSelection: boolean;
  canUndo: boolean;
  isRunning: boolean;
  onToggleCollapse: () => void;
  onSelectWorkflow: (id: string) => void;
  onAddNode: (type: NodeType) => void;
  onToggleConnect: () => void;
  onAutoArrange: () => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onOpenMap: () => void;
  onOpenGenerate: () => void;
  onOpenProviders: () => void;
  onOpenSkills: () => void;
  onOpenTickets: () => void;
  onOpenWorkbench: () => void;
  onOpenHistory: () => void;
  onOpenBackups: () => void;
  onUndo: () => void;
}

const NODE_TYPE_ITEMS: Array<{ type: NodeType; label: string }> = [
  { type: 'input', label: 'Input Station' },
  { type: 'agent', label: 'Agent Node' },
  { type: 'router', label: 'Router Gate' },
  { type: 'critic', label: 'Critic Node' },
  { type: 'approval', label: 'Approval Gate' },
  { type: 'output', label: 'Output Node' },
];

export function BottomDock({
  workflows,
  activeWorkflowId,
  collapsed,
  connectMode,
  hasSelection,
  canUndo,
  isRunning,
  onToggleCollapse,
  onSelectWorkflow,
  onAddNode,
  onToggleConnect,
  onAutoArrange,
  onCameraPreset,
  onOpenMap,
  onOpenGenerate,
  onOpenProviders,
  onOpenSkills,
  onOpenTickets,
  onOpenWorkbench,
  onOpenHistory,
  onOpenBackups,
  onUndo,
}: BottomDockProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [camOpen, setCamOpen] = useState(false);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center px-3 transition-transform duration-200 ease-out"
      style={{
        transform: collapsed ? 'translateY(calc(100% - 34px))' : 'translateY(0)',
      }}
    >
      <button
        type="button"
        onClick={() => {
          setAddOpen(false);
          setCamOpen(false);
          onToggleCollapse();
        }}
        className="pointer-events-auto ui-bar-chip mb-1.5 flex items-center gap-1.5 rounded-t-md border px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        aria-label={collapsed ? 'Show Controls' : 'Hide Controls'}
      >
        {collapsed ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" />
            <span>Show Controls</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3.5 w-3.5" />
            <span>Hide Controls</span>
          </>
        )}
      </button>

      <div className="pointer-events-auto ui-bar relative flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border p-1.5">
        {/* Workflow switcher */}
        <select
          aria-label="Select workflow"
          data-tour="workflow-switcher"
          value={activeWorkflowId}
          onChange={(e) => onSelectWorkflow(e.target.value)}
          disabled={isRunning}
          className="ui-input h-8.5 w-[140px] sm:w-[175px] rounded-lg border px-2 text-xs font-medium outline-none disabled:opacity-60 cursor-pointer"
        >
          {workflows.map((wf) => (
            <option key={wf.id} value={wf.id}>
              {wf.name}
            </option>
          ))}
        </select>

        <div className="mx-0.5 hidden h-5 w-px bg-[var(--ui-divider)] md:block" aria-hidden="true" />

        {/* Add node */}
        <div className="relative">
          <button
            type="button"
            data-tour="add-node-btn"
            onClick={() => {
              setAddOpen((v) => !v);
              setCamOpen(false);
            }}
            disabled={isRunning}
            className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Add node"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Add Node</span>
          </button>
          {addOpen && (
            <div className="ui-menu absolute bottom-11 left-1/2 z-30 min-w-[168px] -translate-x-1/2 rounded-lg border p-1">
              {NODE_TYPE_ITEMS.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  onClick={() => {
                    onAddNode(item.type);
                    setAddOpen(false);
                  }}
                  className="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium text-[var(--ui-text-secondary)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] whitespace-nowrap cursor-pointer transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Connect mode */}
        <button
          type="button"
          data-tour="connect-btn"
          onClick={onToggleConnect}
          disabled={isRunning}
          className={`flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
            connectMode
              ? 'bg-amber-600 text-white'
              : 'ui-btn-ghost'
          }`}
          title="Connect nodes"
        >
          <GitBranch className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Connect</span>
        </button>

        {/* Auto Arrange */}
        <button
          type="button"
          onClick={onAutoArrange}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Auto arrange workflow layout"
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Arrange</span>
        </button>

        {/* Generate workflow */}
        <button
          type="button"
          data-tour="generate-btn"
          onClick={onOpenGenerate}
          disabled={isRunning}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Generate workflow graph from goal"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Generate</span>
        </button>

        <div className="mx-0.5 hidden h-5 w-px bg-[var(--ui-divider)] lg:block" aria-hidden="true" />

        {/* Camera menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setCamOpen((v) => !v);
              setAddOpen(false);
            }}
            className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Camera presets"
          >
            <Camera className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">View</span>
          </button>
          {camOpen && (
            <div className="ui-menu absolute bottom-11 left-1/2 z-30 min-w-[140px] -translate-x-1/2 rounded-lg border p-1">
              {(['overview', 'top', 'front', 'focus'] as CameraPreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={preset === 'focus' && !hasSelection}
                  onClick={() => {
                    onCameraPreset(preset);
                    setCamOpen(false);
                  }}
                  className="flex w-full items-center rounded-md px-3 py-2 text-left text-xs font-medium capitalize text-[var(--ui-text-secondary)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] disabled:opacity-40 whitespace-nowrap cursor-pointer transition-colors"
                >
                  {preset === 'focus' ? 'Focus Selected' : preset}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Toggleable 2D graph overview */}
        <button
          type="button"
          data-tour="map-btn"
          onClick={onOpenMap}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Toggle 2D workflow map beside the 3D studio"
        >
          <MapIcon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Map</span>
        </button>

        {/* Providers & Skills */}
        <button
          type="button"
          data-tour="models-btn"
          onClick={onOpenProviders}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Server-configured LLM providers"
        >
          <Cpu className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Models</span>
        </button>

        <button
          type="button"
          onClick={onOpenSkills}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Local AGENTS.md and read-only skills"
        >
          <FileCode2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Skills</span>
        </button>

        <button
          type="button"
          onClick={onOpenTickets}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Browse assigned Redmine tickets, choose module/track, and view saved MD docs"
        >
          <Ticket className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Tickets</span>
        </button>

        <button
          type="button"
          onClick={onOpenWorkbench}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Open Engineering Workbench: repo search, ponytail rules, plan review, diffs & patches"
        >
          <Wrench className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Workbench</span>
        </button>

        <button
          type="button"
          onClick={onOpenHistory}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Run history and traces"
        >
          <History className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Runs</span>
        </button>

        <button
          type="button"
          onClick={onOpenBackups}
          className="ui-btn-ghost flex h-8.5 items-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Backups and import/export"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Backups</span>
        </button>

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo || isRunning}
          className="ui-btn-ghost flex h-8.5 w-8.5 items-center justify-center rounded-lg disabled:opacity-35 shrink-0 cursor-pointer transition-colors"
          aria-label="Undo last edit"
          title="Undo last edit"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
