import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const pluginName = '@cyberdaddy/harness-dressup';
const entryId = 'cyberdaddy-dressup';
const baselineURL = new URL('../compatibility/harness-0.2.2-rc.5.json', import.meta.url);
const oldVerified = new Set(['0.2.0-rc.2', '0.2.1-rc.2']);
const versionPattern = /^0\.2\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const hashPattern = /^[0-9a-f]{64}$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safePath = value => typeof value === 'string' && value.length > 0 && !value.startsWith('/')
  && !value.includes('\\') && value.split('/').every(part => part !== '..' && part !== '.' && part !== '');

export function fingerprintOf({ files, frontend }) {
  // Frontend bundle names are build artifacts. Compare the complete multiset of
  // bytes (with type), retaining duplicates so an added asset is never ignored.
  const code = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  const assets = frontend.map(row => `${row.path.endsWith('.css') ? 'css' : 'js'}:${row.sha256}`).sort();
  return createHash('sha256').update(JSON.stringify({ code, assets })).digest('hex');
}

function validFiles(value, requireContent = true) {
  return object(value) && (!requireContent || Object.keys(value).length > 0)
    && Object.entries(value).every(([path, sha]) => safePath(path) && typeof sha === 'string' && hashPattern.test(sha));
}
function validFrontend(value, requireContent = true) {
  return Array.isArray(value) && (!requireContent || value.length > 0)
    && value.every(row => object(row) && safePath(row.path) && /\.(?:js|mjs|css)$/.test(row.path) && hashPattern.test(row.sha256))
    && new Set(value.map(row => row.path)).size === value.length;
}
function blocked(version, reason, changedFiles = [], fingerprint = null) {
  return { compatible: false, version: typeof version === 'string' ? version : null,
    mode: 'blocked', fingerprint, reason, changedFiles };
}

/** Pure decision boundary. This is not a claim that an unseen release was manually tested. */
export function assessCompatibilitySnapshot(snapshot, baseline) {
  const version = snapshot?.version;
  if (!object(snapshot) || snapshot.schema !== 1 || typeof version !== 'string' || !versionPattern.test(version)) {
    return blocked(version, '此 Harness 版本不在可自动检查的 0.2 系列内，需维护者适配。');
  }
  if (snapshot.runtimeVersion !== version) return blocked(version, '应用版本与运行时版本不一致，可能正在更新；稍后重新检查。');
  if (snapshot.officialCompatible !== true) return blocked(version, '官方兼容检查未通过；未授予兼容豁免。');
  if (oldVerified.has(version)) {
    return { compatible: true, version, mode: 'verified-version', fingerprint: `verified:${version}`,
      reason: '此精确版本已验证，官方兼容检查通过。', changedFiles: [] };
  }
  if (!object(baseline) || baseline.schema !== 1 || baseline.version !== '0.2.2-rc.5'
    || !validFiles(baseline.files) || !validFrontend(baseline.frontend)) {
    return blocked(version, '仓库内的兼容基线缺失或损坏，请重新获取完整发布版本。');
  }
  if (!validFiles(snapshot.files, false) || !validFrontend(snapshot.frontend, false)
    || !Array.isArray(snapshot.missingFiles) || !snapshot.missingFiles.every(safePath)) {
    return blocked(version, '无法完整读取 Harness 接入代码，已暂停自动恢复。');
  }
  const changed = new Set(snapshot.missingFiles);
  for (const path of new Set([...Object.keys(baseline.files), ...Object.keys(snapshot.files)])) {
    if (baseline.files[path] !== snapshot.files[path]) changed.add(path);
  }
  const assetsOf = rows => rows.map(row => `${row.path.endsWith('.css') ? 'css' : 'js'}:${row.sha256}`).sort();
  if (JSON.stringify(assetsOf(snapshot.frontend)) !== JSON.stringify(assetsOf(baseline.frontend))) {
    changed.add('dsh-web-frontend/dist/**/*.{js,css}');
  }
  const fingerprint = fingerprintOf(snapshot);
  if (changed.size) return blocked(version, '关键接入代码或启动/界面资源已变化，需适配后再恢复。', [...changed].sort(), fingerprint);
  const verified = version === baseline.version;
  return { compatible: true, version, mode: verified ? 'verified-version' : 'matching-fingerprint', fingerprint,
    reason: verified ? '已验证版本的接入代码完整，官方兼容检查通过。'
      : '接入代码与已验证版本完全一致，官方兼容检查通过；此新版尚未人工全功能验收。', changedFiles: [] };
}

/** Add one exact locally checked version; the source manifest is never changed. */
export function candidateManifest(manifest, version) {
  if (typeof version !== 'string' || !versionPattern.test(version)) throw new Error('无法加入非精确的 Harness 版本。');
  const copy = structuredClone(manifest);
  const append = value => [...new Set([...String(value).split('||').map(s => s.trim()).filter(Boolean), version])].join(' || ');
  if (Object.hasOwn(copy.engines ?? {}, 'dsh')) copy.engines.dsh = append(copy.engines.dsh);
  for (const key of Object.keys(copy.peerDependencies ?? {})) {
    if (key === '@deepseek-ai/dsh' || key.startsWith('@deepseek-ai/dsh-')) copy.peerDependencies[key] = append(copy.peerDependencies[key]);
  }
  return copy;
}

