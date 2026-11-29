import { describe, expect, it } from 'vitest';
import {
  derive,
  keyOf,
  newState,
  remainingPlates,
  solveShortest,
  type State,
} from './model';
import { buildSample } from './sample';

function printAllExpected(s: State, plateIds: number[]): void {
  for (const id of plateIds) {
    const p = s.plates.find((x) => x.id === id)!;
    s.prints.push({ plateId: id, cells: [...p.cells] });
  }
}

describe('样稿与基本叠印', () => {
  it('按 版1→版2→版3 以预计落墨格实印即印成色稿，无需补印', () => {
    const s = buildSample();
    s.locked = true;
    printAllExpected(s, [1, 2, 3]);
    const d = derive(s);
    expect(d.solved).toBe(true);
    expect(d.plan).toEqual([]);
    expect(d.misCover).toHaveLength(0);
    expect(d.withdrawn).toBe(false);
  });

  it('只印版1、版2 时，最短补印顺序为 [版3]', () => {
    const s = buildSample();
    s.locked = true;
    printAllExpected(s, [1, 2]);
    const d = derive(s);
    expect(d.solved).toBe(false);
    expect(d.plan).toEqual([3]);
  });

  it('每版最多印一次：已印版不在余下色版中', () => {
    const s = buildSample();
    s.locked = true;
    printAllExpected(s, [1]);
    expect(remainingPlates(s.plates, s.prints).map((p) => p.id)).toEqual([2, 3]);
  });
});

describe('误盖与更正', () => {
  it('实印超出预计落墨格即标误盖并撤下补印顺序，即使颜色碰巧与色稿相同', () => {
    // 1×2，色稿全红；版1 红 预计只印 (1行,1列)，实印却盖住两格
    const s = newState(1, 2);
    s.target = [['red', 'red']];
    s.plates = [
      { id: 1, color: 'red', cells: [keyOf(0, 0)] },
      { id: 2, color: 'red', cells: [keyOf(0, 1)] },
    ];
    s.locked = true;
    s.prints.push({ plateId: 1, cells: [keyOf(0, 0), keyOf(0, 1)] });
    const d = derive(s);
    expect(d.solved).toBe(true); // 纸面碰巧与色稿一致
    expect(d.misCoverCells.has(keyOf(0, 1))).toBe(true); // 仍标误盖
    expect(d.withdrawn).toBe(true);
    expect(d.plan).toBeNull();
    expect(d.reasons.join('')).toContain('误盖');
  });

  it('更正落墨格后误盖消失，补印顺序恢复', () => {
    const s = buildSample();
    s.locked = true;
    printAllExpected(s, [1]);
    s.prints.push({ plateId: 2, cells: [...s.plates[1].cells, keyOf(0, 4)] }); // 版2 多盖一格
    let d = derive(s);
    expect(d.misCoverCells.has(keyOf(0, 4))).toBe(true);
    expect(d.withdrawn).toBe(true);
    // 更正第 2 次实印的落墨格
    s.prints[1].cells = [...s.plates[1].cells];
    d = derive(s);
    expect(d.misCover).toHaveLength(0);
    expect(d.withdrawn).toBe(false);
    expect(d.plan).toEqual([3]);
  });
});

