// 无头浏览器冒烟检查：以 file:// 直接打开构建产物，模拟真实用户操作。
// 用法：npm run build && npm run check   （可用 CHROME=路径 指定浏览器）
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const url = new URL('../dist/index.html', import.meta.url).href;
const shots = fileURLToPath(new URL('../.shots/', import.meta.url));
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('页面异常：' + e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push('控制台错误：' + m.text()); });
page.on('dialog', (d) => d.accept('42'));

let failed = 0;
const check = async (name, f) => {
  try {
    const r = await f();
    if (r === false) throw new Error('结果不符合预期');
    console.log('  ✓ ' + name);
  } catch (e) {
    failed++;
    console.log('  ✗ ' + name + '：' + e.message.split('\n')[0]);
  }
};
const shot = (n) => page.screenshot({ path: shots + n + '.png' });
const menu = async (item) => { await page.locator('.menu summary').click(); await page.locator('.menu').getByText(item, { exact: true }).click(); };
const state = (f) => page.evaluate(f);
const tab = (t) => page.getByRole('tab', { name: t, exact: true }).click();
const code = (s) => page.evaluate((s) => { const v = window.tofuEditor.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: s } }); }, s);

console.log('浏览器检查 ' + url);
await page.goto(url);
await page.waitForTimeout(1200);
await check('首次打开自动运行示例', () => state(() => window.tofu.running && window.tofu.machine.frame > 20));
await check('帧率接近 60', async () => { await page.waitForTimeout(1500); const f = await state(() => window.tofu.fps); console.log('    帧率 ' + f); return f >= 50 && f <= 62; });
await check('键盘移动精灵', async () => {
  const x = () => state(() => window.tofu.machine.mem[0xc400]);
  const a = await x();
  await page.locator('.screen').click();
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(400);
  await page.keyboard.up('ArrowRight');
  return (await x()) > a + 10;
});
await check('声音线程已启动', () => state(() => window.tofu.speaker.kind === 'running'));
await shot('01-code');

await check('精灵修改实时进入机器', async () => {
  await tab('精灵');
  const before = await state(() => window.tofu.machine.mem.slice(0xa020, 0xa040).join());
  const b = await page.locator('.big-tile').boundingBox();
  await page.mouse.move(b.x + 20, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 200, b.y + 200, { steps: 4 });
  await page.mouse.up();
  await shot('02-sprite');
  return before !== (await state(() => window.tofu.machine.mem.slice(0xa020, 0xa040).join()));
});
await check('撤销', async () => {
  await page.getByRole('button', { name: '撤销' }).click();
  return true;
});

await tab('卡带架');
await shot('03-shelf');
for (const t of await page.locator('.library .shelf').first().locator('b').allTextContents())
  await check('示例「' + t + '」', async () => {
    await tab('卡带架');
    await page.locator('.library .shelf').first().getByText(t, { exact: true }).click();
    await page.waitForTimeout(700);
    await page.locator('.screen').screenshot({ path: shots + 'ex-' + t + '.png' });
    return state(() => window.tofu.build.ok && !window.tofu.machine.cpu.fault);
  });

await check('地图修改实时进入机器', async () => {
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('跳跳豆腐', { exact: true }).click();
  await tab('地图');
  await page.waitForTimeout(300);
  const b = await page.locator('.map-canvas').boundingBox();
  await page.mouse.click(b.x + b.width * (5.5 / 32), b.y + b.height * (6.5 / 32));
  await shot('15-map');
  return state(() => window.tofu.machine.mem[0xc000 + 6 * 32 + 5] === 3 && window.tofu.cart.map[6 * 32 + 5] === 3);
});
await check('音乐试听与输入', async () => {
  await tab('音乐');
  await page.getByRole('button', { name: '▶ 播放全曲' }).click();
  await page.waitForTimeout(900);
  const lit = await page.locator('.trk-row.lit').count();
  await shot('16-music');
  await page.getByRole('button', { name: '■ 停止' }).click();
  await page.locator('.trk-cell').nth(1).click();
  await page.locator('.trk').focus();
  await page.keyboard.press('z');
  return lit === 1 && state(() => window.tofu.cart.music[0x102] === 60);
});

await tab('教程');
const lessons = await page.locator('.steps button').count();
for (let i = 0; i < lessons; i++)
  await check('教程第 ' + (i + 1) + ' 课', async () => {
    await page.locator('.steps button').nth(i).click();
    await page.getByRole('button', { name: '载入代码并运行' }).click();
    await page.waitForTimeout(350);
    await page.locator('.screen').screenshot({ path: shots + 'lesson-' + (i + 1) + '.png' });
    return state(() => window.tofu.build.ok && !window.tofu.machine.cpu.fault);
  });
await shot('04-learn');
await check('CHIP-8 运行', async () => {
  await tab('CHIP-8');
  await page.getByRole('button', { name: '接球' }).click();
  await page.waitForTimeout(600);
  const a = await page.locator('.c8 .heat-info').textContent();
  await page.waitForTimeout(200);
  await shot('17-chip8');
  return a !== (await page.locator('.c8 .heat-info').textContent());
});
await tab('手册');
await shot('05-manual');