/** Read only this plugin's selection, never return the rest of a user's profile. */
export function assessPluginSelection({ manifest, patches, linkedRoot } = {}) {
  const dependency = manifest?.dependencies?.[pluginName];
  const installed = typeof dependency === 'string' && dependency.length > 0;
  const result = { installed, enabled: false, ...(installed ? { dependency } : {}),
    ...(typeof linkedRoot === 'string' ? { linkedRoot } : {}) };
  if (!installed) return { ...result, reason: '换装器未安装或已被卸载，不自动重新安装。' };
  const bundles = manifest?.dsh?.profile?.bundles;
  if (!Array.isArray(bundles) || !bundles.includes(pluginName)) {
    return { ...result, reason: '换装器已在原生插件管理器中停用，不自动重新启用。' };
  }
  if (!Array.isArray(patches)) return { ...result, reason: '无法安全解析本地插件开关，暂停自动恢复。' };
  let disabled = false;
  for (const patch of patches) {
    if (!object(patch)) return { ...result, reason: '本地插件配置格式异常，暂停自动恢复。' };
    if (Object.hasOwn(patch, 'insert')) {
      // Duplicate/moved entries cannot be interpreted safely without composing all
      // user bundles. Never turn an ambiguous customized configuration back on.
      const containsTarget = rows => Array.isArray(rows) && rows.some(row => object(row)
        && (row.id === entryId || row.name === pluginName || containsTarget(row.config)));
      if (containsTarget(patch.insert) || patch.id === entryId) {
        return { ...result, reason: '换装器入口存在自定义结构，暂停自动恢复。' };
      }
      continue;
    }
    if (patch.id !== entryId || (patch.name && patch.name !== pluginName)) continue;
    if (Object.hasOwn(patch, 'group') && patch.group !== false && patch.group !== null) {
      return { ...result, reason: '换装器入口被自定义覆盖，暂停自动恢复。' };
    }
    if (Object.hasOwn(patch, 'disabled')) {
      if (![true, false, null].includes(patch.disabled)) return { ...result, reason: '换装器开关使用动态表达式，暂停自动恢复。' };
      disabled = patch.disabled === true;
    }
  }
  return { ...result, enabled: !disabled,
    reason: disabled ? '换装器入口已停用，不自动重新启用。' : '换装器仍处于用户选择启用的状态。' };
}

async function runWorker({ app, profile, version, timeoutMs = 15000 }) {
  const args = ['--expose-internals', fileURLToPath(new URL('./compatibility-worker.mjs', import.meta.url)), '--app', app];
  if (profile !== undefined) args.push('--selection', '--profile', profile);
  else args.push('--version', version);
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  // Do not inherit debugging/preload hooks into a supposedly read-only probe.
  delete env.NODE_OPTIONS; delete env.ELECTRON_NO_ASAR; delete env.ELECTRON_LOG_ASAR_READS;
  const { stdout } = await execute(join(app, 'Contents/MacOS/DeepSeek Harness'), args,
    { env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, killSignal: 'SIGKILL' });
  return JSON.parse(stdout.trim());
}

export async function inspectCompatibility({ app = process.env.HARNESS_APP || '/Applications/DeepSeek Harness.app', timeoutMs } = {}) {
  if (process.platform !== 'darwin') return blocked(null, '自动兼容检查目前只验证 macOS 官方客户端。');
  let version;
  try {
    const info = await execute('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', join(app, 'Contents/Info.plist')],
      { encoding: 'utf8', timeout: 3000, maxBuffer: 4096 });
    version = info.stdout.trim();
    if (!versionPattern.test(version)) return blocked(version, '此 Harness 版本不在可自动检查的 0.2 系列内，需维护者适配。');
    const snapshot = await runWorker({ app, version, timeoutMs });
    const baseline = JSON.parse(readFileSync(baselineURL, 'utf8'));
    return assessCompatibilitySnapshot(snapshot, baseline);
  } catch (error) {
    return blocked(version, error?.killed || error?.code === 'ETIMEDOUT'
      ? '兼容检查超时，未改动插件；稍后重新检查。' : '无法读取完整的 Harness 应用或兼容基线，未改动插件。');
  }
}

export async function inspectPluginSelection({ app = process.env.HARNESS_APP || '/Applications/DeepSeek Harness.app', profile, timeoutMs } = {}) {
  if (typeof profile !== 'string' || !profile) return { installed: false, enabled: false, reason: '未指定原生桌面配置目录。' };
  try { return await runWorker({ app, profile, timeoutMs }); }
  catch { return { installed: false, enabled: false, reason: '无法安全读取换装器启用状态，暂停自动恢复。' }; }
}
