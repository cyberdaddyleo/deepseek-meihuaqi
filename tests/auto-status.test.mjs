import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectAutoStatus } from '../scripts/auto-status.mjs';

const instant = Date.parse('2026-11-30T12:00:00.000Z');
const iso = age => new Date(instant - age).toISOString();
function fixture(t, { enabled = true, enabledAt = iso(300000), checkedAt = iso(60000) } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cyber-auto-status-'));
  const dir = join(root, '.local/auto-reload');
  mkdirSync(dir, { recursive: true });
  const config = { schema: 1, enabled, ...(enabledAt === null ? {} : { enabledAt }) };
  const status = { status: enabled ? 'ready' : 'disabled', message: '检查通过，换装器已装载。', checkedAt, version: '0.2.2-rc.5', mode: 'verified-version' };
  const write = (name, value) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value));
  write('config', config); write('status', status);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const options = { now: () => instant, getServiceStatus: () => ({ installed: true, loaded: true }) };
  return { root, dir, config, status, write, options };
}

test('healthy owned service and recent heartbeat preserve compatibility details', async t => {
  const f = fixture(t); f.write('heartbeat', { checkedAt: iso(30000) });
  const value = await inspectAutoStatus(f.root, f.options);
  assert.equal(value.enabled, true); assert.equal(value.status, 'ready');
  assert.equal(value.version, '0.2.2-rc.5'); assert.equal(value.message, f.status.message);
  assert.equal(value.checkedAt, f.status.checkedAt); assert.equal(value.mode, 'verified-version');
});

test('a disabled preference neither inspects launchd nor reports missing heartbeat', async t => {
  const f = fixture(t, { enabled: false });
  const value = await inspectAutoStatus(f.root, { ...f.options, getServiceStatus: () => { throw Error('must not inspect'); } });
  assert.equal(value.enabled, false); assert.equal(value.status, 'disabled');
});

test('an unloaded or missing job cannot be reported as ready despite a fresh heartbeat', async t => {
  const f = fixture(t); f.write('heartbeat', { checkedAt: iso(0) });
  for (const service of [{ installed: true, loaded: false }, { installed: false, loaded: true }, { installed: false, loaded: false }]) {
    const value = await inspectAutoStatus(f.root, { ...f.options, getServiceStatus: () => service });
    assert.equal(value.enabled, true, 'Keep the saved preference distinct from actual service health');
    assert.equal(value.status, 'error'); assert.match(value.message, /服务/);
  }
});

test('query exceptions produce a safe message without local paths or error output', async t => {
  const f = fixture(t);
  const value = await inspectAutoStatus(f.root, { ...f.options, getServiceStatus: async () => { throw Error('failed /Users/private/account secret-token'); } });
  assert.equal(value.status, 'error'); assert.doesNotMatch(value.message, /Users|private|secret-token/);
  assert.match(value.message, /状态/);
});

test('missing and malformed heartbeat are unhealthy after the initial grace period', async t => {
  const f = fixture(t);
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'error');
  writeFileSync(join(f.dir, 'heartbeat.json'), '{broken');
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'error');
  f.write('heartbeat', { checkedAt: 'invalid date' });
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'error');
});

test('a heartbeat older than 120 seconds is unhealthy even when status was refreshed', async t => {
  const f = fixture(t, { checkedAt: iso(0) }); f.write('heartbeat', { checkedAt: iso(120001) });
  const value = await inspectAutoStatus(f.root, f.options);
  assert.equal(value.enabled, true); assert.equal(value.status, 'error'); assert.match(value.message, /检查|响应/);
  f.write('heartbeat', { checkedAt: iso(120000) });
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'ready');
});

test('enabling allows 120 seconds for the first heartbeat, without masking a missing job', async t => {
  const f = fixture(t, { enabledAt: iso(120000) });
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'ready');
  f.write('config', { ...f.config, enabledAt: iso(120001) });
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'error');
  f.write('config', { ...f.config, enabledAt: iso(0) });
  assert.equal((await inspectAutoStatus(f.root, { ...f.options, getServiceStatus: () => ({ installed: false, loaded: false }) })).status, 'error');
});

test('legacy configuration uses its recorded check time for the initial grace', async t => {
  const f = fixture(t, { enabledAt: null, checkedAt: iso(30000) });
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'ready');
  f.write('status', { ...f.status, checkedAt: iso(120001) });
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'error');
});

test('future heartbeat timestamps cannot keep a stopped worker healthy indefinitely', async t => {
  const f = fixture(t); f.write('heartbeat', { checkedAt: iso(-3600000) });
  assert.equal((await inspectAutoStatus(f.root, f.options)).status, 'error');
});

test('healthy monitoring retains the reason when the user has disabled the native plugin', async t => {
  const f = fixture(t); f.write('heartbeat', { checkedAt: iso(0) });
  f.write('status', { ...f.status, status: 'disabled', message: '原生插件已停用，不自动开启。' });
  const value = await inspectAutoStatus(f.root, f.options);
  assert.equal(value.enabled, true); assert.equal(value.status, 'disabled'); assert.match(value.message, /不自动开启/);
});
