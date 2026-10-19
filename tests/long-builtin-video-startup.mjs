// Real decoding regression for the former 15-second playback / 30-second
// abandonment cutoffs using the complete shipped 550C movie. Exercise one full
// long playback rather than replaying it for every failure-path test. Only the
// invalid custom fixture has clocks stretched in memory; no asset is rewritten.
// The production module is bundled in memory.
import { chromium } from 'playwright';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../scripts/paths.mjs';

function stretchedMovie(factor) {
  const movie = Buffer.from(readFileSync(join(root, 'assets/whalegirl-startup.mp4')));
  function visit(start = 0, end = movie.length) {
    for (let at = start; at + 8 <= end;) {
      const size = movie.readUInt32BE(at), kind = movie.toString('ascii', at + 4, at + 8);
      assert.ok(size >= 8 && at + size <= end);
      if (['moov', 'trak', 'mdia'].includes(kind)) visit(at + 8, at + size);
      if (kind === 'mvhd' || kind === 'mdhd') {
        const offset = at + (movie[at + 8] === 1 ? 28 : 20);
        movie.writeUInt32BE(Math.round(movie.readUInt32BE(offset) / factor), offset);
      }
      at += size;
    }
  }
  visit(); return movie;
}
const longMovie = readFileSync(join(root,'assets/550c-startup.mp4')), overImportLimit = stretchedMovie(20);
const bundle = await build({stdin:{contents:'export { mountVideoStartup } from "./plugin/video-startup.mjs";',resolveDir:root},bundle:true,format:'iife',globalName:'StartupFixture',platform:'browser',write:false});
const html = '<!doctype html><body><main id="root"><div data-dsh-boot><div data-dsh-boot-spinner></div></div></main></body>';
const server = createServer((req, res) => {
  if (req.url.startsWith('/movie')) { res.setHeader('Content-Type', 'video/mp4'); res.end(req.url.includes('over-limit') ? overImportLimit : longMovie); }
  else { res.setHeader('Content-Type', 'text/html'); res.end(html); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
async function fixture(custom = false) {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(custom => {
    globalThis.__visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {configurable:true,get:() => globalThis.__visibility});
    const trace = window.trace = {created:[],revoked:[],ended:false,video:null,duration:null};
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const value = create(blob); trace.created.push(value); return value; };
    URL.revokeObjectURL = value => { trace.revoked.push(value); return revoke(value); };
    const fallback = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="30" fill="#8ac"/></svg>');
    StartupFixture.mountVideoStartup({name:'长片回归',custom,asset:custom?'/movie-over-limit':'/movie',preview:fallback}, path => path, fallback);
    const video = trace.video = document.querySelector('video');
    video.addEventListener('loadedmetadata', () => { trace.duration = video.duration; });
    video.addEventListener('ended', () => { trace.ended = true; trace.endedTime = video.currentTime; trace.audioBytes = video.webkitAudioDecodedByteCount; });
  }, custom);
  return page;
}
async function cleaned(page, timeout = 1500) {
  await page.waitForFunction(() => !document.querySelector('[data-cyber-video-startup]'), null, {timeout});
  const trace = await page.evaluate(() => ({...window.trace,video:undefined,src:window.trace.video.getAttribute('src'),paused:window.trace.video.paused}));
  assert.deepEqual(trace.revoked,trace.created,'every allocated Blob is released');
  assert.equal(trace.src,null); assert.equal(trace.paused,true);
  return trace;
}
try {
  browser = await chromium.launch({headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  const long = await fixture();
  await long.waitForFunction(() => document.querySelector('video')?.currentTime > .1);
  assert.ok(await long.evaluate(() => window.trace.duration > 35),'decoder recognizes a movie longer than both former cutoffs');
  await long.evaluate(() => { document.querySelector('#root').innerHTML = '<div contenteditable="true">保留初始化草稿</div>'; });
  const full = await cleaned(long,45000);
  assert.equal(full.ended,true,'a long built-in movie must reach its natural end after native readiness, beyond 15s and 30s');
  assert.ok(full.endedTime > 35);
  assert.ok(full.audioBytes > 0,'the real 550C soundtrack is decoded');
  assert.equal(await long.locator('[contenteditable]').innerText(),'保留初始化草稿');
  await long.close(); console.log('550C built-in: full >35-second real decode with audio, native readiness and cleanup PASS');

  for (const action of ['stalled','skip','native-error','media-error']) {
    const page = await fixture();
    await page.waitForFunction(() => document.querySelector('video')?.currentTime > .1);
    if (action === 'stalled') await page.locator('video').evaluate(v => v.pause());
    if (action === 'skip') await page.locator('.cyber-boot-skip').click();
    if (action === 'native-error') await page.evaluate(() => document.querySelector('[data-dsh-boot-spinner]').replaceWith(Object.assign(document.createElement('p'), {textContent:'原生初始化错误'})));
    if (action === 'media-error') await page.locator('video').evaluate(v => v.dispatchEvent(new Event('error')));
    const trace = await cleaned(page,action === 'stalled' ? 11000 : action === 'media-error' ? 5000 : 1500);
    assert.equal(trace.ended,false,'failure and skip are never false natural completion');
    if (action === 'native-error') assert.equal(await page.getByText('原生初始化错误').isVisible(),true);
    else assert.equal(await page.locator('[data-dsh-boot-spinner]').count(),1,'native loading remains after decoration exits');
    await page.close(); console.log(`long built-in: ${action} and cleanup PASS`);
  }
  const invalid = await fixture(true);
  const rejected = await cleaned(invalid,5000);
  assert.equal(rejected.ended,false);
  assert.equal(await invalid.locator('[data-dsh-boot-spinner]').count(),1);
  await invalid.close(); console.log('custom video: >120-second import remains rejected during playback PASS');
} finally {
  await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
}
