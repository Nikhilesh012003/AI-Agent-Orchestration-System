import { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, Play, X } from 'lucide-react';

export interface TourStep {
  id: string;
  title: string;
  note: string;
  tip?: string;
  target?: string;
  requiresDock?: boolean;
  actionLabel?: string;
  actionKind?: 'open-map' | 'open-run' | 'open-models';
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    title: 'Welcome to Orbital Relay',
    note: 'Think of this studio like a game board for AI work. Each 3D station handles one step and passes its result along the tubes to the next station.',
    tip: 'Takes under 1 minute. You can replay this guide anytime from the top bar.',
  },
  {
    id: 'canvas',
    title: 'Explore the 3D Workspace',
    note: 'Drag empty space to orbit, scroll to zoom, and drag any station to rearrange it. Click any station or tube anytime to read and change its instructions.',
    tip: 'Press H anytime to hide the bottom bar for a wider view.',
  },
  {
    id: 'workflows',
    title: 'Pick a Starter Workflow',
    note: 'Switch between ready-made pipelines here—like a research team or security audit—so you can explore how real multi-step chains are wired together.',
    target: 'workflow-switcher',
    requiresDock: true,
  },
  {
    id: 'generate',
    title: 'Build Automatically',
    note: 'Do not want to wire stations by hand? Click Generate, type your goal in plain English, and Orbital Relay creates the stations and branching paths for you.',
    target: 'generate-btn',
    requiresDock: true,
  },
  {
    id: 'add-node',
    title: 'Add Stations & Approval Gates',
    note: 'Add specialized helpers: Agent (does work), Router (picks a path), Critic (checks quality), or Approval Gate (pauses so you can review or edit before continuing).',
    target: 'add-node-btn',
    requiresDock: true,
  },
  {
    id: 'connect',
    title: 'Connect Paths & Loops',
    note: 'Click Connect, then click a start station and a target station to draw a new tube. Click any tube afterward to add branching rules or mark it as a loop-back arc.',
    target: 'connect-btn',
    requiresDock: true,
  },
  {
    id: 'map',
    title: 'Toggle the 2D Map',
    note: 'Prefer a flat overview? Click Map to open a 2D diagram right beside the 3D scene so you can quickly spot branches, loops, and live status colors.',
    target: 'map-btn',
    requiresDock: true,
    actionLabel: 'Show me the Map',
    actionKind: 'open-map',
  },
  {
    id: 'models',
    title: 'Models & Safety Controls',
    note: 'Open Models to see ready AI providers, switch on Strict Local-Only Mode (Ollama only, no cloud calls), or control the Leak Guard that redacts accidental secrets.',
    target: 'models-btn',
    requiresDock: true,
    actionLabel: 'Open Models & Safety',
    actionKind: 'open-models',
  },
  {
    id: 'run',
    title: 'Test Safely, Then Run Live',
    note: 'Click Run Workflow and try Dry Run (No API Calls) first to watch data packets move and verify your branches without spending credits. Switch to Live when ready!',
    tip: 'Use Runs to check logs and costs, and Backups for passphrase-encrypted exports.',
    target: 'run-btn',
    actionLabel: 'Open Run Dialog',
    actionKind: 'open-run',
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface GuidedTourProps {
  open: boolean;
  stepIndex: number;
  onStepChange: (nextIndex: number) => void;
  onClose: () => void;
  onEnsureDockVisible: () => void;
  onAction: (kind: NonNullable<TourStep['actionKind']>) => void;
}

export function GuidedTour({
  open,
  stepIndex,
  onStepChange,
  onClose,
  onEnsureDockVisible,
  onAction,
}: GuidedTourProps) {
  const step = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({
    w: typeof window === 'undefined' ? 1280 : window.innerWidth,
    h: typeof window === 'undefined' ? 720 : window.innerHeight,
  });

  useEffect(() => {
    if (!open) return;
    if (step.requiresDock) {
      onEnsureDockVisible();
    }
  }, [open, step.requiresDock, onEnsureDockVisible]);

  useLayoutEffect(() => {
    if (!open) return;

    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      if (!step.target) {
        setTargetRect(null);
        return;
      }
      const el = document.querySelector(`[data-tour="${step.target}"]`);
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      const pad = 6;
      setTargetRect({
        top: Math.max(0, r.top - pad),
        left: Math.max(0, r.left - pad),
        width: r.width + pad * 2,
        height: r.height + pad * 2,
      });
    };

    measure();
    const t1 = window.setTimeout(measure, 120);
    const t2 = window.setTimeout(measure, 260);
    window.addEventListener('resize', measure);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
    };
  }, [open, step.target]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowRight') {
        if (stepIndex < TOUR_STEPS.length - 1) onStepChange(stepIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        if (stepIndex > 0) onStepChange(stepIndex - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stepIndex, onStepChange, onClose]);

  if (!open) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;
  const progressPct = Math.round(((stepIndex + 1) / TOUR_STEPS.length) * 100);

  const cardWidth = Math.min(352, viewport.w - 32);
  let cardStyle: React.CSSProperties;

  if (!targetRect) {
    cardStyle = {
      width: cardWidth,
      left: '50%',
      bottom: 92,
      transform: 'translateX(-50%)',
    };
  } else {
    const centerX = targetRect.left + targetRect.width / 2;
    const clampedLeft = Math.max(16, Math.min(viewport.w - cardWidth - 16, centerX - cardWidth / 2));
    const spaceBelow = viewport.h - (targetRect.top + targetRect.height);
    const preferBelow = targetRect.top < viewport.h * 0.35 && spaceBelow >= 220;

    if (preferBelow) {
      cardStyle = {
        width: cardWidth,
        left: clampedLeft,
        top: targetRect.top + targetRect.height + 14,
      };
    } else {
      cardStyle = {
        width: cardWidth,
        left: clampedLeft,
        bottom: Math.max(16, viewport.h - targetRect.top + 14),
      };
    }
  }

  return (
    <div
      className="pointer-events-none fixed inset-0 z-40"
      role="dialog"
      aria-label={`Tutorial step ${stepIndex + 1} of ${TOUR_STEPS.length}: ${step.title}`}
    >
      {/* Subtle 4-panel dim cutout (no backdrop blur over WebGL) */}
      {targetRect ? (
        <>
          <div
            className="pointer-events-none fixed left-0 right-0 top-0 bg-[var(--ui-tour-dim)] transition-all duration-200"
            style={{ height: targetRect.top }}
          />
          <div
            className="pointer-events-none fixed bottom-0 left-0 right-0 bg-[var(--ui-tour-dim)] transition-all duration-200"
            style={{ top: targetRect.top + targetRect.height }}
          />
          <div
            className="pointer-events-none fixed left-0 bg-[var(--ui-tour-dim)] transition-all duration-200"
            style={{
              top: targetRect.top,
              height: targetRect.height,
              width: targetRect.left,
            }}
          />
          <div
            className="pointer-events-none fixed right-0 bg-[var(--ui-tour-dim)] transition-all duration-200"
            style={{
              top: targetRect.top,
              height: targetRect.height,
              left: targetRect.left + targetRect.width,
            }}
          />
          {/* Crisp spotlight ring */}
          <div
            className="pointer-events-none fixed rounded-lg border-2 border-blue-500 shadow-[0_0_0_4px_rgba(59,130,246,0.28)] transition-all duration-200"
            style={{
              top: targetRect.top,
              left: targetRect.left,
              width: targetRect.width,
              height: targetRect.height,
            }}
          />
        </>
      ) : (
        <div className="pointer-events-none fixed inset-0 bg-[var(--ui-tour-dim)] opacity-60 transition-opacity duration-200" />
      )}

      {/* Tutorial Note Card */}
      <div
        className="ui-card pointer-events-auto fixed rounded-xl border shadow-2xl transition-all duration-200"
        style={cardStyle}
      >
        {/* Top progress bar */}
        <div className="h-1 w-full overflow-hidden rounded-t-xl bg-[var(--ui-surface-muted)]">
          <div
            className="h-full bg-blue-600 transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ui-accent-text)]">
                <Compass className="h-3.5 w-3.5" />
                <span>
                  Step {stepIndex + 1} of {TOUR_STEPS.length}
                </span>
              </div>
              <h3 className="font-display text-sm font-bold text-[var(--ui-text-primary)]">
                {step.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-[var(--ui-text-faint)] hover:bg-[var(--ui-hover-surface)] hover:text-[var(--ui-text-primary)] cursor-pointer"
              aria-label="Skip tutorial"
              title="Skip tutorial"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">{step.note}</p>

          {step.tip && (
            <p className="ui-subtle rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed">
              <span className="font-semibold text-[var(--ui-text-primary)]">Tip: </span>
              {step.tip}
            </p>
          )}

          {step.actionLabel && step.actionKind && (
            <button
              type="button"
              onClick={() => onAction(step.actionKind!)}
              className="ui-alert-accent flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            >
              {step.actionKind === 'open-run' && <Play className="h-3 w-3 fill-current" />}
              <span>{step.actionLabel}</span>
            </button>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-medium text-[var(--ui-text-faint)] hover:text-[var(--ui-text-primary)] cursor-pointer"
            >
              Skip Tour
            </button>

            <div className="flex items-center gap-1.5">
              {!isFirst && (
                <button
                  type="button"
                  onClick={() => onStepChange(stepIndex - 1)}
                  className="ui-btn-outline flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <ArrowLeft className="h-3 w-3" />
                  <span>Back</span>
                </button>
              )}

              {isLast ? (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
                >
                  Finish Tour
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onStepChange(stepIndex + 1)}
                  className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
                >
                  <span>{isFirst ? 'Start Tour' : 'Next'}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
