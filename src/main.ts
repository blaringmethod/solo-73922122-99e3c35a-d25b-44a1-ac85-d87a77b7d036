import './style.css';
import {
  INK_COLORS,
  MAX_PLATES,
  MAX_SIDE,
  atSecOf,
  cellLabel,
  clockAt,
  colorHex,
  colorName,
  derive,
  drySecondsOf,
  keyOf,
  newState,
  plateReadiness,
  sortCells,
  validatePrintTime,
  type CellKey,
  type ColorId,
  type Derived,
  type State,
} from './model';
import { buildSample } from './sample';

interface Ui {
  paintColor: ColorId | null; // 色稿画笔，null = 留白
  draftColor: ColorId; // 新色版默认墨色
  draftDrySeconds: string; // 新色版默认干燥秒数输入
  currentPlateId: number | null; // 正在编辑落墨格的色版
  editorPlateId: number | null; // 实印编辑器当前版
  editorCells: Set<CellKey>; // 实印编辑器落墨格
  editorAtSec: string; // 实印编辑器「距开印整秒数」输入
  correctingIndex: number | null; // 正在更正的实印序号
  signMode: boolean;
  pendingSign: Set<CellKey>;
  waitingPlateId: number | null; // 查看等候时间的余版
  message: string;
}

let state: State = newState();
let ui: Ui = freshUi();

function freshUi(): Ui {
  return {
    paintColor: INK_COLORS[0].id,
    draftColor: INK_COLORS[0].id,
    draftDrySeconds: '0',
    currentPlateId: null,
    editorPlateId: null,
    editorCells: new Set(),
    editorAtSec: '',
    correctingIndex: null,
    signMode: false,
    pendingSign: new Set(),
    waitingPlateId: null,
    message: '',
  };
}

/** 计时：开印后按实际经过时间刷新（切回页签时由 visibilitychange 立即补算）。 */
const TICK_MS = 1000;
let tickHandle: ReturnType<typeof setInterval> | null = null;
let startedAtUi: number | null = null;

function nowSec(): number {
  if (!state.startedAtMs) return 0;
  return Math.max(0, Math.floor((Date.now() - state.startedAtMs) / 1000));
}

/** 若开印时刻变了（开印/重置/载入样稿），重启秒表。 */
function syncTimer(): void {
  if (state.startedAtMs !== startedAtUi) {
    startedAtUi = state.startedAtMs ?? null;
    if (tickHandle !== null) {
      clearInterval(tickHandle);
      tickHandle = null;
    }
    if (state.startedAtMs) tickHandle = setInterval(tick, TICK_MS);
  }
}

/** 正在编辑输入框时不要整页重绘，否则每秒丢焦点；失焦后再补一次。 */
function isEditing(): boolean {
  const a = document.activeElement;
  return !!a && a !== document.body && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA');
}

function tick(): void {
  if (!isEditing()) render();
}

if (typeof document !== 'undefined') {
  // 切回页签时按实际经过的时间立即更新，随后秒表继续。
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncTimer();
      render();
    }
  });
  // 编辑结束：补算等候与倒数。
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!isEditing()) render();
    }, 0);
  });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function dot(color: ColorId | null): HTMLSpanElement {
  const d = el('span', 'dot');
  d.style.background = colorHex(color);
  return d;
}

interface GridOpts {
  colorOf: (r: number, c: number) => ColorId | null;
  classOf?: (r: number, c: number) => string;
  tagOf?: (r: number, c: number) => string;
  titleOf?: (r: number, c: number) => string;
  onClick?: (r: number, c: number) => void;
}

function buildGrid(rows: number, cols: number, opts: GridOpts): HTMLDivElement {
  const g = el('div', 'grid');
  g.style.gridTemplateColumns = `repeat(${cols}, 34px)`;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const b = el('button', 'cell' + (opts.onClick ? '' : ' readonly'));
      b.style.background = colorHex(opts.colorOf(r, c));
      const extra = opts.classOf?.(r, c);
      if (extra) b.classList.add(...extra.split(' ').filter(Boolean));
      const tag = opts.tagOf?.(r, c);
      if (tag) b.append(el('span', 'tag', tag));
      b.title = opts.titleOf?.(r, c) ?? cellLabel(keyOf(r, c));
      if (opts.onClick) b.addEventListener('click', () => opts.onClick!(r, c));
      g.append(b);
    }
  }
  return g;
}

