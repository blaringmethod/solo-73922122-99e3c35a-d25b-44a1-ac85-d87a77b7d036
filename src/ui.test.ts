// @vitest-environment jsdom
// 网页试走：载入样稿 → 开印 → 登记实印（含误盖）→ 更正落墨格 → 签样 → 签样色不符。
import { beforeEach, describe, expect, it, vi } from 'vitest';

function panel(title: string): HTMLElement {
  const p = [...document.querySelectorAll<HTMLElement>('section.panel')].find((x) =>
    x.querySelector('h2')?.textContent?.includes(title),
  );
  if (!p) throw new Error(`找不到面板：${title}`);
  return p;
}

function btn(root: ParentNode, text: string): HTMLButtonElement {
  const b = [...root.querySelectorAll<HTMLButtonElement>('button')].find((x) =>
    x.textContent?.includes(text),
  );
  if (!b) throw new Error(`找不到按钮：${text}`);
  return b;
}

function cells(p: HTMLElement): HTMLButtonElement[] {
  return [...p.querySelectorAll<HTMLButtonElement>('.grid .cell')];
}

function clickCell(p: HTMLElement, r: number, c: number, cols = 5): void {
  cells(p)[r * cols + c].click();
}

async function boot(): Promise<void> {
  document.body.innerHTML = '<div id="app"></div>';
  await import('./main'); // 模块加载即渲染
}

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '';
});

describe('网页试走', () => {
  it('误盖 → 撤下补印顺序 → 更正落墨格 → 恢复补印顺序', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();

    const print = () => panel('③ 实印登记');
    // 登记版1（默认预计落墨格）
    let sel = print().querySelector('select')!;
    sel.value = '1';
    sel.dispatchEvent(new Event('change'));
    btn(print(), '登记实印').click();

    // 登记版2，并多盖一格 (1行,5列) 制造误盖
    sel = print().querySelector('select')!;
    sel.value = '2';
    sel.dispatchEvent(new Event('change'));
    clickCell(print(), 0, 4);
    btn(print(), '登记实印').click();

    // 误盖已标出，补印顺序撤下并说明原因
    const paper = panel('④ 纸面与签样');
    expect(cells(paper)[4].className).toContain('miscover');
    expect(cells(paper)[4].textContent).toContain('⚠');
    expect(panel('⑤ 补印顺序').textContent).toContain('补印顺序已撤下');
    expect(panel('⑤ 补印顺序').textContent).toContain('误盖1格');
    expect(panel('③ 实印登记').textContent).toContain('误盖1格');

    // 更正第 2 次实印：去掉 (1行,5列)
    const editBtns = [...print().querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      b.textContent?.includes('更正落墨格'),
    );
    expect(editBtns).toHaveLength(2);
    editBtns[1].click();
    clickCell(print(), 0, 4);
    btn(print(), '保存更正').click();

    // 误盖消失，补印顺序恢复为 版3
    expect(panel('④ 纸面与签样').querySelector('.miscover')).toBeNull();
    expect(panel('⑤ 补印顺序').textContent).toContain('最短补印顺序：版3');
  });

  it('签样 → 不符格拒签 → 更正导致签样色不符 → 撤下并标出', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();

    const print = () => panel('③ 实印登记');
    for (const id of ['1', '2']) {
      const sel = print().querySelector('select')!;
      sel.value = id;
      sel.dispatchEvent(new Event('change'));
      btn(print(), '登记实印').click();
    }

    const paper = () => panel('④ 纸面与签样');
    btn(paper(), '圈选签样').click();
    // (3行,3列) 现为蓝、色稿为黄：拒签并提示
    clickCell(paper(), 2, 2);
    expect(paper().textContent).toContain('与色稿黄不符，不能签样');
    // (2行,2列) 现为蓝、色稿为蓝：可签
    clickCell(paper(), 1, 1);
    expect(cells(paper())[6].className).toContain('pending');
    btn(paper(), '确认签样').click();
    expect(cells(paper())[6].className).toContain('signed');
    expect(cells(paper())[6].textContent).toContain('✓');
    // 签样不影响补印：仍是 版3
    expect(panel('⑤ 补印顺序').textContent).toContain('最短补印顺序：版3');

    // 更正版2 落墨格，去掉 (2行,2列) → 签样格只剩版1 的红 → 签样色不符
    const editBtns = [...print().querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      b.textContent?.includes('更正落墨格'),
    );
    editBtns[1].click();
    clickCell(print(), 1, 1);
    btn(print(), '保存更正').click();
    expect(cells(paper())[6].className).toContain('signbad');
    expect(cells(paper())[6].textContent).toContain('✗');
    expect(panel('⑤ 补印顺序').textContent).toContain('补印顺序已撤下');
    expect(panel('⑤ 补印顺序').textContent).toContain('签样格(2行,2列)现为红，与色稿蓝不符');

    // 撤销签样后重算：版2 已印过不能再印，余下色版补不回 → 无解并说明
    btn(paper(), '撤销全部签样').click();
    expect(cells(paper())[6].className).not.toContain('signbad');
    expect(panel('⑤ 补印顺序').textContent).toContain('补印顺序已撤下');
    expect(panel('⑤ 补印顺序').textContent).toContain('需补蓝');
  });

  it('按预计格印完全部色版：纸面印成色稿，无需补印', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();
    const print = () => panel('③ 实印登记');
    for (const id of ['1', '2', '3']) {
      const sel = print().querySelector('select')!;
      sel.value = id;
      sel.dispatchEvent(new Event('change'));
      btn(print(), '登记实印').click();
    }
    expect(panel('⑤ 补印顺序').textContent).toContain('无需补印');
    expect(panel('③ 实印登记').textContent).toContain('色版已全部印过');
  });
});
