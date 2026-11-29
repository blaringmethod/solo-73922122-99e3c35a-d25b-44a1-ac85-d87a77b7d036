import { keyOf, newState, paperAfter, type State } from './model';

/**
 * 可试用样稿：5×5 色稿，3 块色版。
 * 按 版1(红) → 版2(蓝) → 版3(黄) 顺序以预计落墨格叠印即印成色稿。
 * 色稿本身由该叠印结果生成，保证自洽。
 */
export function buildSample(): State {
  const rows = 5;
  const cols = 5;
  const plates = [
    {
      id: 1,
      color: 'red',
      drySeconds: 30,
      cells: [
        keyOf(0, 0), keyOf(0, 1), keyOf(0, 2),
        keyOf(1, 0), keyOf(1, 1), keyOf(1, 2),
        keyOf(2, 0), keyOf(2, 1), keyOf(2, 2),
      ],
    },
    {
      id: 2,
      color: 'blue',
      drySeconds: 45,
      cells: [
        keyOf(1, 1), keyOf(1, 2), keyOf(1, 3),
        keyOf(2, 1), keyOf(2, 2), keyOf(2, 3),
      ],
    },
    {
      id: 3,
      color: 'yellow',
      drySeconds: 20,
      cells: [keyOf(2, 2), keyOf(3, 2)],
    },
  ];
  const expectedPrints = plates.map((p) => ({ plateId: p.id, cells: p.cells }));
  const state = newState(rows, cols);
  state.plates = plates;
  state.target = paperAfter(rows, cols, plates, expectedPrints);
  return state;
}