// ---------- 各面板 ----------

function toolbarPanel(d: ReturnType<typeof derive>): HTMLElement {
  const bar = el('div', 'bar');
  bar.append(el('strong', '', '补印顺序推演'));
  const badge = el('span', 'badge' + (state.locked ? ' lock' : ''), state.locked ? '已开印 · 色稿色版固定' : '制版中');
  bar.append(badge);

  const rowsIn = el('input');
  rowsIn.type = 'number';
  rowsIn.min = '1';
  rowsIn.max = String(MAX_SIDE);
  rowsIn.value = String(state.rows);
  const colsIn = rowsIn.cloneNode() as HTMLInputElement;
  colsIn.value = String(state.cols);
  const applyBtn = el('button', '', '应用尺寸（清空重来）');
  applyBtn.disabled = state.locked;
  applyBtn.addEventListener('click', () => {
    const r = Math.min(MAX_SIDE, Math.max(1, Number(rowsIn.value) || 1));
    const c = Math.min(MAX_SIDE, Math.max(1, Number(colsIn.value) || 1));
    state = newState(r, c);
    ui = freshUi();
    startedAtUi = null;
    render();
  });
  bar.append(el('label', '', '行'), rowsIn, el('label', '', '列'), colsIn, applyBtn);

  const sampleBtn = el('button', '', '载入样稿');
  sampleBtn.disabled = state.locked;
  sampleBtn.addEventListener('click', () => {
    state = buildSample();
    ui = freshUi();
    startedAtUi = null;
    ui.message = '样稿已载入：5×5 色稿、3 块色版，核对无误后点「开印」。';
    render();
  });
  bar.append(sampleBtn);

  const lockBtn = el('button', 'primary', '开印（固定色稿与色版）');
  lockBtn.disabled = state.locked || state.plates.length === 0;
  lockBtn.addEventListener('click', () => {
    state.locked = true;
    state.startedAtMs = Date.now(); // 开印即开始计时，实印时间都相对此刻
    ui.currentPlateId = null;
    ui.message = '已开印：色稿与色版固定，开始计时并登记实印。';
    syncTimer();
    render();
  });
  bar.append(lockBtn);

  if (state.locked && state.startedAtMs) {
    const sec = nowSec();
    bar.append(
      el('span', 'clock', `已开印 ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} · 当前第${sec}秒`),
    );
  }

  const resetBtn = el('button', 'warn', '全部重置');
  resetBtn.addEventListener('click', () => {
    state = newState(state.rows, state.cols);
    ui = freshUi();
    startedAtUi = null;
    render();
  });
  bar.append(resetBtn);

  if (d.solved && state.locked) bar.append(el('span', 'badge', '纸面已印成色稿'));
  return bar;
}

function targetPanel(): HTMLElement {
  const p = el('section', 'panel');
  p.append(el('h2', '', '① 目标色稿'));
  if (!state.locked) {
    const sw = el('div', 'swatches');
    const blank = el('button', 'swatch' + (ui.paintColor === null ? ' active' : ''));
    blank.append(dot(null), el('span', '', '留白'));
    blank.addEventListener('click', () => { ui.paintColor = null; render(); });
    sw.append(blank);
    for (const c of INK_COLORS) {
      const s = el('button', 'swatch' + (ui.paintColor === c.id ? ' active' : ''));
      s.append(dot(c.id), el('span', '', c.name));
      s.addEventListener('click', () => { ui.paintColor = c.id; render(); });
      sw.append(s);
    }
    p.append(sw, el('div', 'hint', '选色后点击格子填色稿；「留白」表示该格不着墨。'));
    p.append(buildGrid(state.rows, state.cols, {
      colorOf: (r, c) => state.target[r][c],
      onClick: (r, c) => { state.target[r][c] = ui.paintColor; render(); },
    }));
  } else {
    p.append(buildGrid(state.rows, state.cols, { colorOf: (r, c) => state.target[r][c] }));
  }
  return p;
}

