import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  assessCompatibilitySnapshot, assessPluginSelection, candidateManifest,
  inspectCompatibility, inspectPluginSelection,
} from '../scripts/compatibility.mjs';

const name = '@cyberdaddy/harness-dressup';
const a = 'a'.repeat(64), b = 'b'.repeat(64), c = 'c'.repeat(64);
const baseline = {
  schema: 1, version: '0.2.2-rc.5',
  files: { 'dsh-app-boot/lib/index.js': a, 'dsh-client-ui-layout/src/client/AppFrame.tsx': b },
  frontend: [{ path: 'assets/index-old.js', sha256: a }, { path: 'assets/theme-old.css', sha256: b }],
};
const snapshot = (changes = {}) => ({
  schema: 1, version: '0.2.2-rc.6', runtimeVersion: '0.2.2-rc.6', officialCompatible: true,
  files: { ...baseline.files }, frontend: structuredClone(baseline.frontend), missingFiles: [], ...changes,
});

test('an unknown 0.2 release needs matching complete code and style content', () => {
  const result = assessCompatibilitySnapshot(snapshot(), baseline);
  assert.equal(result.compatible, true);
  assert.equal(result.mode, 'matching-fingerprint');
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
  assert.deepEqual(result.changedFiles, []);
});

test('frontend bundle renaming alone does not break content comparison', () => {
  const result = assessCompatibilitySnapshot(snapshot({ frontend: [
    { path: 'assets/new-vendor.css', sha256: b }, { path: 'assets/new-index.js', sha256: a },
  ] }), baseline);
  assert.equal(result.compatible, true);
});

test('source drift, missing source and added runtime modules all block an unknown update', () => {
  for (const files of [
    { ...baseline.files, 'dsh-app-boot/lib/index.js': c },
    { 'dsh-app-boot/lib/index.js': a },
    { ...baseline.files, 'dsh-app-boot/lib/new-entry.js': c },
  ]) {
    const result = assessCompatibilitySnapshot(snapshot({ files }), baseline);
    assert.equal(result.compatible, false);
    assert.ok(result.changedFiles.length > 0);
  }
});

test('frontend hash changes, removal, additions and duplicate assets fail closed', () => {
  for (const frontend of [
    [{ path: 'assets/new.js', sha256: c }, baseline.frontend[1]],
    [baseline.frontend[0]],
    [...baseline.frontend, { path: 'assets/extra.js', sha256: c }],
    [...baseline.frontend, { path: 'assets/duplicate.js', sha256: a }],
  ]) assert.equal(assessCompatibilitySnapshot(snapshot({ frontend }), baseline).compatible, false);
});

test('runtime version mismatch, rejected official check and missing files never pass', () => {
  for (const patch of [
    { runtimeVersion: '0.2.2-rc.5' }, { officialCompatible: false },
    { missingFiles: ['dsh-app-boot/lib/index.js'] },
  ]) assert.equal(assessCompatibilitySnapshot(snapshot(patch), baseline).compatible, false);
});

test('same fingerprints cannot authorize another release series or invalid version', () => {
  for (const version of ['0.3.0', '1.2.0', '0.20.0', '0.2', '', '0.2.3 || *', '0.2.3/../../']) {
    assert.equal(assessCompatibilitySnapshot(snapshot({ version, runtimeVersion: version }), baseline).compatible, false);
  }
});

test('historically tested exact releases stay supported but still need the official evaluator', () => {
  for (const version of ['0.2.0-rc.2', '0.2.1-rc.2']) {
    const old = snapshot({ version, runtimeVersion: version, files: {}, frontend: [] });
    assert.equal(assessCompatibilitySnapshot(old, baseline).mode, 'verified-version');
    assert.equal(assessCompatibilitySnapshot({ ...old, officialCompatible: false }, baseline).compatible, false);
  }
});

test('current verified release also rejects corruption against its captured baseline', () => {
  const current = snapshot({ version: '0.2.2-rc.5', runtimeVersion: '0.2.2-rc.5' });
  assert.equal(assessCompatibilitySnapshot(current, baseline).mode, 'verified-version');
  assert.equal(assessCompatibilitySnapshot({ ...current, files: {} }, baseline).compatible, false);
});

test('empty or malformed snapshots and baselines do not accidentally compare equal', () => {
  for (const bad of [null, {}, { ...baseline, files: {} }, { ...baseline, frontend: [] },
    { ...baseline, files: { '../escape': a } }, { ...baseline, frontend: [{ path: 'x.js', sha256: 'bad' }] }]) {
    assert.equal(assessCompatibilitySnapshot(snapshot(), bad).compatible, false);
  }
  assert.equal(assessCompatibilitySnapshot(null, baseline).compatible, false);
});

