// Opt-in integration check. Reads the installed official app; never starts its UI
// or changes a profile. Run with Node.js 24+ on macOS.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { root } from '../scripts/paths.mjs';
import { supported } from '../scripts/doctor.mjs';

const app = process.env.HARNESS_APP || '/Applications/DeepSeek Harness.app';
assert.equal(process.platform, 'darwin', '此原生集成检查需要 macOS 和官方 Harness。');

if (process.argv[2] === '--official-worker') {
  const runtimeVersion = process.argv[3];
  const modulePath = join(app, 'Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js');
  const { evaluatePluginCompatibility } = await import(pathToFileURL(modulePath));
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.deepEqual(
    manifest.peerDependencies['@deepseek-ai/dsh-client-ui-theme'].split('||').map(value => value.trim()).sort(),
    [...supported].sort(),
    'manifest 必须与 doctor 使用同一份精确版本名单，不得额外放行版本。',
  );
  const installed = evaluatePluginCompatibility(manifest, {}, runtimeVersion);
  assert.equal(installed, undefined,
    `官方 Harness ${runtimeVersion} 拒绝当前插件：${JSON.stringify(installed)}`);
  for (const version of supported) {
    assert.equal(evaluatePluginCompatibility(manifest, {}, version), undefined,
      `doctor 接受 ${version}，但官方拒绝 manifest；两处版本声明必须一致。`);
  }
  for (const version of ['0.2.2-rc.3', '0.2.2-rc.6', '0.2.2', '99.0.0']) {
    const unknown = evaluatePluginCompatibility(manifest, {}, version);
    assert.ok(unknown, `未经验证的版本 ${version} 必须被官方兼容检查拒绝。`);
    assert.equal(unknown.exempted, false, '检查不得授予兼容豁免。');
  }
  console.log(`官方兼容检查通过：当前 ${runtimeVersion}；名单 ${supported.join(' / ')}；未知版本拒绝且无豁免。`);
} else {
  const versionResult = spawnSync('/usr/libexec/PlistBuddy', [
    '-c', 'Print CFBundleShortVersionString', join(app, 'Contents/Info.plist'),
  ], { encoding: 'utf8' });
  assert.equal(versionResult.status, 0, versionResult.error?.message || versionResult.stderr);
  const runtimeVersion = versionResult.stdout.trim();
  assert.ok(runtimeVersion, '官方应用版本不能为空。');
  const worker = spawnSync(join(app, 'Contents/MacOS/DeepSeek Harness'), [
    '--expose-internals', fileURLToPath(import.meta.url), '--official-worker', runtimeVersion,
  ], { cwd: root, env: { ...process.env, HARNESS_APP: app, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' });
  if (worker.error) throw worker.error;
  if (worker.status !== 0) process.exit(worker.status ?? 1);
  const doctor = spawnSync(process.execPath, [join(root, 'scripts/doctor.mjs')], {
    cwd: root, env: { ...process.env, HARNESS_APP: app }, encoding: 'utf8',
  });
  assert.equal(doctor.status, 0, doctor.error?.message || doctor.stderr);
  assert.ok(doctor.stdout.includes(runtimeVersion), 'doctor 必须报告实际已安装的版本。');
  console.log(doctor.stdout.trim());
  console.log('原生版本兼容集成检查 PASS（只读，无需退出 Harness）。');
}
