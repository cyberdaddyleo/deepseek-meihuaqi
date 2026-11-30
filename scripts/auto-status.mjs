import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAutoStatus } from './auto-reload.mjs';
import { getServiceStatus as readServiceStatus } from './auto-service.mjs';

const graceMs = 120000;
function readRecord(root, name) {
  try { return JSON.parse(readFileSync(join(root, '.local/auto-reload', name + '.json'), 'utf8')); }
  catch { return null; }
}
function recent(value, now) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time <= now && now - time <= graceMs;
}

/** Read-only health overlay: the saved preference is separate from a live job. */
export async function inspectAutoStatus(root, { getServiceStatus = readServiceStatus, now = Date.now } = {}) {
  const state = getAutoStatus(root);
  if (!state.enabled) return state;
  const failure = message => ({ ...state, status: 'error', message });
  try {
    const service = await getServiceStatus({ root });
    if (!service?.installed || !service?.loaded) {
      return failure('自动检查已开启，但后台服务未装载。请重新开启自动检查。');
    }
    const instant = now();
    if (!Number.isFinite(instant)) throw new Error('invalid clock');
    const heartbeat = readRecord(root, 'heartbeat');
    if (recent(heartbeat?.checkedAt, instant)) return state;
    const config = readRecord(root, 'config');
    // Older configurations have no enable timestamp. Their recorded check time
    // permits the same bounded startup grace without writing or starting a job.
    const enabledAt = config?.enabledAt ?? state.checkedAt;
    if (recent(enabledAt, instant)) return state;
    return failure('后台检查已超过 120 秒未响应。请重新开启自动检查，并检查本机服务日志。');
  } catch {
    // launchctl and filesystem errors can contain private paths or environment
    // data. Keep those out of the native settings response.
    return failure('无法确认自动检查后台服务状态。请稍后重试或重新开启自动检查。');
  }
}
