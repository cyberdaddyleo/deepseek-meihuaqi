import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Official resource layouts: 0.2.1-rc.2 first, then 0.2.0-rc.2.
export function resolvePnpm(resources) {
  for (const relative of [
    'runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs',
    'runtime/pnpm/bin/pnpm.mjs',
  ]) {
    const file = join(resources, relative);
    if (existsSync(file)) return file;
  }
  throw new Error('官方 Harness 的 pnpm 运行文件缺失，请检查官方应用安装是否完整。');
}
