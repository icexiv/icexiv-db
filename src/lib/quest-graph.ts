import type { QuestIconKey } from './quest-icons';

const NODE_W = 158;
const NODE_H = 56;
const NODE_STEP = 185;
const GRAPH_MARGIN = 8;

export interface QuestNodeRow {
  id: number;
  name: string;
  level: number;
  questIcon?: QuestIconKey;
}

export interface QuestGraphData {
  width: number;
  height: number;
  nodes: { id: number | 'more'; name: string; level: number | string; x: number; y: number; role: string }[];
  edges: [number, number | 'more', string][];
  moreNext: number;
  join: 'or' | 'and';
}

export function buildQuestGraph(
  current: QuestNodeRow,
  prevJoin: number,
  prevRows: QuestNodeRow[],
  nextRows: QuestNodeRow[],
  seriesWindow: QuestNodeRow[],
): QuestGraphData {
  const main = seriesWindow.some(r => r.id === current.id) ? seriesWindow : [current, ...seriesWindow];
  const mainIds = new Set(main.map(r => r.id));

  const prevNodes = prevRows.filter(r => !mainIds.has(r.id)).slice(0, 5);
  const nextAll = nextRows.filter(r => !mainIds.has(r.id));
  const nextNodes = nextAll.slice(0, 3);
  const moreNext = nextAll.length - nextNodes.length;

  const hasPrev = prevNodes.length > 0;
  const hasNext = nextNodes.length > 0 || moreNext > 0;
  const prevY = hasPrev ? 70 : 0;
  const mainY = hasPrev ? 220 : 70;
  const nextY = hasNext ? (hasPrev ? 340 : 190) : 0;

  const nodes: QuestGraphData['nodes'] = [];
  const add = (row: QuestNodeRow, role: string, x: number, y: number) => {
    nodes.push({ id: row.id, name: row.name, level: row.level, x, y, role });
  };

  prevNodes.forEach((row, i) => add(row, 'prev', GRAPH_MARGIN + i * NODE_STEP, prevY));
  main.forEach((row, i) => add(row, row.id === current.id ? 'current' : 'series', GRAPH_MARGIN + i * NODE_STEP, mainY));
  nextNodes.forEach((row, i) => add(row, 'next', GRAPH_MARGIN + i * NODE_STEP, nextY));
  if (moreNext > 0) {
    nodes.push({
      id: 'more',
      name: `还有 ${moreNext} 个后续`,
      level: '',
      x: GRAPH_MARGIN + nextNodes.length * NODE_STEP,
      y: nextY,
      role: 'more',
    });
  }

  const edges: QuestGraphData['edges'] = [];
  const existing = new Set<string>();
  const pushEdge = (from: number, to: number | 'more', kind: string) => {
    const key = `${from}->${to}`;
    if (!existing.has(key)) {
      edges.push([from, to, kind]);
      existing.add(key);
    }
  };

  for (let i = 0; i < main.length - 1; i++) {
    pushEdge(main[i].id, main[i + 1].id, 'series');
  }
  const mainIndex = new Map(main.map((r, i) => [r.id, i]));
  const currentIdx = mainIndex.get(current.id) ?? -2;
  for (const row of prevRows) {
    const idx = mainIndex.get(row.id);
    if (idx !== undefined && idx + 1 !== currentIdx) pushEdge(row.id, current.id, 'prev');
  }
  for (const row of nextRows) {
    const idx = mainIndex.get(row.id);
    if (idx !== undefined && idx !== currentIdx + 1) pushEdge(current.id, row.id, 'next');
  }
  for (const row of prevNodes) pushEdge(row.id, current.id, 'prev');
  for (const row of nextNodes) pushEdge(current.id, row.id, 'next');
  if (moreNext > 0) pushEdge(current.id, 'more', 'more');

  const cols = Math.max(prevNodes.length, main.length, nextNodes.length + (moreNext > 0 ? 1 : 0));
  return {
    width: Math.max(560, GRAPH_MARGIN + cols * NODE_STEP + NODE_W),
    height: Math.max(mainY, prevY, nextY) + NODE_H + 8,
    nodes,
    edges,
    moreNext,
    join: prevJoin === 2 ? 'or' : 'and',
  };
}