function platesPanel(): HTMLElement {
  const p = el('section', 'panel');
  p.append(el('h2', '', `② 色版（${state.plates.length}/${MAX_PLATES}）`));
  const printedIds = new Set(state.prints.map((e) => e.plateId));

  if (!state.locked) {
    const addRow = el('div', 'bar');
    const sel = el('select');
    for (const c of INK_COLORS) sel.append(new Option(c.name, c.id));
    sel.value = ui.draftColor;
    sel.addEventListener('change', () => { ui.draftColor = sel.value; });
    const dry = el('input');
    dry.type = 'number';
    dry.min = '0';
    dry.step = '1';
    dry.value = ui.draftDrySeconds;
    dry.title = '该版干燥秒数';
    dry.addEventListener('input', () => { ui.draftDrySeconds = dry.value; });
    const addBtn = el('button', '', '添加色版');
    addBtn.disabled = state.plates.length >= MAX_PLATES;
    addBtn.addEventListener('click', () => {
      const id = state.plates.reduce((m, pl) => Math.max(m, pl.id), 0) + 1;
      const drySeconds = Math.max(0, Math.floor(Number(ui.draftDrySeconds) || 0));
      state.plates.push({ id, color: ui.draftColor, cells: [], drySeconds });
      ui.currentPlateId = id;
      render();
    });
    addRow.append(el('label', '', '墨色'), sel, el('label', '', '干燥秒'), dry, addBtn);
    p.append(addRow);
  }

  const list = el('div', 'platelist');
  for (const pl of state.plates) {
    const item = el('div', 'plateitem' + (pl.id === ui.currentPlateId ? ' current' : '') + (printedIds.has(pl.id) ? ' printed' : ''));
    item.append(dot(pl.color));
    const label = el('span', 'grow', `版${pl.id} · ${colorName(pl.color)} · ${pl.cells.length}格 · 干${drySecondsOf(pl)}秒`);
    item.append(label);
    if (printedIds.has(pl.id)) item.append(el('span', 'badge', '已印'));
    if (!state.locked) {
      const colorSel = el('select');
      for (const c of INK_COLORS) colorSel.append(new Option(c.name, c.id));
      colorSel.value = pl.color;
      colorSel.addEventListener('change', () => { pl.color = colorSel.value; render(); });
      const dry = el('input');
      dry.type = 'number';
      dry.min = '0';
      dry.step = '1';
      dry.value = String(drySecondsOf(pl));
      dry.title = '该版干燥秒数';
      dry.addEventListener('input', () => {
        pl.drySeconds = Math.max(0, Math.floor(Number(dry.value) || 0));
      });
      const editBtn = el('button', '', '落墨格');
      editBtn.addEventListener('click', () => { ui.currentPlateId = pl.id; render(); });
      const delBtn = el('button', 'warn', '删');
      delBtn.addEventListener('click', () => {
        state.plates = state.plates.filter((x) => x.id !== pl.id);
        if (ui.currentPlateId === pl.id) ui.currentPlateId = null;
        render();
      });
      item.append(colorSel, el('label', '', '干燥秒'), dry, editBtn, delBtn);
    }
    list.append(item);
  }
  if (state.plates.length === 0) list.append(el('div', 'hint', '还没有色版。'));
  p.append(list);

  const cur = state.plates.find((pl) => pl.id === ui.currentPlateId);
  if (!state.locked && cur) {
    p.append(el('div', 'hint', `点击格子填/消版${cur.id}（${colorName(cur.color)}）的预计落墨格：`));
    const set = new Set(cur.cells);
    p.append(buildGrid(state.rows, state.cols, {
      colorOf: (r, c) => (set.has(keyOf(r, c)) ? cur.color : null),
      onClick: (r, c) => {
        const k = keyOf(r, c);
        if (set.has(k)) set.delete(k); else set.add(k);
        cur.cells = sortCells(set);
        render();
      },
    }));
  }
  return p;
}

