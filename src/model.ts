// 领域模型：色稿、色版、实印记录、签样、补印求解。
// 本文件不依赖 DOM，便于单元测试。

export type ColorId = string;
/** 空格键，如 "2,3"（0 起） */
export type CellKey = string;

export interface ColorDef {
  id: ColorId;
  name: string;
  hex: string;
}

/** 可选墨色。空白（纸色）不能作为墨色，因为墨盖不掉。 */
export const INK_COLORS: ColorDef[] = [
  { id: 'red', name: '红', hex: '#d23737' },
  { id: 'blue', name: '蓝', hex: '#2f5fc4' },
  { id: 'yellow', name: '黄', hex: '#d9a800' },
  { id: 'black', name: '黑', hex: '#262626' },
  { id: 'green', name: '绿', hex: '#2e8f4e' },
  { id: 'orange', name: '橙', hex: '#dd7a1f' },
  { id: 'purple', name: '紫', hex: '#7b4fb0' },
  { id: 'cyan', name: '青', hex: '#1f9494' },
];

export const PAPER_HEX = '#ffffff';

export function colorName(id: ColorId | null): string {
  if (id === null) return '空白';
  return INK_COLORS.find((c) => c.id === id)?.name ?? id;
}

export function colorHex(id: ColorId | null): string {
  if (id === null) return PAPER_HEX;
  return INK_COLORS.find((c) => c.id === id)?.hex ?? '#999';
}

export const MAX_SIDE = 8;
export const MAX_PLATES = 8;

export interface Plate {
  id: number; // 版号，从 1 起
  color: ColorId;
  cells: CellKey[]; // 预计落墨格
  /** 制版时填写的干燥秒数；旧数据缺省视为 0（瞬干） */
  drySeconds?: number;
}

export interface PrintEvent {
  plateId: number;
  cells: CellKey[]; // 实印落墨格（可更正）
  /** 距开印的整秒数；旧数据缺省视为 0 */
  atSec?: number;
}

export interface State {
  rows: number;
  cols: number;
  /** 目标色稿，null 表示留白 */
  target: (ColorId | null)[][];
  plates: Plate[];
  /** 开印后色稿与色版固定 */
  locked: boolean;
  /** 开印时刻（epoch ms）。开印后从此计时。 */
  startedAtMs?: number | null;
  /** 实印记录，按登记顺序 */
  prints: PrintEvent[];
  /** 签样格 */
  signed: CellKey[];
}

export const keyOf = (r: number, c: number): CellKey => `${r},${c}`;

export function parseKey(k: CellKey): [number, number] {
  const [r, c] = k.split(',').map(Number);
  return [r, c];
}

export function cellLabel(k: CellKey): string {
  const [r, c] = parseKey(k);
  return `(${r + 1}行,${c + 1}列)`;
}

export function emptyGrid<T>(rows: number, cols: number, v: T): T[][] {
  return Array.from({ length: rows }, () => Array<T>(cols).fill(v));
}

export function blankTarget(rows: number, cols: number): (ColorId | null)[][] {
  return emptyGrid<ColorId | null>(rows, cols, null);
}

export function newState(rows = 5, cols = 5): State {
  return {
    rows,
    cols,
    target: blankTarget(rows, cols),
    plates: [],
    locked: false,
    startedAtMs: null,
    prints: [],
    signed: [],
  };
}

export function sortCells(cells: Iterable<CellKey>): CellKey[] {
  return [...cells].sort((a, b) => {
    const [ar, ac] = parseKey(a);
    const [br, bc] = parseKey(b);
    return ar !== br ? ar - br : ac - bc;
  });
}

/** 纸面现状：按实印顺序叠印，后印盖住先印。 */
export function paperAfter(rows: number, cols: number, plates: Plate[], prints: PrintEvent[]): (ColorId | null)[][] {
  const paper = blankTarget(rows, cols);
  const colorOf = new Map(plates.map((p) => [p.id, p.color]));
  for (const ev of prints) {
    const color = colorOf.get(ev.plateId);
    if (color === undefined) continue;
    for (const k of ev.cells) {
      const [r, c] = parseKey(k);
      if (r >= 0 && r < rows && c >= 0 && c < cols) paper[r][c] = color;
    }
  }
  return paper;
}

export function gridsEqual(a: (ColorId | null)[][], b: (ColorId | null)[][]): boolean {
  if (a.length !== b.length) return false;
  for (let r = 0; r < a.length; r++) {
    if (a[r].length !== b[r].length) return false;
    for (let c = 0; c < a[r].length; c++) if (a[r][c] !== b[r][c]) return false;
  }
  return true;
}

// ---------- 干燥计时、墨层与早印 ----------

