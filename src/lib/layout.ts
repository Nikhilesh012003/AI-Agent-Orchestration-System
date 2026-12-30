import type { AgentNode, WorkflowEdge } from '../types/workflow';

export function autoArrangeNodes(nodes: AgentNode[], edges: WorkflowEdge[]): AgentNode[] {
  if (nodes.length === 0) return nodes;

  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const node of nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }
  for (const edge of edges) {
    if (edge.isLoopBack) continue;
    if (incoming.has(edge.targetId) && outgoing.has(edge.sourceId)) {
      incoming.get(edge.targetId)!.push(edge.sourceId);
      outgoing.get(edge.sourceId)!.push(edge.targetId);
    }
  }

  const layer = new Map<string, number>();
  const roots = nodes.filter((n) => n.type === 'input' || (incoming.get(n.id)?.length || 0) === 0);
  const queue: string[] = roots.map((r) => r.id);
  for (const id of queue) {
    layer.set(id, 0);
  }

  let guard = 0;
  while (queue.length > 0 && guard < 200) {
    guard += 1;
    const current = queue.shift()!;
    const currentLayer = layer.get(current) || 0;
    for (const nextId of outgoing.get(current) || []) {
      const nextLayer = currentLayer + 1;
      if ((layer.get(nextId) ?? -1) < nextLayer && nextLayer < nodes.length + 1) {
        layer.set(nextId, nextLayer);
        queue.push(nextId);
      }
    }
  }

  // Assign any disconnected or cyclic nodes cleanly
  let maxLayer = 0;
  for (const node of nodes) {
    if (!layer.has(node.id)) {
      layer.set(node.id, node.type === 'output' ? 3 : 1);
    }
    maxLayer = Math.max(maxLayer, layer.get(node.id) || 0);
  }

  const columns = new Map<number, AgentNode[]>();
  for (const node of nodes) {
    const col = layer.get(node.id) || 0;
    if (!columns.has(col)) columns.set(col, []);
    columns.get(col)!.push(node);
  }

  const xSpacing = maxLayer <= 1 ? 5.2 : Math.min(4.6, 15.2 / maxLayer);
  const zSpacing = 3.9;
  const positions = new Map<string, { x: number; z: number }>();

  for (let col = 0; col <= maxLayer; col += 1) {
    const list = columns.get(col) || [];
    const x = (col - maxLayer / 2) * xSpacing;
    list.forEach((node, idx) => {
      const z = (idx - (list.length - 1) / 2) * zSpacing;
      positions.set(node.id, {
        x: Number(x.toFixed(2)),
        z: Number(z.toFixed(2)),
      });
    });
  }

  return nodes.map((node) => ({
    ...node,
    position: positions.get(node.id) || node.position,
  }));
}