test('exact local candidate retains unrelated manifest fields and never mutates source ranges', () => {
  const original = { name, version: '1.2.0', engines: { node: '>=24' },
    peerDependencies: { '@deepseek-ai/dsh-client-ui-theme': '0.2.2-rc.5', react: '^19' } };
  const copy = candidateManifest(original, '0.2.3');
  assert.equal(copy.peerDependencies['@deepseek-ai/dsh-client-ui-theme'], '0.2.2-rc.5 || 0.2.3');
  assert.equal(original.peerDependencies['@deepseek-ai/dsh-client-ui-theme'], '0.2.2-rc.5');
  assert.equal(copy.peerDependencies.react, '^19');
  assert.deepEqual(copy.engines, { node: '>=24' });
  assert.throws(() => candidateManifest(original, '0.2.3 || *'));
});

const selected = () => ({ dependencies: { [name]: 'link:/some project/.local/managed-plugin' },
  dsh: { profile: { bundles: [name] } } });
test('automatic repair respects bundle deselection, uninstall and the last matching plugin switch', () => {
  assert.equal(assessPluginSelection({ manifest: selected(), patches: [] }).enabled, true);
  const disabled = selected(); disabled.dsh.profile.bundles = [];
  assert.equal(assessPluginSelection({ manifest: disabled, patches: [] }).enabled, false);
  const removed = selected(); delete removed.dependencies[name];
  assert.equal(assessPluginSelection({ manifest: removed, patches: [] }).installed, false);
  const off = { id: 'cyberdaddy-dressup', disabled: true };
  const on = { id: 'cyberdaddy-dressup', disabled: false };
  assert.equal(assessPluginSelection({ manifest: selected(), patches: [off] }).enabled, false);
  assert.equal(assessPluginSelection({ manifest: selected(), patches: [off, on] }).enabled, true);
  assert.equal(assessPluginSelection({ manifest: selected(), patches: [on, off] }).enabled, false);
  assert.equal(assessPluginSelection({ manifest: selected(), patches: [{ ...off, name: 'another-plugin' }] }).enabled, true);
});

test('ambiguous target expressions or duplicate insertions block repair; only our fields are returned', () => {
  const manifest = { ...selected(), privateField: 'do-not-print', dependencies: { ...selected().dependencies, other: 'secret' } };
  for (const patches of [[{ id: 'cyberdaddy-dressup', disabled: 'expression' }],
    [{ insert: [{ id: 'cyberdaddy-dressup', name }] }], null]) {
    assert.equal(assessPluginSelection({ manifest, patches }).enabled, false);
  }
  const result = assessPluginSelection({ manifest, patches: [], linkedRoot: '/some project/.local/managed-plugin' });
  assert.equal(result.dependency, 'link:/some project/.local/managed-plugin');
  assert.equal(result.linkedRoot, '/some project/.local/managed-plugin');
  assert.doesNotMatch(JSON.stringify(result), /do-not-print|secret/);
});

test('missing app fails safely without exposing command arguments or private environment', async () => {
  const result = await inspectCompatibility({ app: join(tmpdir(), 'missing app for compatibility test.app') });
  assert.equal(result.compatible, false);
  assert.equal(result.mode, 'blocked');
});

test('real read-only worker honors YAML disable and cannot execute an unknown tag', {
  skip: process.platform !== 'darwin' || process.env.HARNESS_TEST_OFFICIAL !== '1',
}, async () => {
  const profile = mkdtempSync(join(tmpdir(), 'dressup-selection-'));
  try {
    mkdirSync(join(profile, 'node_modules'), { recursive: true });
    writeFileSync(join(profile, 'package.json'), JSON.stringify(selected()));
    writeFileSync(join(profile, 'cordis.patch.yml'), '- id: cyberdaddy-dressup\n  disabled: true\n');
    assert.equal((await inspectPluginSelection({ profile })).enabled, false);
    writeFileSync(join(profile, 'cordis.patch.yml'), '- id: cyberdaddy-dressup\n  disabled: false\n');
    const enabled = await inspectPluginSelection({ profile });
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.dependency, 'link:/some project/.local/managed-plugin');
    writeFileSync(join(profile, 'cordis.patch.yml'), '- id: cyberdaddy-dressup\n  disabled: !!js "process.exit(42)"\n');
    assert.equal((await inspectPluginSelection({ profile })).enabled, false);
  } finally { rmSync(profile, { recursive: true, force: true }); }
});