describe('签样', () => {
  it('补印不得盖住签样格：含签样格的版被跳过', () => {
    // 1×2，色稿全红；版1 一版可印成但会盖住 (1行,2列)
    const s = newState(1, 2);
    s.target = [['red', 'red']];
    s.plates = [
      { id: 1, color: 'red', cells: [keyOf(0, 0), keyOf(0, 1)] },
      { id: 2, color: 'red', cells: [keyOf(0, 0)] },
      { id: 3, color: 'red', cells: [keyOf(0, 1)] },
    ];
    s.locked = true;
    // 无签样时最短是 [版1]
    let d = derive(s);
    expect(d.plan).toEqual([1]);
    // 实印版3 后签样 (1行,2列)，则版1 不可用，只能 [版2]
    s.prints.push({ plateId: 3, cells: [keyOf(0, 1)] });
    s.signed = [keyOf(0, 1)];
    d = derive(s);
    expect(d.plan).toEqual([2]);
  });

  it('签样后实印更正导致签样格与色稿不符：标出该格并撤下补印顺序', () => {
    const s = buildSample();
    s.locked = true;
    printAllExpected(s, [1, 2]);
    s.signed = [keyOf(1, 1)]; // 现为蓝，与色稿一致
    let d = derive(s);
    expect(d.signMismatch).toHaveLength(0);
    expect(d.plan).toEqual([3]);
    // 更正版2 落墨格，去掉 (2行,2列) → 该格只剩版1 的红
    s.prints[1].cells = s.plates[1].cells.filter((k) => k !== keyOf(1, 1));
    d = derive(s);
    expect(d.signMismatch).toEqual([keyOf(1, 1)]);
    expect(d.withdrawn).toBe(true);
    expect(d.plan).toBeNull();
    expect(d.reasons.join('')).toContain('签样');
  });

  it('撤销签样后恢复推演', () => {
    // 同「补印不得盖住签样格」场景：签样时只能 [版2]，撤销后最短为 [版1]
    const s = newState(1, 2);
    s.target = [['red', 'red']];
    s.plates = [
      { id: 1, color: 'red', cells: [keyOf(0, 0), keyOf(0, 1)] },
      { id: 2, color: 'red', cells: [keyOf(0, 0)] },
      { id: 3, color: 'red', cells: [keyOf(0, 1)] },
    ];
    s.locked = true;
    s.prints.push({ plateId: 3, cells: [keyOf(0, 1)] });
    s.signed = [keyOf(0, 1)];
    let d = derive(s);
    expect(d.plan).toEqual([2]);
    s.signed = [];
    d = derive(s);
    expect(d.plan).toEqual([1]);
  });

  it('更正实印后若余下色版补不回来：无解并说明（已印过的版不能再用）', () => {
    const s = buildSample();
    s.locked = true;
    printAllExpected(s, [1, 2]);
    // 更正版2 落墨格，去掉 (2行,2列) → 该格只剩版1 的红，而版2 已印过不能再印
    s.prints[1].cells = s.plates[1].cells.filter((k) => k !== keyOf(1, 1));
    const d = derive(s);
    expect(d.plan).toBeNull();
    expect(d.withdrawn).toBe(true);
    expect(d.reasons.join('')).toContain('需补蓝');
  });
});

describe('无解', () => {
  it('余下色版没有所需墨色：无解并说明', () => {
    const s = newState(1, 1);
    s.target = [['red']];
    s.plates = [{ id: 1, color: 'blue', cells: [keyOf(0, 0)] }];
    s.locked = true;
    s.prints.push({ plateId: 1, cells: [keyOf(0, 0)] }); // 按预计实印，无误盖
    const d = derive(s);
    expect(d.misCover).toHaveLength(0);
    expect(d.plan).toBeNull();
    expect(d.withdrawn).toBe(true);
    expect(d.reasons.join('')).toContain('需补红');
  });

  it('色稿留白格已着墨：墨盖不掉，无解并说明', () => {
    const s = newState(1, 1);
    s.target = [[null]];
    s.plates = [{ id: 1, color: 'red', cells: [keyOf(0, 0)] }];
    s.locked = true;
    s.prints.push({ plateId: 1, cells: [keyOf(0, 0)] });
    const d = derive(s);
    expect(d.plan).toBeNull();
    expect(d.reasons.join('')).toContain('留白');
  });

  it('唯一能补的版会盖住签样格：无解并说明', () => {
    const s = newState(1, 2);
    s.target = [['red', 'blue']];
    s.plates = [
      { id: 1, color: 'red', cells: [keyOf(0, 0), keyOf(0, 1)] },
      { id: 2, color: 'blue', cells: [keyOf(0, 1)] },
    ];
    s.locked = true;
    s.prints.push({ plateId: 2, cells: [keyOf(0, 1)] });
    s.signed = [keyOf(0, 1)];
    const d = derive(s);
    expect(d.plan).toBeNull();
    expect(d.reasons.join('')).toContain('签样');
  });
});

describe('求解器', () => {
  it('已印成时返回空序列', () => {
    const s = buildSample();
    printAllExpected(s, [1, 2, 3]);
    expect(solveShortest(s.rows, s.cols, derive(s).paper, s.target, [], new Set())).toEqual([]);
  });

  it('BFS 给出最短顺序（1 版可解时不给 2 版方案）', () => {
    const s = newState(1, 2);
    s.target = [['red', 'blue']];
    s.plates = [
      { id: 1, color: 'red', cells: [keyOf(0, 0)] },
      { id: 2, color: 'blue', cells: [keyOf(0, 1)] },
      { id: 3, color: 'red', cells: [keyOf(0, 0), keyOf(0, 1)] }, // 会盖住蓝，不能先用
    ];
    s.locked = true;
    const d = derive(s);
    expect(d.plan).toEqual([1, 2]);
  });
});
