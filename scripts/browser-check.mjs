// 无头浏览器冒烟检查：以 file:// 直接打开构建产物，模拟真实用户操作。
// 用法：npm run build && npm run check   （可用 CHROME=路径 指定浏览器）
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const url = new URL('../dist/index.html', import.meta.url).href;
const shots = fileURLToPath(new URL('../.shots/', import.meta.url));
mkdirSync(shots, { recursive: true });
const launch = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }; // 自动寻找各系统上的 Chrome
const browser = await chromium.launch({ ...launch, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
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
    console.log('  ✗ ' + name + '：' + e.message.split('\n').slice(0, 12).join('\n    '));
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
await check('撤销与重做', async () => {
  const tiles = () => state(() => window.tofu.machine.mem.slice(0xa020, 0xa040).join());
  const drawn = await tiles();
  await page.getByRole('button', { name: '撤销' }).click();
  const undone = await tiles();
  await page.getByRole('button', { name: '重做' }).click();
  const redone = await tiles();
  await page.keyboard.press('Control+z');
  return undone !== drawn && redone === drawn && (await tiles()) === undone;
});

await check('图案表导出、修改后导入，可撤销', async () => {
  const sum = () => state(() => window.tofu.cart.tiles.join());
  const before = await sum();
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出图案表' }).click()]);
  await d.saveAs(shots + 'tiles.png');
  await page.locator('.sheet').first().click({ position: { x: 3, y: 3 } }); // 从第 0 个图案放起
  await page.locator('.tile-file').setInputFiles(shots + 'tiles.png');
  await page.waitForTimeout(300);
  if ((await sum()) !== before) throw new Error('原样导入后不一致');
  // 一张 256×256 的纯红大图：缩小后铺满
  const red = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#e02020'; g.fillRect(0, 0, 256, 256); return c.toDataURL().split(',')[1]; });
  await page.locator('.tile-file').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: Buffer.from(red, 'base64') });
  await page.waitForTimeout(300);
  if (!(await state(() => window.tofu.cart.tiles.every((v) => v === 0x44) && window.tofu.machine.mem[0xbfff] === 0x44))) throw new Error('没有铺满红色');
  await page.locator('.sprites').getByRole('button', { name: '撤销' }).click();
  return (await sum()) === before;
});
await check('填充工具：左键上色，右键擦除', async () => {
  await tab('精灵');
  const b = await page.locator('.sheet').first().boundingBox();
  await page.mouse.click(b.x + b.width * (15.5 / 16), b.y + b.height * (15.5 / 16)); // 最后一个图案是空的
  await page.locator('.sprites').getByRole('button', { name: '填充' }).click();
  const big = await page.locator('.big-tile').boundingBox();
  const sum = () => state(() => window.tofu.cart.tiles.slice(255 * 32).reduce((a, v) => a + v, 0));
  await page.mouse.click(big.x + 50, big.y + 50);
  const filled = await sum();
  await page.mouse.click(big.x + 50, big.y + 50, { button: 'right' });
  const wiped = await sum();
  if (!filled || wiped) throw new Error(filled + ' → ' + wiped);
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
  await page.getByRole('button', { name: '▶ 播放曲 1' }).click();
  await page.waitForTimeout(900);
  const lit = await page.locator('.trk-row.lit').count();
  await shot('16-music');
  await page.getByRole('button', { name: '■ 停止' }).click();
  await page.locator('.trk-cell').nth(1).click();
  await page.locator('.trk').focus();
  await page.keyboard.press('z');
  return lit === 1 && state(() => window.tofu.cart.music[0x102] === 60);
});

await check('多首曲子：标记、新建、试听与停止', async () => {
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('打辣椒', { exact: true }).click();
  await tab('音乐');
  const marks = () => page.locator('.seg-end').allTextContents().then((x) => x.join(''));
  if ((await marks()) !== '›↻■') throw new Error(await marks());
  await page.locator('.seg-no').nth(2).click();
  await page.getByRole('button', { name: '▶ 播放曲 2' }).click();
  await page.waitForTimeout(500);
  await shot('20-songs');
  await page.waitForTimeout(3300); // 32 步 × 6 帧 = 3.2 秒，放完自己停下
  if (await page.locator('.trk-row.lit').count()) throw new Error('放完没有停下');
  await page.getByRole('button', { name: '＋ 新曲子' }).click();
  await page.locator('.seg-end').first().click();
  if ((await marks()) !== '↻↻■↻' || (await page.locator('.order .song').count()) !== 4) throw new Error(await marks());
  await page.locator('.music').getByRole('button', { name: '撤销' }).click();
  await page.locator('.music').getByRole('button', { name: '撤销' }).click();
  return (await marks()) === '›↻■';
});

