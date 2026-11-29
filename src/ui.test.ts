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

const BASE = 1_000_000;

/** 冻结网页时钟（含秒表），让「开印时刻」与「当前时刻」可控。 */
function setNow(ms: number): void {
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(ms);
}

async function boot(): Promise<void> {
  document.body.innerHTML = '<div id="app"></div>';
  setNow(BASE); // 开印前就冻结，开印时刻才可控
  await import('./main'); // 模块加载即渲染
}

/** 把页面上「距开印整秒」输入改成指定秒数再提交。 */
function setTime(root: HTMLElement, sec: number): void {
  const input = [...root.querySelectorAll<HTMLInputElement>('input[type="number"]')].find((x) =>
    x.parentElement?.textContent?.includes('距开印'),
  );
  if (!input) throw new Error('找不到「距开印」输入');
  input.value = String(sec);
  input.dispatchEvent(new Event('input'));
}

beforeEach(() => {
  vi.useRealTimers();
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
    setTime(print(), 0);
    btn(print(), '登记实印').click();

    // 登记版2（第 1 秒，此时版1 红墨 30 秒未干），并多盖一格 (1行,5列) 制造误盖
    setNow(BASE + 1_000);
    sel = print().querySelector('select')!;
    sel.value = '2';
    sel.dispatchEvent(new Event('change'));
    clickCell(print(), 0, 4);
    setTime(print(), 1);
    btn(print(), '登记实印').click();

    // 误盖已标出，补印顺序撤下并说明原因
    const paper = panel('④ 纸面与签样');
    expect(cells(paper)[4].className).toContain('miscover');
    expect(cells(paper)[4].textContent).toContain('⚠');
    expect(panel('⑥ 补印顺序').textContent).toContain('补印顺序已撤下');
    expect(panel('⑥ 补印顺序').textContent).toContain('误盖1格');
    expect(panel('③ 实印登记').textContent).toContain('误盖1格');

    // 更正第 2 次实印：去掉 (1行,5列)
    setNow(BASE + 2_000);
    const editBtns = [...print().querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      b.textContent?.includes('更正落墨格'),
    );
    expect(editBtns).toHaveLength(2);
    editBtns[1].click();
    clickCell(print(), 0, 4);
    btn(print(), '保存更正').click();

    // 误盖消失，补印顺序恢复为 版3
    expect(panel('④ 纸面与签样').querySelector('.miscover')).toBeNull();
    expect(panel('⑥ 补印顺序').textContent).toContain('最短补印顺序：版3');
  });

  it('签样 → 不符格拒签 → 更正导致签样色不符 → 撤下并标出', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();

    const print = () => panel('③ 实印登记');
    for (const [i, id] of ['1', '2'].entries()) {
      setNow(BASE + i * 1_000);
      const sel = print().querySelector('select')!;
      sel.value = id;
      sel.dispatchEvent(new Event('change'));
      setTime(print(), i);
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
    expect(cells(paper())[6].className).toContain('early'); // 版2 第1秒压过未干的红
    // 签样不影响补印：仍是 版3
    expect(panel('⑥ 补印顺序').textContent).toContain('最短补印顺序：版3');

    // 更正版2 落墨格，去掉 (2行,2列) → 签样格只剩版1 的红 → 签样色不符
    setNow(BASE + 2_000);
    const editBtns = [...print().querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      b.textContent?.includes('更正落墨格'),
    );
    editBtns[1].click();
    clickCell(print(), 1, 1);
    setTime(print(), 1);
    btn(print(), '保存更正').click();
    expect(cells(paper())[6].className).toContain('signbad');
    expect(cells(paper())[6].textContent).toContain('✗');
    expect(panel('⑥ 补印顺序').textContent).toContain('补印顺序已撤下');
    expect(panel('⑥ 补印顺序').textContent).toContain('签样格(2行,2列)现为红，与色稿蓝不符');

    // 撤销签样后重算：版2 已印过不能再印，余下色版补不回 → 无解并说明
    btn(paper(), '撤销全部签样').click();
    expect(cells(paper())[6].className).not.toContain('signbad');
    expect(panel('⑥ 补印顺序').textContent).toContain('补印顺序已撤下');
    expect(panel('⑥ 补印顺序').textContent).toContain('需补蓝');
  });

  it('按预计格印完全部色版：纸面印成色稿，无需补印', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();
    const print = () => panel('③ 实印登记');
    for (const [i, id] of ['1', '2', '3'].entries()) {
      setNow(BASE + i * 1_000);
      const sel = print().querySelector('select')!;
      sel.value = id;
      sel.dispatchEvent(new Event('change'));
      setTime(print(), i);
      btn(print(), '登记实印').click();
    }
    expect(panel('⑥ 补印顺序').textContent).toContain('无需补印');
    expect(panel('③ 实印登记').textContent).toContain('色版已全部印过');
  });
});