/** 实印时刻（距开印整秒）；旧数据缺省视为 0。 */
export function atSecOf(ev: PrintEvent): number {
  return Math.max(0, Math.floor(ev.atSec ?? 0));
}

/** 色版干燥秒数；旧数据缺省视为 0。 */
export function drySecondsOf(plate: Plate | undefined): number {
  return Math.max(0, Math.floor(plate?.drySeconds ?? 0));
}

/** 一层墨：某次实印在某格留下的一层。后印盖先印，但旧层仍保留可查。 */
export interface InkLayer {
  printIndex: number;
  plateId: number;
  color: ColorId;
  /** 落墨时刻（距开印整秒） */
  atSec: number;
  drySec: number;
  /** 干透时刻（距开印整秒） */
  dryAtSec: number;
}

/** 每格的全部墨层，按实印顺序由下到上。 */
export type CellLayers = Record<CellKey, InkLayer[]>;

/** 按实印顺序逐层堆叠；被盖住的旧墨层也保留。 */
export function inkLayers(plates: Plate[], prints: PrintEvent[]): CellLayers {
  const byId = new Map(plates.map((p) => [p.id, p]));
  const out: CellLayers = {};
  prints.forEach((ev, i) => {
    const plate = byId.get(ev.plateId);
    if (!plate) return;
    const atSec = atSecOf(ev);
    const drySec = drySecondsOf(plate);
    for (const k of ev.cells) {
      (out[k] ??= []).push({
        printIndex: i,
        plateId: ev.plateId,
        color: plate.color,
        atSec,
        drySec,
        dryAtSec: atSec + drySec,
      });
    }
  });
  return out;
}

/** 早印标记：某次实印盖上去时，同格仍有没干的旧墨层。 */
export interface EarlyMark {
  cell: CellKey;
  /** 盖上去的那次实印 */
  printIndex: number;
  plateId: number;
  /** 这次实印时尚未干的旧层（等干后仍保留，可查） */
  wetLayers: InkLayer[];
  /** 其中到当前时刻仍未干的层 */
  stillWetLayers: InkLayer[];
  /** 旧层中最晚的干透时刻（距开印整秒） */
  driesAtSec: number;
}

/**
 * 找出压过湿墨的格。判据是「本次实印时旧层未干」，因此等干后标记仍可查；
 * stillWetLayers 另给出当前是否还没干。
 */
export function earlyPrintMarks(layers: CellLayers, nowSec: number): EarlyMark[] {
  const marks: EarlyMark[] = [];
  for (const [cell, stack] of Object.entries(layers)) {
    stack.forEach((cover, i) => {
      const wetLayers = stack.slice(0, i).filter((l) => l.dryAtSec > cover.atSec);
      if (wetLayers.length === 0) return;
      marks.push({
        cell,
        printIndex: cover.printIndex,
        plateId: cover.plateId,
        wetLayers,
        stillWetLayers: wetLayers.filter((l) => l.dryAtSec > nowSec),
        driesAtSec: Math.max(...wetLayers.map((l) => l.dryAtSec)),
      });
    });
  }
  return marks.sort((a, b) => {
    if (a.printIndex !== b.printIndex) return a.printIndex - b.printIndex;
    const [ar, ac] = parseKey(a.cell);
    const [br, bc] = parseKey(b.cell);
    return ar !== br ? ar - br : ac - bc;
  });
}

export interface CellReady {
  cell: CellKey;
  /** 当前最上层墨色；null 表示该格还是纸白 */
  topColor: ColorId | null;
  /** 可落墨时刻（距开印整秒）：要等该格最晚干透的一层 */
  readyAtSec: number;
  /** 该格墨层还有几秒干透（0 = 已干） */
  remainSec: number;
}

export interface PlateReadiness {
  /** 预计落墨格里最晚可落墨的时刻 */
  readyAtSec: number;
  /** 最早可印的钟点（epoch ms） */
  readyAtMs: number;
  /** 距可印还有几秒（0 = 现在可印） */
  remainSec: number;
  cells: CellReady[];
}

/**
 * 余版等候：按该版的预计落墨格，逐格看何时可落墨，
 * 取最晚者为整版最早可印时刻。
 *
 * 被盖住的旧墨层同样要等满自己的干燥时间：旧层没干时，新墨压上去会带起旧墨。
 * 因此取该格所有墨层中最晚的干透时刻，而不只看最上层。
 */
