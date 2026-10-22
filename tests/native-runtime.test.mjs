import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { resolvePnpm } from '../scripts/native-runtime.mjs';

test('official installer resolves the new resource layout and retains the old layout fallback',()=>{
 const resources=mkdtempSync(join(tmpdir(),'harness-runtime-'));
 const oldPath=join(resources,'runtime/pnpm/bin/pnpm.mjs');
 const newPath=join(resources,'runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs');
 try {
  assert.throws(()=>resolvePnpm(resources),/运行文件缺失/);
  mkdirSync(dirname(oldPath),{recursive:true});writeFileSync(oldPath,'');
  assert.equal(resolvePnpm(resources),oldPath);
  mkdirSync(dirname(newPath),{recursive:true});writeFileSync(newPath,'');
  assert.equal(resolvePnpm(resources),newPath);
  rmSync(oldPath);assert.equal(resolvePnpm(resources),newPath);
 } finally { rmSync(resources,{recursive:true,force:true}); }
});