function printPanel(d: Derived): HTMLElement {
  const p = el('section', 'panel');
  p.append(el('h2', '', '③ 实印登记'));
  if (!state.locked) {
    p.append(el('div', 'hint', '开印后在此按顺序登记实印，并填写距开印的整秒数。'));
    return p;
  }

  const sec = nowSec();
  const correcting = ui.correctingIndex !== null ? state.prints[ui.correctingIndex] : null;
  const editorPlate = state.plates.find((pl) => pl.id === ui.editorPlateId) ?? null;

  if (correcting && ui.correctingIndex !== null) {
    p.append(el('div', 'hint', `更正第${ui.correctingIndex + 1}次实印（版${correcting.plateId}）的落墨格与时间：`));
  } else {
    const row = el('div', 'bar');
    const sel = el('select');
    sel.append(new Option('选择余下色版…', ''));
    for (const pl of d.remaining) sel.append(new Option(`版${pl.id} · ${colorName(pl.color)}`, String(pl.id)));
    sel.value = ui.editorPlateId !== null && d.remaining.some((pl) => pl.id === ui.editorPlateId) ? String(ui.editorPlateId) : '';
    sel.addEventListener('change', () => {
      const pl = state.plates.find((x) => x.id === Number(sel.value));
      ui.editorPlateId = pl ? pl.id : null;
      ui.editorCells = new Set(pl ? pl.cells : []);
      ui.editorAtSec = pl ? String(sec) : '';
      render();
    });
    row.append(el('label', '', '版号'), sel);
    p.append(row);
    if (d.remaining.length === 0) p.append(el('div', 'hint', '色版已全部印过（每版最多一次）。'));
    else if (editorPlate) p.append(el('div', 'hint', `默认带入版${editorPlate.id}的预计落墨格与当前第${sec}秒，可按实印情况增删后登记：`));
  }

  if (editorPlate) {
    p.append(buildGrid(state.rows, state.cols, {
      colorOf: (r, c) => (ui.editorCells.has(keyOf(r, c)) ? editorPlate.color : null),
      onClick: (r, c) => {
        const k = keyOf(r, c);
        if (ui.editorCells.has(k)) ui.editorCells.delete(k); else ui.editorCells.add(k);
        render();
      },
    }));
    const row = el('div', 'bar');
    row.style.marginTop = '8px';
    const timeIn = el('input');
    timeIn.type = 'number';
    timeIn.min = '0';
    timeIn.max = String(sec);
    timeIn.step = '1';
    timeIn.value = ui.editorAtSec;
    timeIn.addEventListener('input', () => { ui.editorAtSec = timeIn.value; });
    row.append(el('label', '', '距开印整秒'), timeIn, el('span', 'hint', `开印至当前：0–${sec}秒`));

    const timeError = (value: string, index: number | null): string | null => {
      const n = Number(value);
      if (value.trim() === '' || Number.isNaN(n)) return '请填写距开印的整秒数。';
      const prev = index !== null && index > 0 ? atSecOf(state.prints[index - 1]) : null;
      const next = index !== null && index + 1 < state.prints.length ? atSecOf(state.prints[index + 1]) : null;
      return validatePrintTime(n, nowSec(), prev, next); // 用点击时的实际秒数校验
    };

    if (correcting && ui.correctingIndex !== null) {
      const save = el('button', 'primary', '保存更正');
      save.addEventListener('click', () => {
        const err = timeError(ui.editorAtSec, ui.correctingIndex);
        if (err) { ui.message = err; render(); return; }
        // 填错时保留原记录：只有校验通过才写回
        state.prints[ui.correctingIndex!].cells = sortCells(ui.editorCells);
        state.prints[ui.correctingIndex!].atSec = Math.floor(Number(ui.editorAtSec));
        ui.correctingIndex = null;
        ui.editorPlateId = null;
        ui.editorCells = new Set();
        ui.editorAtSec = '';
        ui.message = '更正已保存：纸面、早印格与余版等候时间一起重核。';
        render();
      });
      const cancel = el('button', '', '取消');
      cancel.addEventListener('click', () => {
        ui.correctingIndex = null;
        ui.editorPlateId = null;
        ui.editorCells = new Set();
        ui.editorAtSec = '';
        render();
      });
      row.append(save, cancel);
    } else {
      const commit = el('button', 'primary', `登记实印（版${editorPlate.id}，${ui.editorCells.size}格）`);
      commit.addEventListener('click', () => {
        const err = timeError(ui.editorAtSec, state.prints.length);
        if (err) { ui.message = err; render(); return; }
        state.prints.push({
          plateId: editorPlate.id,
          cells: sortCells(ui.editorCells),
          atSec: Math.floor(Number(ui.editorAtSec)),
        });
        ui.editorPlateId = null;
        ui.editorCells = new Set();
        ui.editorAtSec = '';
        ui.message = '实印已登记，早印格与余版等候时间已重算。';
        render();
      });
      row.append(commit);
    }
    p.append(row);
    if (ui.message) p.append(el('div', 'hint msg', ui.message));
  }

  const earlyByPrint = new Map<number, string[]>();
  for (const m of d.earlyMarks) {
    const list = earlyByPrint.get(m.printIndex) ?? [];
    list.push(m.cell);
    earlyByPrint.set(m.printIndex, list);
  }

  const log = el('ul', 'printlog');
  state.prints.forEach((ev, i) => {
    const pl = state.plates.find((x) => x.id === ev.plateId);
    const li = el('li');
    li.append(dot(pl?.color ?? null));
    const mis = d.misCover.find((m) => m.printIndex === i);
    const at = atSecOf(ev);
    const head = el('span', 'grow', `第${i + 1}次 · 版${ev.plateId}（${colorName(pl?.color ?? null)}） · 第${at}秒（${clockAt(state.startedAtMs, at)}） · ${ev.cells.length}格`);
    li.append(head);
    if (mis) li.append(el('span', 'bad', `误盖${mis.cells.length}格`));
    const early = earlyByPrint.get(i);
    if (early) li.append(el('span', 'early', `早印${early.length}格`));
    const editBtn = el('button', '', '更正落墨格与时间');
    editBtn.addEventListener('click', () => {
      ui.correctingIndex = i;
      ui.editorPlateId = ev.plateId;
      ui.editorCells = new Set(ev.cells);
      ui.editorAtSec = String(atSecOf(ev));
      ui.signMode = false;
      ui.message = '';
      render();
    });
    li.append(editBtn);
    log.append(li);
  });
  if (state.prints.length === 0) log.append(el('div', 'hint', '尚无实印记录。'));
  p.append(el('h2', '', '实印记录'), log);
  return p;
}

