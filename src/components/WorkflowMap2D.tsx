import { NODE_ACCENT_HEX } from '../scene/nodeModels';
import type { Workflow, WorkflowRun } from '../types/workflow';

interface WorkflowMap2DProps {
  workflow: Workflow;
  activeRun: WorkflowRun | null;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
}

export function WorkflowMap2D({
  workflow,
  activeRun,
  selectedNodeId,
  selectedEdgeId,
  onSelectNode,
  onSelectEdge,
}: WorkflowMap2DProps) {
  const width = 328;
  const height = 270;
  const pad = 42;

  const xs = workflow.nodes.map((n) => n.position.x);
  const zs = workflow.nodes.map((n) => n.position.z);
  const minX = Math.min(...xs, -4);
  const maxX = Math.max(...xs, 4);
  const minZ = Math.min(...zs, -4);
  const maxZ = Math.max(...zs, 4);
  const spanX = Math.max(maxX - minX, 2);
  const spanZ = Math.max(maxZ - minZ, 2);

  const project = (x: number, z: number) => ({
    x: pad + ((x - minX) / spanX) * (width - pad * 2),
    y: pad + ((z - minZ) / spanZ) * (height - pad * 2),
  });

  const nodeById = new Map(workflow.nodes.map((n) => [n.id, n]));

  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-[var(--ui-text-muted)]">
        Interactive schematic alongside the 3D studio. Click any node or route to inspect or edit rules.
      </p>

      <div
        className="overflow-hidden rounded-lg border border-[var(--ui-border)]"
        style={{ backgroundColor: 'var(--map-bg)' }}
      >
        <svg viewBox={`0 0 ${width} ${height}`} className="block h-[270px] w-full">
          <defs>
            <marker
              id="map-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--map-arrow)" />
            </marker>
          </defs>

          {/* Subtle architectural dot grid */}
          {Array.from({ length: 8 }).map((_, gx) =>
            Array.from({ length: 7 }).map((__, gz) => (
              <circle
                key={`${gx}-${gz}`}
                cx={24 + gx * 40}
                cy={20 + gz * 38}
                r={1}
                fill="var(--map-dot)"
              />
            )),
          )}

          {/* Edges */}
          {workflow.edges.map((edge) => {
            const src = nodeById.get(edge.sourceId);
            const dst = nodeById.get(edge.targetId);
            if (!src || !dst) return null;
            const p1 = project(src.position.x, src.position.z);
            const p2 = project(dst.position.x, dst.position.z);
            const mx = (p1.x + p2.x) * 0.5;
            const my = (p1.y + p2.y) * 0.5 - (edge.isLoopBack ? 30 : 12);
            const es = activeRun?.edgeStates[edge.id]?.status || 'idle';
            const isSel = edge.id === selectedEdgeId;

            const stroke = isSel
              ? 'var(--ui-accent)'
              : es === 'traversed'
                ? 'var(--ui-success)'
                : es === 'evaluating'
                  ? 'var(--ui-warn)'
                  : es === 'skipped'
                    ? 'var(--map-edge-skipped)'
                    : edge.conditionType !== 'always'
                      ? 'var(--map-edge-cond)'
                      : 'var(--map-edge-idle)';

            return (
              <g
                key={edge.id}
                onClick={() => onSelectEdge(edge.id)}
                className="cursor-pointer"
              >
                <path
                  d={`M ${p1.x} ${p1.y} Q ${mx} ${my} ${p2.x} ${p2.y}`}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                />
                <path
                  d={`M ${p1.x} ${p1.y} Q ${mx} ${my} ${p2.x} ${p2.y}`}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isSel || es === 'traversed' ? 2.2 : 1.5}
                  strokeDasharray={edge.isLoopBack || edge.conditionType !== 'always' ? '4 3' : undefined}
                  markerEnd="url(#map-arrow)"
                />
                {edge.label && (
                  <text
                    x={mx}
                    y={my - 2}
                    textAnchor="middle"
                    fill="var(--map-sublabel)"
                    className="font-mono text-[8.5px]"
                  >
                    {edge.label.length > 14 ? `${edge.label.slice(0, 13)}…` : edge.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {workflow.nodes.map((node) => {
            const p = project(node.position.x, node.position.z);
            const nodeState = activeRun?.nodeStates[node.id];
            const ns = nodeState?.status || 'idle';
            const totalTok =
              (nodeState?.usage?.inputTokens || 0) + (nodeState?.usage?.outputTokens || 0);
            const isSel = node.id === selectedNodeId;
            const ringColor =
              ns === 'completed'
                ? 'var(--node-status-completed)'
                : ns === 'running'
                  ? 'var(--node-status-running)'
                  : ns === 'awaiting_approval'
                    ? 'var(--node-status-awaiting_approval)'
                    : ns === 'failed'
                      ? 'var(--node-status-failed)'
                      : NODE_ACCENT_HEX[node.type];
            const shortStatus =
              ns === 'running'
                ? 'Working'
                : ns === 'awaiting_approval'
                  ? 'Approve'
                  : ns === 'completed'
                    ? 'Done'
                    : ns === 'skipped'
                      ? 'Skipped'
                      : ns === 'failed'
                        ? 'Failed'
                        : '';

            return (
              <g
                key={node.id}
                transform={`translate(${p.x}, ${p.y})`}
                onClick={() => onSelectNode(node.id)}
                className="cursor-pointer"
              >
                <circle
                  r={isSel ? 15 : 12.5}
                  fill="var(--map-node-fill)"
                  stroke={isSel ? 'var(--ui-accent)' : ringColor}
                  strokeWidth={isSel ? 2.6 : 2}
                />
                <circle r={4.5} fill={ringColor} />
                <text
                  y={24}
                  textAnchor="middle"
                  fill="var(--map-label)"
                  className="font-sans text-[9.5px] font-semibold"
                >
                  {node.label.length > 14 ? `${node.label.slice(0, 13)}…` : node.label}
                </text>
                {(shortStatus || totalTok > 0) && (
                  <text
                    y={34}
                    textAnchor="middle"
                    fill="var(--map-sublabel)"
                    className="font-mono text-[7.5px]"
                  >
                    {[shortStatus, totalTok > 0 ? `${totalTok} tok` : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-medium">
        <span style={{ color: 'var(--node-status-running)' }}>Blue · Working</span>
        <span style={{ color: 'var(--node-status-awaiting_approval)' }}>Amber · Needs Approval</span>
        <span style={{ color: 'var(--node-status-completed)' }}>Green · Done</span>
        <span style={{ color: 'var(--node-status-failed)' }}>Red · Failed</span>
      </div>
    </div>
  );
}
