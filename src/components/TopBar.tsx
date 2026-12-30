import { useState } from 'react';
import { Check, HelpCircle, Palette, Play, Square } from 'lucide-react';
import { STUDIO_THEMES, type ThemeId } from '../lib/themes';

interface TopBarProps {
  workflowName: string;
  isRunning: boolean;
  connectMode: boolean;
  connectSourceLabel: string | null;
  pendingApprovalLabel: string | null;
  localOnlyMode: boolean;
  liveStageSummary: string | null;
  theme: ThemeId;
  onSelectTheme: (theme: ThemeId) => void;
  onRunClick: () => void;
  onStopClick: () => void;
  onCancelConnect: () => void;
  onReviewApproval: () => void;
  onOpenGuide: () => void;
  onOpenRunDetails: () => void;
}

export function TopBar({
  workflowName,
  isRunning,
  connectMode,
  connectSourceLabel,
  pendingApprovalLabel,
  localOnlyMode,
  liveStageSummary,
  theme,
  onSelectTheme,
  onRunClick,
  onStopClick,
  onCancelConnect,
  onReviewApproval,
  onOpenGuide,
  onOpenRunDetails,
}: TopBarProps) {
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);

  return (
    <header className="pointer-events-none fixed top-0 left-0 right-0 z-20 flex items-center justify-between px-6 py-4">
      <div className="pointer-events-auto flex items-center gap-4">
        <span className="font-display text-lg font-bold tracking-tight text-[var(--ui-text-primary)] whitespace-nowrap shrink-0">
          Orbital Relay
        </span>
        <span className="text-[var(--ui-text-faint)]" aria-hidden="true">
          /
        </span>
        <span className="text-sm font-medium text-[var(--ui-text-muted)] whitespace-nowrap truncate max-w-[260px]">
          {workflowName}
        </span>
        {localOnlyMode && (
          <span className="text-xs font-semibold text-[var(--ui-success-text)] whitespace-nowrap shrink-0">
            · Local Only
          </span>
        )}
      </div>

      {connectMode ? (
        <div className="ui-alert-warn pointer-events-auto flex items-center gap-3 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-sm">
          <span>
            {connectSourceLabel
              ? `Select target node to connect from ${connectSourceLabel}`
              : 'Select source node to start a new conduit'}
          </span>
          <button
            type="button"
            onClick={onCancelConnect}
            className="rounded px-2 py-0.5 text-[var(--ui-warn-text)] hover:bg-[var(--ui-warn-hover-bg)] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      ) : pendingApprovalLabel ? (
        <div className="ui-alert-warn pointer-events-auto flex items-center gap-3 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-sm">
          <span>Paused for approval at {pendingApprovalLabel}</span>
          <button
            type="button"
            onClick={onReviewApproval}
            className="rounded bg-amber-600 px-2.5 py-1 text-white hover:bg-amber-700 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            Review
          </button>
        </div>
      ) : liveStageSummary ? (
        <button
          type="button"
          onClick={onOpenRunDetails}
          className="ui-bar-chip pointer-events-auto flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          title="Open stage-by-stage token and activity breakdown"
        >
          <span className="font-mono text-[11px] tabular-nums text-[var(--ui-text-primary)]">
            {liveStageSummary}
          </span>
        </button>
      ) : null}

      <div className="pointer-events-auto flex items-center gap-2 shrink-0">
        <div className="relative">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((v) => !v)}
            className="ui-bar-chip flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            title="Switch studio theme"
          >
            <Palette className="h-3.5 w-3.5" />
            <span>Theme</span>
          </button>

          {themeMenuOpen && (
            <div className="ui-menu absolute right-0 top-11 z-30 w-56 rounded-xl border p-1.5">
              {STUDIO_THEMES.map((t) => {
                const active = t.id === theme;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onSelectTheme(t.id);
                      setThemeMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--ui-accent-soft)] border border-[var(--ui-accent-border)]'
                        : 'border border-transparent hover:bg-[var(--ui-hover-surface)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-4 w-4 shrink-0 rounded-full border border-[var(--ui-border-strong)]"
                        style={{ backgroundColor: t.swatch }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[var(--ui-text-primary)]">
                          {t.label}
                        </div>
                        <div className="truncate text-[10.5px] text-[var(--ui-text-faint)]">
                          {t.description}
                        </div>
                      </div>
                    </div>
                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--ui-accent-text)]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenGuide}
          className="ui-bar-chip flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          title="Start step-by-step tutorial"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          <span>Guide</span>
        </button>

        <div data-tour="run-btn">
          {isRunning ? (
            <button
              type="button"
              onClick={onStopClick}
              className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>Stop Run</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunClick}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Run Workflow</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
