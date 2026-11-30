// Real shared manager rendering with an isolated external API boundary.
// No Harness profile, background service or user settings are touched.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/src/manager.css"><main id="toolbox"></main><script type="module">
import {mountManager} from '/src/manager.mjs';
import {defaults} from '/src/presets.mjs';
let state={...structuredClone(defaults),custom:{theme:[],splash:[],pet:[]}};
let changed=()=>{};
window.autoState={enabled:true,status:'ready',message:'接入代码检查通过。',checkedAt:'2026-11-30T07:00:00.000Z',version:'0.2.2-rc.5'};
window.autoReads=0;window.autoWrites=[];window.holdReads=false;window.holdWrites=false;
window.pendingReads=[];window.pendingWrites=[];window.failWrite=false;window.failRead=false;
window.appearancePoll=()=>changed(structuredClone(state));window.readAppearance=()=>structuredClone(state);
const api={desktop:true,get:async()=>structuredClone(state),onChange:fn=>(changed=fn,()=>{}),update:async patch=>{state={...state,...patch,pet:{...state.pet,...patch.pet}};return structuredClone(state);},reset:async()=>state,addPreset:async()=>state};
if(!new URL(location.href).searchParams.has('legacy'))Object.assign(api,{
 autoStatus:async()=>{window.autoReads++;const value=structuredClone(window.autoState);if(window.holdReads)await new Promise(resolve=>window.pendingReads.push(resolve));if(window.failRead)throw Error('读取状态失败');return value;},
 setAutoEnabled:async enabled=>{window.autoWrites.push(enabled);if(window.holdWrites)await new Promise(resolve=>window.pendingWrites.push(resolve));if(window.failWrite)throw Error('系统服务未完成，请重试');window.autoState={...window.autoState,enabled,status:enabled?'waiting':'disabled',message:enabled?'Harness 运行中，等待正常退出后恢复。':'自动检查已关闭。'};return structuredClone(window.autoState);}
});
window.unmount=mountManager(document.querySelector('#toolbox'),api,{assetResolver:path=>'/'+path,petOnly:new URL(location.href).searchParams.has('pet-only')});
</script>`;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/') { res.setHeader('Content-Type', 'text/html'); res.end(fixture); return; }
    const path = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw Error('path');
    res.setHeader('Content-Type', ({ '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' })[extname(path)] || 'application/octet-stream');
    res.end(await readFile(path));
  } catch { res.statusCode = 404; res.end('not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 920 } });
  await page.clock.install();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const address = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(address);
  await page.locator('.cb-card').first().waitFor();
  const toggle = page.getByRole('switch', { name: '更新后自动检查', exact: true });
  assert.equal(await toggle.count(), 1, 'Native manager must offer an automatic check switch when its API supports it');
  await page.waitForFunction(() => document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true');
  const controlNode = await toggle.elementHandle();
  const original = await page.evaluate(() => window.readAppearance());
  assert.equal(await page.locator('.cb-auto-status').innerText(), '已就绪');
  assert.match(await page.locator('.cb-auto-detail').innerText(), /0\.2\.2-rc\.5/);

  await page.evaluate(() => { window.holdWrites = true; });
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'A pending write must not optimistically disable the service');
  assert.equal(await toggle.isDisabled(), true);
  await page.evaluate(() => window.appearancePoll());
  assert.equal(await controlNode.evaluate(node => node.isConnected && node === document.querySelector('[role=switch]')), true, 'Appearance polling retains the service control node');
  await page.evaluate(() => { window.holdWrites = false; window.pendingWrites.splice(0).forEach(resolve => resolve()); });
  await page.waitForFunction(() => document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'false');
  assert.equal(await toggle.isEnabled(), true);
  assert.equal(await page.locator('.cb-auto-status').innerText(), '已关闭');

  await page.evaluate(() => { window.failWrite = true; });
  await toggle.click();
  await page.locator('.cb-auto-error').filter({ hasText: '系统服务未完成' }).waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'A failed enable leaves the previous setting visible');
  assert.equal(await toggle.isEnabled(), true);
  await page.evaluate(() => { window.failWrite = false; window.holdReads = true; });
  await page.clock.runFor(15000);
  await page.waitForFunction(() => window.pendingReads.length === 1);
  await toggle.click();
  await page.waitForFunction(() => document.querySelector('[role=switch]')?.getAttribute('aria-checked') === 'true');
  await page.evaluate(() => { window.holdReads = false; window.pendingReads.splice(0).forEach(resolve => resolve()); });
  await page.evaluate(() => Promise.resolve());
  assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'A stale status read cannot undo a successful enable');
  assert.equal(await page.locator('.cb-auto-status').innerText(), '等待退出');
  await page.evaluate(() => { window.failRead = true; });
  await page.clock.runFor(15000);
  await page.locator('.cb-auto-error').filter({ hasText: '读取状态失败' }).waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'A transient read failure retains the last confirmed setting');
  await page.evaluate(() => { window.failRead = false; });
  await page.clock.runFor(15000);
  await page.locator('.cb-auto-error').waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: '添加界面皮肤', exact: true }).click();
  const draft = page.getByRole('dialog').getByLabel('名称', { exact: true });
  await draft.fill('保留正在编辑的皮肤');
  const draftNode = await draft.elementHandle();
  const presetNode = await page.locator('.cb-card').first().elementHandle();
  await page.evaluate(() => { window.autoState = { ...window.autoState, status: 'blocked', message: '<img src=x onerror=alert(1)> 接入代码已变化。' }; });
  await page.clock.runFor(15000);
  await page.waitForFunction(() => document.querySelector('.cb-auto-status')?.textContent === '待适配');
  assert.equal(await draft.inputValue(), '保留正在编辑的皮肤');
  assert.equal(await draftNode.evaluate(node => node.isConnected && node === document.querySelector('.cb-modal [name=name]')), true);
  assert.equal(await presetNode.evaluate(node => node.isConnected && node === document.querySelector('.cb-card')), true, 'Service polling does not rebuild preset cards');
  assert.equal(await page.locator('.cb-auto img').count(), 0, 'Backend error details are text, never injected HTML');
  assert.match(await page.locator('.cb-auto-detail').innerText(), /<img/);
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.locator('.cb-auto').evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Automatic check row remains usable in a narrow settings window');
  assert.deepEqual(await page.evaluate(() => window.readAppearance()), original, 'Service controls do not alter selected presets');
  await page.evaluate(() => { window.holdReads = true; });
  await page.clock.runFor(15000);
  await page.waitForFunction(() => window.pendingReads.length === 1);
  await page.evaluate(() => window.unmount());
  const reads = await page.evaluate(() => window.autoReads);
  await page.evaluate(() => { window.holdReads = false; window.pendingReads.splice(0).forEach(resolve => resolve()); });
  await page.clock.runFor(45000);
  assert.equal(await page.evaluate(() => window.autoReads), reads, 'Unmount stops background status polling');
  assert.equal(await page.locator('#toolbox').innerHTML(), '', 'Late responses cannot remount the disposed manager');

  await page.goto(address + '?legacy');
  await page.locator('.cb-card').first().waitFor();
  assert.equal(await toggle.count(), 0, 'Older APIs do not show unsupported service controls');
  assert.equal(await page.locator('.cb-card').count(), 6);
  await page.goto(address + '?pet-only');
  await page.locator('.cb-card').first().waitFor();
  assert.equal(await toggle.count(), 0, 'Independent pet managers do not expose native Harness service controls');
  assert.equal(await page.getByRole('tab').count(), 1);
  assert.equal(await page.evaluate(() => window.autoReads), 0);
  assert.deepEqual(errors, []);
  console.log('PASS automatic check manager: confirmed state, failed-write preservation, stale-read guard, draft/preset retention, narrow layout, polling cleanup and legacy API fallback');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