function paperPanel(d: ReturnType<typeof derive>): HTMLElement {
  const p = el('section', 'panel');
  p.append(el('h2', '', '④ 纸面与签样'));
  if (!state.locked) {
    p.append(el('div', 'hint', '开印后显示纸面。'));
    return p;
  }
  const signed = new Set(state.signed);
  const bad = new Set(d.signMismatch);
  const earlyCells = new Set(d.earlyMarks.map((m) => m.cell));
  p.append(buildGrid(state.rows, state.cols, {
    colorOf: (r, c) => d.paper[r][c],
    classOf: (r, c) => {
      const k = keyOf(r, c);
      const cls: string[] = [];
      if (bad.has(k)) cls.push('signbad');
      else if (signed.has(k)) cls.push('signed');
      if (d.misCoverCells.has(k)) cls.push('miscover');
      if (earlyCells.has(k)) cls.push('early');
      if (ui.pendingSign.has(k)) cls.push('pending');
      return cls.join(' ');
    },
    tagOf: (r, c) => {
      const k = keyOf(r, c);
      if (bad.has(k)) return '✗';
      if (d.misCoverCells.has(k)) return '⚠';
      if (signed.has(k)) return '✓';
      if (earlyCells.has(k)) return '早';
      return '';
    },
    titleOf: (r, c) => {
      const k = keyOf(r, c);
      const stack = d.layers[k] ?? [];
      if (stack.length === 0) return cellLabel(k);
      const marks = d.earlyMarks.filter((m) => m.cell === k);
      const wet = d.wetEarlyCells.has(k) ? '（旧墨仍未干）' : '（旧墨已干，标记仍可查）';
      const detail = stack
        .map((l) => `第${l.printIndex + 1}次 版${l.plateId} ${colorName(l.color)} @第${l.atSec}秒 干于第${l.dryAtSec}秒`)
        .join('；');
      return `${cellLabel(k)} 墨层：${detail}${marks.length > 0 ? `；早印${wet}` : ''}`;
    },
    onClick: ui.signMode
      ? (r, c) => {
          const k = keyOf(r, c);
          if (signed.has(k)) {
            state.signed = state.signed.filter((x) => x !== k);
            ui.message = `已撤销${cellLabel(k)}的签样。`;
          } else if (ui.pendingSign.has(k)) {
            ui.pendingSign.delete(k);
          } else if (d.paper[r][c] === null) {
            ui.message = `${cellLabel(k)}尚未着墨，不能签样。`;
          } else if (d.paper[r][c] !== state.target[r][c]) {
            ui.message = `${cellLabel(k)}现为${colorName(d.paper[r][c])}，与色稿${colorName(state.target[r][c])}不符，不能签样。`;
          } else {
            ui.pendingSign.add(k);
          }
          render();
        }
      : undefined,
  }));

  const row = el('div', 'bar');
  row.style.marginTop = '8px';
  const toggle = el('button', ui.signMode ? 'active' : '', ui.signMode ? '退出圈选' : '圈选签样');
  toggle.addEventListener('click', () => {
    ui.signMode = !ui.signMode;
    ui.pendingSign.clear();
    ui.correctingIndex = null;
    ui.editorPlateId = null;
    ui.editorCells = new Set();
    render();
  });
  const confirm = el('button', 'primary', `确认签样（${ui.pendingSign.size}格）`);
  confirm.disabled = !ui.signMode || ui.pendingSign.size === 0;
  confirm.addEventListener('click', () => {
    const ok: CellKey[] = [];
    const dropped: CellKey[] = [];
    for (const k of ui.pendingSign) {
      const [r, c] = [Number(k.split(',')[0]), Number(k.split(',')[1])];
      if (d.paper[r][c] !== null && d.paper[r][c] === state.target[r][c]) ok.push(k);
      else dropped.push(k);
    }
    state.signed = sortCells(new Set([...state.signed, ...ok]));
    ui.pendingSign.clear();
    ui.message = dropped.length > 0 ? `已签样${ok.length}格；${dropped.map(cellLabel).join('、')}已不符，未签。` : `已签样${ok.length}格。`;
    render();
  });
  const clear = el('button', 'warn', '撤销全部签样');
  clear.disabled = state.signed.length === 0;
  clear.addEventListener('click', () => {
    state.signed = [];
    ui.pendingSign.clear();
    ui.message = '已撤销全部签样。';
    render();
  });
  row.append(toggle, confirm, clear);
  p.append(row);
  if (ui.signMode) p.append(el('div', 'hint', '圈选模式：点击「已着墨且与色稿相符」的格加入签样；点击已签样格可单独撤销。'));
  if (ui.message) p.append(el('div', 'hint msg', ui.message));

  const legend = el('div', 'legend');
  legend.append(
    el('span', '', '✓ 签样格'),
    el('span', '', '⚠ 误盖格（实印超出预计落墨格，颜色相同也算）'),
    el('span', '', '早 早印格（本次实印时旧墨没干）'),
    el('span', '', '✗ 签样色不符'),
  );
  // 早印明细：等干后仍可查
  if (d.earlyMarks.length > 0) {
    const ul = el('ul', 'earlylist');
    for (const m of d.earlyMarks) {
      const wet = m.stillWetLayers.some((l) => l.dryAtSec > nowSec());
      const under = m.wetLayers.map((l) => `版${l.plateId}${colorName(l.color)}（第${l.atSec}秒落墨，第${l.dryAtSec}秒干）`).join('、');
      ul.append(
        el(
          'li',
          wet ? 'wet' : '',
          `${cellLabel(m.cell)} 第${m.printIndex + 1}次实印（版${m.plateId}）压过未干墨：${under}；${wet ? `最晚第${m.driesAtSec}秒才全干` : `旧墨已于第${m.driesAtSec}秒干透，标记仍可查`}`,
        ),
      );
    }
    p.append(el('h2', '', `早印明细（${d.earlyMarks.length}格）`), ul);
  }
  p.append(legend);
  return p;
}

