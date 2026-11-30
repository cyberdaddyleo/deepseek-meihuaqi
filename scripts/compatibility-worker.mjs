// Runs only in the installed app's ASAR-aware Node mode. No profile loading,
// plugin importing, install operations, exemption writes, or filesystem writes.
import { readFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { assessPluginSelection, candidateManifest, fingerprintOf } from './compatibility.mjs';

const arg = name => process.argv[process.argv.indexOf(name) + 1];
const app = arg('--app');
const runtime = join(app, 'Contents/Resources/app.asar/dsh');
const packages = join(runtime, 'node_modules/@deepseek-ai');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const scope = [
  ['dsh-app-boot', ['src', 'lib']],
  ['dsh-plugin-manager', ['src', 'lib']],
  ['dsh-host-webserver', ['src', 'lib']],
  ['dsh-client-connection', ['src', 'lib']],
  ['dsh-client-ui-theme', ['src', 'lib']],
  ['dsh-client-ui-settings', ['src', 'lib']],
  ['dsh-client-ui-layout', ['src', 'lib']],
  ['dsh-client-ui-conversation', ['src', 'lib']],
  ['dsh-web-fetch-http', ['src', 'lib']],
  ['dsh-web-frontend', ['src']],
  ['dsh-desktop-host', ['lib']],
  ['dsh-hmr', ['src', 'lib']],
  ['cordis-plugin-include', ['src', 'lib']],
  ['cordis-plugin-loader', ['src', 'lib']],
];

function walk(dir, predicate) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules') return [];
    const file = join(dir, entry.name);
    return entry.isDirectory() ? walk(file, predicate) : predicate(file) ? [file] : [];
  });
}

async function snapshot() {
  const files = {}, missingFiles = [];
  for (const [name, dirs] of scope) {
    for (const dir of dirs) {
      const folder = join(packages, name, dir);
      if (!existsSync(folder)) { missingFiles.push(`${name}/${dir}`); continue; }
      const members = walk(folder, file => /\.(?:js|mjs|cjs|ts|tsx|css)$/.test(file) && !file.endsWith('.d.ts'));
      if (!members.length) missingFiles.push(`${name}/${dir}`);
      for (const file of members) files[relative(packages, file)] = sha256(readFileSync(file));
    }
  }
  const dist = join(packages, 'dsh-web-frontend/dist');
  const frontend = existsSync(dist) ? walk(dist, file => /\.(?:js|mjs|css)$/.test(file))
    .map(file => ({ path: relative(dist, file), sha256: sha256(readFileSync(file)) })) : [];
  if (!frontend.length) missingFiles.push('dsh-web-frontend/dist');
  const official = await import(pathToFileURL(join(packages, 'dsh-app-boot/lib/index.js')));
  const runtimeVersion = official.getDshRuntimeVersion();
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
  const version = arg('--version');
  const candidate = candidateManifest(manifest, version);
  // The empty exemption map is intentional. The installer repeats this same
  // official admission check before it writes the actual managed package link.
  const officialCompatible = official.evaluatePluginCompatibility(candidate, {}, runtimeVersion) === undefined;
  const result = { schema: 1, version, runtimeVersion, officialCompatible,
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))),
    frontend: frontend.sort((a, b) => a.path.localeCompare(b.path)), missingFiles };
  return { ...result, fingerprint: fingerprintOf(result) };
}

function selection() {
  const profile = arg('--profile');
  const manifest = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  let linkedRoot;
  try { linkedRoot = realpathSync(join(profile, 'node_modules/@cyberdaddy/harness-dressup')); } catch { /* broken link is repairable */ }
  const patch = join(profile, 'cordis.patch.yml');
  let patches = [];
  if (existsSync(patch)) {
    const require = createRequire(join(packages, 'dsh-plugin-manager/package.json'));
    const { parseDocument } = require('yaml');
    const document = parseDocument(readFileSync(patch, 'utf8'), { uniqueKeys: true });
    // YAML's core schema does not evaluate !!js or custom tags. Unknown tags,
    // aliases with excessive expansion, and invalid syntax fail closed.
    patches = document.errors.length || document.warnings.length ? null : document.toJS({ maxAliasCount: 100 });
  }
  return assessPluginSelection({ manifest, patches, linkedRoot });
}

try {
  const result = process.argv.includes('--selection') ? selection() : await snapshot();
  process.stdout.write(JSON.stringify(result));
} catch {
  // Never echo profile contents, paths, command lines, or ambient credentials.
  process.stdout.write(JSON.stringify(process.argv.includes('--selection')
    ? { installed: false, enabled: false, reason: '无法安全解析换装器状态，暂停自动恢复。' }
    : { schema: 1, version: arg('--version'), officialCompatible: false }));
}