describe('早印与余版等候', () => {
  it('早印格标出、余版倒计时、更正推迟可印时刻并重核早印', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();

    const print = () => panel('③ 实印登记');
    // 版1 第 0 秒印（红，干 30 秒）
    let sel = print().querySelector('select')!;
    sel.value = '1';
    sel.dispatchEvent(new Event('change'));
    setTime(print(), 0);
    btn(print(), '登记实印').click();

    // 第 5 秒登记版2：压过未干红墨 → 早印；余版3 的预计格 (3行,3列) 被版2 蓝盖住，需等 5+45 秒
    setNow(BASE + 5_000);
    sel = print().querySelector('select')!;
    sel.value = '2';
    sel.dispatchEvent(new Event('change'));
    setTime(print(), 5);
    btn(print(), '登记实印').click();

    const paper = () => panel('④ 纸面与签样');
    // (2行,2列) 由版1 红 → 版2 蓝，版1 当时未干：早印
    expect(cells(paper())[6].className).toContain('early');
    expect(cells(paper())[6].textContent).toContain('早');
    // 等干后标记仍可查
    setNow(BASE + 120_000);
    vi.advanceTimersByTime(1_000);
    expect(cells(paper())[6].className).toContain('early');
    expect(panel('④ 纸面与签样').textContent).toContain('旧墨已于第30秒干透，标记仍可查');

    // 余版3：预计格 (3行,3列) 顶层蓝在第 50 秒干透；现在第 120 秒，已可印
    const wait = () => panel('⑤ 余版等候');
    const selWait = wait().querySelector('select')!;
    selWait.value = '3';
    selWait.dispatchEvent(new Event('change'));
    expect(wait().textContent).toContain('现在即可印');
    expect(wait().textContent).toContain('第50秒');

    // 回到第 60 秒（仍早于第 50 秒？不，60>50）——改到第 5 秒后看倒计时
    setNow(BASE + 5_000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(wait().textContent).toContain('还需等 45 秒');
    expect(wait().textContent).toContain('最早可印：第50秒');
  });

  it('更正把实印时间推迟后，余版可印时刻同步推迟，即使旧倒数已到点', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();

    const print = () => panel('③ 实印登记');
    let sel = print().querySelector('select')!;
    sel.value = '1';
    sel.dispatchEvent(new Event('change'));
    setTime(print(), 0);
    btn(print(), '登记实印').click();
    setNow(BASE + 1_000);
    sel = print().querySelector('select')!;
    sel.value = '2';
    sel.dispatchEvent(new Event('change'));
    setTime(print(), 1);
    btn(print(), '登记实印').click();

    // 第 60 秒：版3 顶层蓝在第 1+45=46 秒已干，可印
    setNow(BASE + 60_000);
    vi.advanceTimersByTime(1_000);
    const wait = () => panel('⑤ 余版等候');
    const sw = wait().querySelector('select')!;
    sw.value = '3';
    sw.dispatchEvent(new Event('change'));
    expect(wait().textContent).toContain('现在即可印');

    // 更正第 2 次实印：时间改成第 40 秒 → 蓝 85 秒才干，余版又得等
    const editBtns = [...print().querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      b.textContent?.includes('更正落墨格'),
    );
    editBtns[1].click();
    setTime(print(), 40);
    btn(print(), '保存更正').click();

    expect(wait().textContent).toContain('最早可印：第85秒');
    expect(wait().textContent).toContain('还需等 24 秒');

    // 切回页签：按实际经过时间补算（时间跳到第 95 秒后触发 visibilitychange）
    setNow(BASE + 95_000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(wait().textContent).toContain('现在即可印');
  });

  it('时间填错（超出开印至当前、或递减）时不改原记录', async () => {
    await boot();
    btn(document, '载入样稿').click();
    btn(document, '开印').click();
    const print = () => panel('③ 实印登记');
    const sel = print().querySelector('select')!;
    sel.value = '1';
    sel.dispatchEvent(new Event('change'));
    setTime(print(), 0);
    btn(print(), '登记实印').click();

    setNow(BASE + 10_000);
    vi.advanceTimersByTime(1_000);
    const editBtns = [...print().querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      b.textContent?.includes('更正落墨格'),
    );
    editBtns[0].click();
    setTime(print(), 99); // 超过当前第 10 秒
    btn(print(), '保存更正').click();
    // 仍处更正模式，原记录时间未变
    expect(print().textContent).toContain('保存更正');
    expect(print().textContent).toContain('时间须在开印至当前');
    expect(print().textContent).toContain('第0秒');
  });
});