function waitingPanel(d: Derived): HTMLElement {
  const p = el('section', 'panel');
  p.append(el('h2', '', '⑤ 余版等候（干燥计时）'));
  if (!state.locked) {
    p.append(el('div', 'hint', '开印后按预计落墨格给出最早可印时刻。'));
    return p;
  }
  if (d.remaining.length === 0) {
    p.append(el('div', 'hint', '没有余下色版。'));
    return p;
  }
  const nowMs = Date.now();
  // 选中一块余版看它的等候时间；选中版有编辑时自动换到仍余下的版。
  let selId = ui.waitingPlateId;
  if (selId === null || !d.remaining.some((pl) => pl.id === selId)) selId = d.remaining[0].id;
  const sel = el('select');
  for (const pl of d.remaining) sel.append(new Option(`版${pl.id} · ${colorName(pl.color)} · 干${drySecondsOf(pl)}秒`, String(pl.id)));
  sel.value = String(selId);
  sel.addEventListener('change', () => { ui.waitingPlateId = Number(sel.value); render(); });
  const picker = el('div', 'bar');
  picker.append(el('label', '', '选中余版'), sel);
  p.append(picker);

  const plate = d.remaining.find((pl) => pl.id === selId)!;
  const ready = plateReadiness(plate, d.layers, state.startedAtMs, nowMs);
  const readyClock = clockAt(state.startedAtMs, ready.readyAtSec);
  const box = el('div', 'wait' + (ready.remainSec > 0 ? ' cooling' : ' ready'));
  if (ready.remainSec > 0) {
    box.append(
      el('div', '', `版${plate.id} 最早可印：第${ready.readyAtSec}秒（${readyClock}）`),
      el('div', 'countdown', `还需等 ${ready.remainSec} 秒`),
    );
  } else {
    box.append(el('div', '', `版${plate.id} 现在即可印（预计格最早可印：第${ready.readyAtSec}秒，${readyClock}）`));
  }
  p.append(box);

  const ul = el('ul', 'waitcells');
  for (const c of ready.cells) {
    ul.append(
      el(
        'li',
        c.remainSec > 0 ? 'wet' : '',
        `${cellLabel(c.cell)} 顶层${c.topColor ? colorName(c.topColor) : '空白（无需等干）'} · 第${c.readyAtSec}秒可落墨${c.remainSec > 0 ? ` · 还差${c.remainSec}秒` : ''}`,
      ),
    );
  }
  p.append(ul);
  p.append(el('div', 'hint', '等待时仍可编辑：登记实印、更正落墨格或时间都会立即重算等候。'));
  return p;
}

