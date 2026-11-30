// CSS rendering regression fixtures, NOT a real Harness desktop/UI test.
// The two minimal DOMs model the verified pre-0.2.2 and 0.2.2-rc.5 shell
// hierarchy. No Harness instance, backend, user settings or drafts are touched.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {wallpaperCss} from '../src/wallpaper-theme.mjs';

const themes=['whalegirl','cyberdad','geek'];
const origin='http://harness-layout.test';
const nativeColor='rgb(8, 18, 31)';
const nativeCss=`
:root { --dsw-alias-bg-base: #08121f; }
html, body { margin: 0; height: 100%; }
[data-slot] { display: contents; }
.fixture-frame { height: 800px; display: flex; background: var(--dsw-alias-bg-base); }
.fixture-sidebar { width: 240px; flex: none; }
.fixture-center, .fixture-main { flex: 1; display: flex; min-width: 0; }
[data-layout="old"] .fixture-main,
[data-platform="darwin"] .fixture-center { background: var(--dsw-alias-bg-base); }
.fixture-conversation { flex: 1; background: var(--dsw-alias-bg-base); }
[data-conversation-content] { min-height: 500px; }
[data-composer-card] { margin: 80px; padding: 16px; }
[data-composer-input] { min-height: 40px; }
`;
function fixture(layout) {
 const main=`<div class="fixture-main"><div data-slot="main"><div class="fixture-conversation" data-phase="hero"><div data-conversation-content data-content-phase="hero"><div data-composer-card><div data-composer-input contenteditable="true" role="textbox">保留这个未发送草稿</div></div></div></div></div></div>`;
 return `<!doctype html><html data-platform="darwin" data-layout="${layout}"><head><meta charset="utf-8"></head><body><div data-slot="root"><div class="fixture-frame"><div class="fixture-sidebar"><div data-slot="sidebar"></div></div>${layout==='new'?`<div class="fixture-center">${main}</div>`:main}<div data-shell-overlay></div></div></div></body></html>`;
}
const images=new Map(await Promise.all(themes.map(async theme=>[`${theme}-wallpaper`,await readFile(new URL(`../assets/${theme}-wallpaper.png`,import.meta.url))])));
const browser=await chromium.launch({headless:true});
try {
 const page=await browser.newPage({viewport:{width:1200,height:800}});
 let layout='old';
 await page.route(`${origin}/**`,async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:fixture(layout)});
  if(url.pathname==='/api/cyberdaddy/builtin'&&images.has(url.searchParams.get('id')))return route.fulfill({contentType:'image/png',body:images.get(url.searchParams.get('id'))});
  await route.abort();
 });
 for(layout of ['old','new']) {
  await page.goto(origin);
  await page.addStyleTag({content:nativeCss});
  await page.addStyleTag({content:wallpaperCss});
  const input=await page.locator('[data-composer-input]').elementHandle();
  for(const theme of themes) {
   await page.evaluate(theme=>document.documentElement.setAttribute('data-cyber-theme',theme),theme);
   const state=await page.evaluate(async()=>{
    const frame=document.querySelector('[data-slot="root"] > div:has(> [data-shell-overlay])');
    const background=getComputedStyle(frame).backgroundImage;
    const url=background.match(/^url\("(.*)"\)$/)?.[1];
    const image=new Image();image.src=url;await image.decode();
    const ancestors=[];
    for(let el=document.querySelector('[data-slot="main"]').parentElement;el&&el!==frame;el=el.parentElement) {
     const css=getComputedStyle(el);ancestors.push({className:el.className,background:css.backgroundColor,image:css.backgroundImage});
    }
    return {background,dimensions:[image.naturalWidth,image.naturalHeight],ancestors,conversation:getComputedStyle(document.querySelector('[data-phase]')).backgroundColor};
   });
   assert.ok(state.background.includes(`${theme}-wallpaper`),`${layout}/${theme}: frame uses the real wallpaper URL`);
   assert.ok(state.dimensions.every(n=>n>0),`${layout}/${theme}: bundled wallpaper decodes`);
   assert.ok(state.ancestors.length>0,`${layout}/${theme}: ancestor chain exists`);
   for(const el of state.ancestors) {
    assert.equal(el.background,'rgba(0, 0, 0, 0)',`${layout}/${theme}: ${el.className} must not cover the frame wallpaper`);
    assert.equal(el.image,'none',`${layout}/${theme}: ${el.className} has no opaque background image`);
   }
   assert.equal(state.conversation,'rgba(0, 0, 0, 0)',`${layout}/${theme}: real conversation anchor is transparent`);
   assert.equal(await input.evaluate(el=>el===document.querySelector('[data-composer-input]')),true,`${layout}/${theme}: applying theme preserves input node`);
   assert.equal(await input.innerText(),'保留这个未发送草稿');
   await page.evaluate(()=>document.documentElement.removeAttribute('data-cyber-theme'));
   const restored=await page.evaluate(()=>({frameImage:getComputedStyle(document.querySelector('.fixture-frame')).backgroundImage,surface:getComputedStyle(document.querySelector('.fixture-center')||document.querySelector('.fixture-main')).backgroundColor}));
   assert.equal(restored.frameImage,'none',`${layout}/${theme}: removing marker releases wallpaper`);
   assert.equal(restored.surface,nativeColor,`${layout}/${theme}: removing marker restores native opaque background`);
   assert.equal(await input.evaluate(el=>el===document.querySelector('[data-composer-input]')),true,`${layout}/${theme}: removing theme preserves input node`);
   assert.equal(await input.innerText(),'保留这个未发送草稿');
   console.log(`PASS fixture ${layout}/${theme}: decoded ${state.dimensions.join('x')} wallpaper, transparent shell, restored native background, same draft node`);
  }
 }
 console.log('CSS layout fixtures PASS (not native desktop verification)');
} finally {
 await browser.close();
}