await tab('卡带架');
await page.getByRole('button', { name: '新建汇编卡带' }).click();
await check('错误提示定位到行', async () => {
  await code('NOP\nMVO R0, 1\n');
  await page.waitForTimeout(400);
  await shot('06-error');
  return (await page.locator('.status').textContent()).startsWith('第 2 行');
});
await check('断点与单步', async () => {
  await code('MOV R0, 1\nMOV R1, 2\nMOV R2, 3\nCALL 子\nHLT\n子: MOV R3, 9\nRET\n');
  await page.waitForTimeout(400);
  await page.locator('.cm-lineNumbers .cm-gutterElement').filter({ hasText: /^2$/ }).click();
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(200);
  const at = await state(() => [window.tofu.running, ...window.tofu.machine.cpu.r.slice(0, 2)].join());
  if (at !== 'false,1,0') throw new Error('断点状态 ' + at);
  await page.keyboard.press('F10');
  await page.keyboard.press('F10');
  await page.keyboard.press('Shift+F10');
  await shot('07-debug');
  return (await state(() => window.tofu.machine.cpu.r.slice(0, 4).join() + '@' + window.tofu.machine.mem[window.tofu.machine.cpu.pc])) === '1,2,3,9@0';
});
await check('悬停说明', async () => {
  await page.locator('.cm-line').first().getByText('MOV').hover();
  await page.waitForSelector('.tip', { timeout: 2000 });
  await shot('08-hover');
  return (await page.locator('.tip').textContent()).includes('传送');
});
await check('导出后导入，内容一致', async () => {
  const [d] = await Promise.all([page.waitForEvent('download'), menu('卡带文件')]);
  const path = shots + 'cart.tofu';
  await d.saveAs(path);
  const src = JSON.parse(readFileSync(path, 'utf8')).source;
  await page.locator('input[type=file]').first().setInputFiles(path);
  await page.waitForTimeout(300);
  return (await state(() => window.tofu.cart.source)) === src;
});
await check('时间倒流：回到过去再重演，画面一致', async () => {
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('星空', { exact: true }).click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  const ok = await state(() => {
    const { tofu: t } = window, m = t.machine, f = m.frame, h = m.hash();
    t.seek(f - 40);
    const past = m.frame === f - 40 && m.hash() !== h;
    t.seek(f);
    return past && m.hash() === h;
  });
  await page.getByRole('button', { name: '倒退一步' }).click();
  await page.getByRole('button', { name: '继续', exact: true }).click();
  await page.waitForTimeout(200);
  return ok && state(() => window.tofu.running);
});
await check('豆语：对照汇编与按行单步', async () => {
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('贪吃蛇', { exact: true }).click();
  await page.waitForTimeout(300);
  await page.locator('.cm-line').filter({ hasText: '头 = 2' }).click();
  await page.waitForTimeout(200);
  const n = await page.locator('.asm-view .on').count();
  await shot('14-dou');
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  const line = () => state(() => window.tofu.loaded.addrLine.get(window.tofu.machine.cpu.pc));
  const a = await line();
  await page.keyboard.press('F10');
  const b = await line();
  if (a === b) throw new Error('单步没有前进');
  return n >= 2;
});
await check('豆语自动缩进', async () => {
  await code('');
  await page.locator('.cm-content').click();
  await page.keyboard.type('循环 {');
  await page.keyboard.press('Enter');
  await page.keyboard.type('等待');
  const t = await state(() => window.tofu.cart.source);
  if (t !== '循环 {\n  等待\n}') throw new Error(JSON.stringify(t));
});
await tab('卡带架');
await page.locator('.library .shelf').first().getByText('星空', { exact: true }).click();
await check('热力图', async () => {
  await tab('热力图');
  await page.waitForTimeout(1500);
  await shot('11-heat');
  return (await page.locator('.hot-lines button').count()) > 5;
});
await check('荧光屏与外壳', async () => {
  await page.getByRole('button', { name: '荧光屏' }).click();
  await page.getByLabel('外壳颜色').selectOption('matcha');
  await page.waitForTimeout(200);
  await shot('12-crt');
  await page.getByRole('button', { name: '荧光屏' }).click();
  await page.getByLabel('外壳颜色').selectOption('tofu');
});
await check('图片卡带往返', async () => {
  const [d] = await Promise.all([page.waitForEvent('download'), menu('图片卡带')]);
  await d.saveAs(shots + 'cart.png');
  const src = await state(() => window.tofu.cart.source);
  await tab('代码');
  await code('HLT');
  await page.locator('input[type=file]').first().setInputFiles(shots + 'cart.png');
  await page.waitForTimeout(500);
  return (await state(() => window.tofu.cart.source)) === src;
});
await check('单文件网页可独立运行', async () => {
  const [d] = await Promise.all([page.waitForEvent('download'), menu('单文件网页')]);
  await d.saveAs(shots + 'player.html');
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push('播放器异常：' + e.message));
  await p.goto(new URL('../.shots/player.html', import.meta.url).href);
  await p.locator('.cover').click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: shots + '13-player.png' });
  const ok = await p.evaluate(() => window.tofu.running && window.tofu.machine.frame > 10);
  await p.close();
  return ok;
});
await tab('代码');
await check('刷新后自动恢复', async () => {
  await code('; 记住我\nHLT\n');
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForTimeout(400);
  return (await state(() => window.tofu.cart.source)).startsWith('; 记住我');
});
for (const [w, hh, n] of [[1100, 800, '09-medium'], [390, 844, '10-phone']])
  await check('布局不横向溢出 ' + w, async () => {
    await page.setViewportSize({ width: w, height: hh });
    await page.waitForTimeout(200);
    await page.screenshot({ path: shots + n + '.png', fullPage: true });
    return state(() => document.documentElement.scrollWidth <= innerWidth + 1);
  });
await check('没有页面异常', () => { if (problems.length) throw new Error(problems.join(' | ')); });
await browser.close();
console.log(failed ? `\n${failed} 项未通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