export function plateReadiness(
  plate: Plate,
  layers: CellLayers,
  startedAtMs: number | null | undefined,
  nowMs: number,
): PlateReadiness {
  const start = startedAtMs ?? nowMs;
  const nowSec = Math.max(0, (nowMs - start) / 1000);
  const cells: CellReady[] = sortCells(new Set(plate.cells)).map((cell) => {
    const stack = layers[cell] ?? [];
    const top = stack[stack.length - 1];
    const readyAtSec = stack.reduce((m, l) => Math.max(m, l.dryAtSec), 0);
    return {
      cell,
      topColor: top?.color ?? null,
      readyAtSec,
      remainSec: Math.max(0, Math.ceil(readyAtSec - nowSec)),
    };
  });
  const readyAtSec = cells.reduce((m, c) => Math.max(m, c.readyAtSec), 0);
  const remainSec = Math.max(0, Math.ceil(readyAtSec - nowSec));
  return { readyAtSec, readyAtMs: start + readyAtSec * 1000, remainSec, cells };
}

/** 实印时间校验：整秒、在开印至当前之间、按登记顺序不递减。 */
export function validatePrintTime(
  atSec: number,
  nowSec: number,
  prevAtSec: number | null,
  nextAtSec: number | null = null,
): string | null {
  if (!Number.isFinite(atSec) || !Number.isInteger(atSec) || atSec < 0) return '请填写距开印的整秒数。';
  if (atSec > nowSec) return `时间须在开印至当前（${nowSec}秒）之间。`;
  if (prevAtSec !== null && atSec < prevAtSec) return `按登记顺序不递减，不能早于上一次实印的${prevAtSec}秒。`;
  if (nextAtSec !== null && atSec > nextAtSec) return `按登记顺序不递减，不能晚于下一次实印的${nextAtSec}秒。`;
  return null;
}