function planPanel(d: Derived): HTMLElement {
  const p = el('section', 'panel');
  p.append(el('h2', '', '⑥ 补印顺序（余下色版）'));
  if (!state.locked) {
    p.append(el('div', 'hint', '开印后自动推演。'));
    return p;
  }
  if (d.withdrawn) {
    p.append(el('div', 'plan withdrawn', '补印顺序已撤下，请先处理下列问题：'));
  } else if (d.plan && d.plan.length === 0) {
    p.append(el('div', 'plan done', '纸面已印成色稿，无需补印。'));
  } else if (d.plan) {
    p.append(el('div', 'plan', `最短补印顺序：${d.plan.map((id) => `版${id}`).join(' → ')}（共${d.plan.length}版，不盖住签样格）`));
  }
  if (d.reasons.length > 0) {
    const ul = el('ul', 'reasons');
    for (const r of d.reasons) ul.append(el('li', '', r));
    p.append(ul);
  }
  return p;
}

// ---------- 渲染 ----------

function render(): void {
  const app = document.getElementById('app')!;
  if (!app) return;
  syncTimer();
  const d = derive(state); // 实印、时间或签样有任何改动，渲染时全部重算
  app.replaceChildren();
  app.append(el('h1', '', '试印补印工作台'));
  app.append(
    el('div', 'sub', '录入色稿与色版（含干燥秒数）→ 开印计时 → 按序登记实印（可更正落墨格与时间）→ 圈选签样 → 看早印格与余版等候，再查最短补印顺序。'),
  );
  app.append(toolbarPanel(d));
  const cols = el('div', 'cols');
  const left = el('div');
  left.append(targetPanel(), platesPanel());
  const right = el('div');
  right.append(printPanel(d), paperPanel(d), waitingPanel(d), planPanel(d));
  cols.append(left, right);
  app.append(cols);
}

render();