await check('曲子导出为 WAV，浏览器能解码', async () => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出 WAV' }).click()]);
  await d.saveAs(shots + 'song.wav');
  const s = await page.evaluate(async (b) => { const a = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)).buffer); return [a.duration, Math.max(...a.getChannelData(0).slice(0, 44100))]; }, readFileSync(shots + 'song.wav').toString('base64'));
  if (s[0] < 2 || s[1] < 0.02) throw new Error(s.join());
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
await check('拖入 .ch8 文件', async () => {
  await tab('代码');
  const dt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array([0x60, 0x2a, 0x12, 0x02])], '小程序.ch8')); return d; });
  await page.dispatchEvent('body', 'drop', { dataTransfer: dt });
  await page.waitForTimeout(300);
  return (await page.locator('.c8').textContent()).includes('小程序.ch8') && (await page.locator('.c8 .heat-info').textContent()).includes('V 2A');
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
await check('大变量：调试器与悬停显示 16 位的值', async () => {
  await tab('卡带架');
  await page.getByRole('button', { name: '新建豆语卡带' }).click();
  await code('大变量 add = 1000\n数组 表[6]\n函数 f(n) {\n  返回 n\n}\nadd += f(234)\n停机\n');
  await page.waitForTimeout(400);
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(200);
  await state(() => window.tofu.stop());
  const vars = await page.locator('.vars').textContent();
  if (!vars.includes('add1234') || !vars.includes('表0 0 0 0 …')) throw new Error(vars);
  await page.locator('.cm-line').first().getByText('add').hover();
  await page.waitForSelector('.tip', { timeout: 2000 });
  const tip = await page.locator('.tip').textContent();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  await page.locator('.cm-line').nth(3).getByText('n', { exact: false }).last().hover();
  await page.waitForTimeout(500);
  if (!tip.includes('大变量') || !tip.includes('1234')) throw new Error(tip);
});
await check('保存失败会如实提示，之后能补存', async () => {
  await code('停机 // 一');
  await state(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('满了'); }; });
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(100);
  const bad = await page.locator('.toast').textContent();
  await state(() => { Storage.prototype.setItem = window.realSet; });
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(100);
  const good = await page.locator('.toast').textContent();
  const kept = await state(() => localStorage.getItem('tofu8:cart:' + window.tofu.slot).includes('停机 // 一'));
  if (!bad.includes('失败') || !good.includes('已保存') || !kept) throw new Error(bad + ' / ' + good);
});
await check('换卡带后不再停在旧的监视点', async () => {
  await state(() => window.tofu.machine.watch.add(0xd000));
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('砸豆腐', { exact: true }).click();
  await page.waitForTimeout(300);
  return state(() => window.tofu.running && window.tofu.machine.watch.size === 0);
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
await check('最高分存档：重开与刷新后仍在，可清除', async () => {
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('贪吃蛇', { exact: true }).click();
  await page.waitForTimeout(200);
  await state(() => { window.tofu.machine.mem[0xc680] = 42; });
  await page.waitForTimeout(1300);
  await state(() => window.tofu.run());
  if ((await state(() => window.tofu.machine.mem[0xc680])) !== 42) throw new Error('重开后丢失');
  await page.reload();
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('贪吃蛇', { exact: true }).click();
  await page.waitForTimeout(300);
  if ((await state(() => window.tofu.machine.mem[0xc680])) !== 42) throw new Error('刷新后丢失');
  await shot('18-save');
  await page.getByRole('button', { name: '清除存档' }).click();
  await state(() => window.tofu.run());
  return (await state(() => window.tofu.machine.mem[0xc680])) === 0;
});
await check('两个标签页改同一张卡带，谁也不盖掉谁', async () => {
  await tab('卡带架');
  await page.getByRole('button', { name: '新建汇编卡带' }).click();
  await code('HLT ; 最初');
  await page.waitForTimeout(700);
  const other = await ctx.newPage();
  other.on('pageerror', (e) => problems.push('第二个标签页异常：' + e.message));
  await other.goto(url);
  await other.waitForTimeout(300);
  await code('HLT ; 第一页的修改');
  await page.waitForTimeout(700);
  await other.evaluate(() => { const v = window.tofuEditor.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'HLT ; 第二页的修改' } }); });
  await other.waitForTimeout(700);
  const name = await other.locator('.cart-name').inputValue();
  await other.evaluate(() => { const v = window.tofuEditor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: '，再改' } }); });
  await other.waitForTimeout(700);
  await other.close();
  const all = await state(() => Object.keys(localStorage).filter((k) => k.startsWith('tofu8:cart:')).map((k) => JSON.parse(JSON.parse(localStorage.getItem(k)).data).source).filter((s) => /页的修改/.test(s)).sort().join('|'));
  if (all !== 'HLT ; 第一页的修改|HLT ; 第二页的修改，再改' || !name.endsWith('（另存）')) throw new Error(all + ' / ' + name);
});
await check('补全函数名时括号不会重复', async () => {
  await tab('卡带架');
  await page.getByRole('button', { name: '新建豆语卡带' }).click();
  for (const [rest, want] of [['(1)', '清屏(1)'], ['', '清屏(']]) {
    await code(rest);
    await page.evaluate(() => { const v = window.tofuEditor.view; v.focus(); v.dispatch({ selection: { anchor: 0 } }); });
    await page.keyboard.type('清屏');
    await page.keyboard.press('Control+Space');
    await page.waitForSelector('.cm-tooltip-autocomplete');
    await page.waitForTimeout(150);
    await page.keyboard.press('Enter');
    const t = await state(() => window.tofu.cart.source);
    if (t !== want) throw new Error(t);
  }
  await page.keyboard.press('Control+f');
  await page.waitForTimeout(150);
  await shot('21-search');
  await page.keyboard.press('Escape');
});
await check('调试器跟着最新程序显示符号', async () => {
  await tab('卡带架');
  await page.getByRole('button', { name: '新建汇编卡带' }).click();
  await code('.var 旧名\nLD R0, [旧名]\nHLT\n');
  await page.waitForTimeout(400);
  await state(() => window.tofu.run());
  await page.waitForTimeout(100);
  await code('.var 新名\nLD R0, [新名]\nHLT\n');
  await page.waitForTimeout(400);
  await state(() => { window.tofu.run(); window.tofu.stop(); window.tofu.seek(0); });
  const t = await page.locator('.dis').textContent();
  return t.includes('新名') && !t.includes('旧名');
});
await check('备份全部与恢复', async () => {
  await tab('卡带架');
  const n = () => page.locator('.cart-card.mine').count();
  const before = await n();
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '备份全部' }).click()]);
  await d.saveAs(shots + 'backup.tofu');
  const input = page.locator('input[type=file]').first();
  await input.setInputFiles(shots + 'backup.tofu');
  await page.waitForTimeout(300);
  if ((await n()) !== before) throw new Error('重复恢复多出了副本');
  await page.locator('.cart-card.mine').first().getByRole('button', { name: '删除' }).click();
  if ((await n()) !== before - 1) throw new Error('没有删掉');
  await input.setInputFiles(shots + 'backup.tofu');
  await page.waitForTimeout(300);
  return before > 1 && (await n()) === before;
});
await check('备份带着游戏存档，恢复时不覆盖已有记录', async () => {
  const id = await state(() => { const id = Object.keys(localStorage).find((k) => k.startsWith('tofu8:cart:') && !k.endsWith(window.tofu.slot)).slice(11); localStorage.setItem('tofu8:save:' + id, [7, 8, ...new Array(62).fill(0)].join()); return id; });
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '备份全部' }).click()]);
  await d.saveAs(shots + 'backup.tofu');
  const input = page.locator('input[type=file]').first();
  const saves = () => state(() => Object.keys(localStorage).filter((k) => k.startsWith('tofu8:save:') && !k.includes('name:')).map((k) => localStorage.getItem(k).slice(0, 4)).filter((v) => v === '7,8,' || v === '9,9,').join('|'));
  // 卡带还在、记录没了：补回来
  await page.evaluate((id) => localStorage.removeItem('tofu8:save:' + id), id);
  await input.setInputFiles(shots + 'backup.tofu');
  await page.waitForTimeout(300);
  const filled = await saves();
  // 已有更新的记录：不动它
  await page.evaluate((id) => localStorage.setItem('tofu8:save:' + id, '9,9,0'), id);
  await input.setInputFiles(shots + 'backup.tofu');
  await page.waitForTimeout(300);
  const kept = await saves();
  // 连卡带一起删掉：一并恢复
  await page.evaluate((id) => { localStorage.removeItem('tofu8:save:' + id); localStorage.removeItem('tofu8:cart:' + id); }, id);
  await input.setInputFiles(shots + 'backup.tofu');
  await page.waitForTimeout(300);
  const back = await saves();
  if (filled !== '7,8,' || kept !== '9,9,' || back !== '7,8,') throw new Error([filled, kept, back].join(' / '));
});
await check('静音会被记住', async () => {
  await page.getByRole('button', { name: '声音', exact: true }).click();
  await page.reload();
  const ok = await state(() => window.tofu.speaker.muted);
  await page.getByRole('button', { name: '已静音' }).click();
  return ok;
});
await check('全屏', async () => {
  await page.getByRole('button', { name: '全屏' }).click();
  await page.waitForTimeout(400);
  const r = await state(() => { const b = document.querySelector('.screen').getBoundingClientRect(); return [!!document.fullscreenElement, Math.round(b.width) === Math.round(b.height), Math.round(b.height) === innerHeight].join(); });
  await shot('19-full');
  await state(() => document.exitFullscreen());
  await page.waitForTimeout(300);
  if (r !== 'true,true,true') throw new Error(r);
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
await check('动图：导出最近 5 秒，浏览器能打开', async () => {
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('烟花', { exact: true }).click();
  await page.waitForTimeout(2500);
  const [d] = await Promise.all([page.waitForEvent('download'), menu('动图')]);
  await d.saveAs(shots + 'clip.gif');
  const bytes = readFileSync(shots + 'clip.gif');
  const size = await page.evaluate(async (b) => { const i = new Image(); i.src = 'data:image/gif;base64,' + b; await i.decode(); return i.width + 'x' + i.height; }, bytes.toString('base64'));
  console.log(`    ${Math.round(bytes.length / 1024)} KB`);
  return size === '384x384' && state(() => window.tofu.running);
});
await check('豆语「越过」不进入函数', async () => {
  await tab('卡带架');
  await page.getByRole('button', { name: '新建豆语卡带' }).click();
  await code('变量 x\n函数 f() {\n  x += 1\n}\n// 断点打在注释上\nf()\nx = 9\n循环 { 等待 }\n');
  await page.waitForTimeout(400);
  await page.locator('.cm-lineNumbers .cm-gutterElement').filter({ hasText: /^5$/ }).click();
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(200);
  const line = () => state(() => window.tofu.running ? '运行中' : window.tofu.loaded.addrLine.get(window.tofu.machine.cpu.pc));
  const a = await line();
  await page.keyboard.press('F11');
  const b = await line();
  if (a !== 6 || b !== 7) throw new Error(a + ' → ' + b);
});
await check('保存失败时，换卡带前会先询问', async () => {
  await code('停机 // 别丢了我');
  await state(() => { window.realSet = Storage.prototype.setItem; window.realAsk = window.confirm; window.confirm = () => false; Storage.prototype.setItem = () => { throw new Error('满了'); }; });
  await tab('卡带架');
  await page.locator('.library .shelf').first().getByText('星空', { exact: true }).click();
  const kept = await state(() => { Storage.prototype.setItem = window.realSet; window.confirm = window.realAsk; return window.tofu.cart.source; });
  await page.locator('.library .shelf').first().getByText('星空', { exact: true }).click();
  return kept === '停机 // 别丢了我' && state(() => window.tofu.cart.name === '星空');
});
await check('单文件网页可独立运行', async () => {
  // 先存成自己的卡带，才能验证播放器不会动它
  const current = await state(() => { window.tofu.touch(); window.tofu.flushSave(); return localStorage.getItem('tofu8:current'); });
  if (!current) throw new Error('没有存成当前卡带');
  const [d] = await Promise.all([page.waitForEvent('download'), menu('单文件网页')]);
  await d.saveAs(shots + 'player.html');
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push('播放器异常：' + e.message));
  await p.goto(new URL('../.shots/player.html', import.meta.url).href);
  await p.locator('.cover').click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: shots + '13-player.png' });
  await p.getByRole('button', { name: '暂停' }).click();
  if (await p.evaluate(() => window.tofu.running)) throw new Error('播放器没有暂停');
  await p.getByRole('button', { name: '继续' }).click();
  const f = await p.evaluate(() => window.tofu.machine.frame);
  await p.getByRole('button', { name: '重新开始' }).click();
  if ((await p.evaluate(() => window.tofu.machine.frame)) >= f) throw new Error('没有重新开始');
  await p.waitForTimeout(400);
  const ok = await p.evaluate(() => window.tofu.running && window.tofu.machine.frame > 10);
  if ((await p.evaluate(() => localStorage.getItem('tofu8:current'))) !== current) throw new Error('播放器清掉了工作室的当前卡带');
  await p.close();
  return ok;
});
await check('单文件网页拖回来能继续编辑', async () => {
  const src = await state(() => window.tofu.cart.source);
  await tab('代码');
  await code('HLT');
  await page.locator('input[type=file]').first().setInputFiles(shots + 'player.html');
  await page.waitForTimeout(300);
  return (await state(() => window.tofu.cart.source)) === src;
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