/** 把距开印秒数格式化为钟点 HH:MM:SS。 */
export function clockAt(startedAtMs: number | null | undefined, atSec: number): string {
  if (!startedAtMs) return '—';
  const t = new Date(startedAtMs + atSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`;
}

function gridKey(g: (ColorId | null)[][]): string {
  return g.map((row) => row.map((v) => v ?? '.').join('')).join('/');
}

/** 误盖：实印落墨格超出该版预计落墨格的部分（即使颜色碰巧相同也算）。 */
export function misCoverByPrint(plates: Plate[], prints: PrintEvent[]): { printIndex: number; plateId: number; cells: CellKey[] }[] {
  const byId = new Map(plates.map((p) => [p.id, p]));
  const out: { printIndex: number; plateId: number; cells: CellKey[] }[] = [];
  prints.forEach((ev, i) => {
    const plate = byId.get(ev.plateId);
    if (!plate) return;
    const expected = new Set(plate.cells);
    const extra = sortCells(ev.cells.filter((k) => !expected.has(k)));
    if (extra.length > 0) out.push({ printIndex: i, plateId: ev.plateId, cells: extra });
  });
  return out;
}

/** 余下色版：每版最多印一次。 */
export function remainingPlates(plates: Plate[], prints: PrintEvent[]): Plate[] {
  const used = new Set(prints.map((e) => e.plateId));
  return plates.filter((p) => !used.has(p.id));
}

/**
 * 用余下色版求印成色稿的最短顺序（BFS，每版最多一次）。
 * 约束：补印不得盖住签样格（含签样格的版不可用）。
 * 返回版号序列；已印成时返回空序列；无解返回 null。
 */
export function solveShortest(
  rows: number,
  cols: number,
  paper: (ColorId | null)[][],
  target: (ColorId | null)[][],
  remaining: Plate[],
  signed: Set<CellKey>,
): number[] | null {
  if (gridsEqual(paper, target)) return [];
  const usable = remaining.filter((p) => p.cells.every((k) => !signed.has(k)));
  if (usable.length === 0) return null;

  const applyPlate = (g: (ColorId | null)[][], p: Plate): (ColorId | null)[][] => {
    const next = g.map((row) => [...row]);
    for (const k of p.cells) {
      const [r, c] = parseKey(k);
      if (r >= 0 && r < rows && c >= 0 && c < cols) next[r][c] = p.color;
    }
    return next;
  };

  const startKey = gridKey(paper);
  const seen = new Set<string>([`0|${startKey}`]);
  // 队列元素：mask（相对 usable 的下标）、纸面、路径（usable 下标）
  const queue: { mask: number; grid: (ColorId | null)[][]; path: number[] }[] = [{ mask: 0, grid: paper, path: [] }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (let i = 0; i < usable.length; i++) {
      if (cur.mask & (1 << i)) continue;
      const nextGrid = applyPlate(cur.grid, usable[i]);
      const mask = cur.mask | (1 << i);
      const path = [...cur.path, i];
      if (gridsEqual(nextGrid, target)) return path.map((i2) => usable[i2].id);
      const sk = `${mask}|${gridKey(nextGrid)}`;
      if (!seen.has(sk)) {
        seen.add(sk);
        queue.push({ mask, grid: nextGrid, path });
      }
    }
  }
  return null;
}

/** 无解时尽量给出逐格原因。 */
export function explainNoSolution(
  rows: number,
  cols: number,
  paper: (ColorId | null)[][],
  target: (ColorId | null)[][],
  remaining: Plate[],
  signed: Set<CellKey>,
): string[] {
  const msgs: string[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (paper[r][c] === target[r][c]) continue;
      const k = keyOf(r, c);
      const need = target[r][c];
      if (need === null) {
        msgs.push(`${cellLabel(k)} 色稿留白，但纸面已着${colorName(paper[r][c])}墨，墨盖不掉，无法补回`);
        continue;
      }
      const cand = remaining.filter((p) => p.color === need && p.cells.includes(k));
      if (cand.length === 0) {
        msgs.push(`${cellLabel(k)} 需补${colorName(need)}，余下色版中没有覆盖该格的${colorName(need)}版`);
      } else if (cand.every((p) => p.cells.some((k2) => signed.has(k2)))) {
        msgs.push(`${cellLabel(k)} 需补${colorName(need)}，但能补的版（${cand.map((p) => `版${p.id}`).join('、')}）会盖住签样格`);
      }
    }
  }
  if (msgs.length === 0) {
    msgs.push('余下色版的叠印顺序无法同时满足所有格（后印盖先印相互冲突），无解');
  }
  return msgs;
}

export interface Derived {
  paper: (ColorId | null)[][];
  misCover: { printIndex: number; plateId: number; cells: CellKey[] }[];
  misCoverCells: Set<CellKey>;
  /** 签样格中与色稿不符（或未着墨）的格 */
  signMismatch: CellKey[];
  remaining: Plate[];
  /** 当前纸面是否已印成色稿 */
  solved: boolean;
  /** 补印顺序（版号）。已撤下时为 null。 */
  plan: number[] | null;
  /** 是否因误盖/签样不符/无解而撤下补印顺序 */
  withdrawn: boolean;
  reasons: string[];
  /** 每格墨层（含被盖住的旧层） */
  layers: CellLayers;
  /** 早印：本次实印时同格还有湿墨 */
  earlyMarks: EarlyMark[];
  /** 早印格里当前仍没干的 */
  wetEarlyCells: Set<CellKey>;
}

/** 由实印与签样推导全部展示信息；实印或签样有改动时重算（调用方每次渲染都调它）。 */
export function derive(state: State, nowMs: number = Date.now()): Derived {
  const { rows, cols, target, plates, prints } = state;
  const signed = new Set(state.signed);
  const paper = paperAfter(rows, cols, plates, prints);
  const misCover = misCoverByPrint(plates, prints);
  const misCoverCells = new Set<CellKey>(misCover.flatMap((m) => m.cells));
  const signMismatch = sortCells(
    state.signed.filter((k) => {
      const [r, c] = parseKey(k);
      return r < 0 || r >= rows || c < 0 || c >= cols || paper[r][c] === null || paper[r][c] !== target[r][c];
    }),
  );
  const remaining = remainingPlates(plates, prints);
  const solved = gridsEqual(paper, target);

  const layers = inkLayers(plates, prints);
  const nowSec = state.startedAtMs ? Math.max(0, (nowMs - state.startedAtMs) / 1000) : 0;
  const earlyMarks = earlyPrintMarks(layers, nowSec);
  const wetEarlyCells = new Set<CellKey>(
    earlyMarks.filter((m) => m.stillWetLayers.length > 0).map((m) => m.cell),
  );

  const reasons: string[] = [];
  for (const m of misCover) {
    reasons.push(
      `第${m.printIndex + 1}次实印（版${m.plateId}）误盖${m.cells.length}格：${m.cells.map(cellLabel).join('、')}；请更正落墨格`,
    );
  }
  for (const k of signMismatch) {
    const [r, c] = parseKey(k);
    const now = paper[r]?.[c] ?? null;
    reasons.push(`签样格${cellLabel(k)}现为${colorName(now)}，与色稿${colorName(target[r]?.[c] ?? null)}不符`);
  }

  let plan: number[] | null = null;
  let withdrawn = false;
  if (misCover.length > 0 || signMismatch.length > 0) {
    withdrawn = true; // 有误盖或签样色不符：撤下补印顺序
  } else if (solved) {
    plan = [];
  } else {
    plan = solveShortest(rows, cols, paper, target, remaining, signed);
    if (plan === null) {
      withdrawn = true;
      reasons.push(...explainNoSolution(rows, cols, paper, target, remaining, signed));
    }
  }

  return {
    paper,
    misCover,
    misCoverCells,
    signMismatch,
    remaining,
    solved,
    plan,
    withdrawn,
    reasons,
    layers,
    earlyMarks,
    wetEarlyCells,
  };
}
