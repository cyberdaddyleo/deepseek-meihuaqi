import {spawnSync} from 'node:child_process';
import {homedir} from 'node:os';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const label='com.cyberdaddy.harness-dressup.autoreload';
const xml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
function options({root,home=homedir(),uid=process.getuid?.(),run=spawnSync,...rest}) {
 if(!isAbsolute(root||'')||!isAbsolute(home))throw new Error('自动检查服务需要完整项目路径和用户目录。');
 if(!Number.isSafeInteger(uid)||uid<0)throw new Error('无法确定当前用户，未修改后台服务。');
 root=resolve(root);home=resolve(home);
 return {...rest,root,home,uid,run,label,domain:`gui/${uid}`,target:`gui/${uid}/${label}`,plist:join(home,'Library/LaunchAgents',`${label}.plist`)};
}
function execute(o,args) {
 const result=o.run('/bin/launchctl',args,{encoding:'utf8',timeout:15000,maxBuffer:128*1024});
 if(result.error)throw new Error('后台服务命令未完成：'+result.error.message);
 return result;
}
function loaded(o) {
 const result=execute(o,['print',o.target]);
 if(result.status===0) {
  const argv=String(result.stdout||'').match(/(?:^|\n)[ \t]*arguments = \{\n([\s\S]*?)\n[ \t]*\}/)?.[1].split('\n').map(line=>line.trim());
  if(!argv||argv.length!==3||argv[1]!==join(o.root,'scripts/auto-cli.mjs')||argv[2]!=='tick')throw new Error('同名已装载后台服务属于其他项目或归属不明，未停止或替换。');
  return true;
 }
 if(/Could not find (?:specified )?service/i.test(result.stderr||''))return false;
 throw new Error('检查自动恢复后台服务失败：'+String(result.stderr||`exit ${result.status}`).trim().slice(0,300));
}
function ownedFile(o) {
 if(!existsSync(o.plist)) {
  // existsSync also reports false for dangling symlinks: inspect the path itself.
  try{if(lstatSync(o.plist).isSymbolicLink())throw new Error('后台服务文件不能是符号链接。');}
  catch(error){if(error.code!=='ENOENT')throw error;}
  return null;
 }
 const stat=lstatSync(o.plist);
 if(!stat.isFile()||stat.isSymbolicLink())throw new Error('后台服务配置必须是普通文件，不能是符号链接。');
 const parsed=o.run('/usr/bin/plutil',['-convert','json','-o','-',o.plist],{encoding:'utf8',timeout:5000,maxBuffer:128*1024});
 if(parsed.error||parsed.status!==0)throw new Error('无法确认现有后台服务配置归属，未修改。');
 let value;try{value=JSON.parse(parsed.stdout);}catch{throw new Error('无法确认现有后台服务配置归属，未修改。');}
 if(value.Label!==label||value.WorkingDirectory!==o.root||!Array.isArray(value.ProgramArguments)||value.ProgramArguments.length!==3||value.ProgramArguments[1]!==join(o.root,'scripts/auto-cli.mjs')||value.ProgramArguments[2]!=='tick') {
  throw new Error('同名自动检查服务属于其他项目或归属不明，请从原项目关闭后再启用。');
 }
 return {bytes:readFileSync(o.plist),mode:stat.mode&0o777};
}
function writeAtomic(file,bytes,mode=0o600) {
 const temporary=join(dirname(file),'.'+label+'-'+randomUUID()+'.tmp');
 try {writeFileSync(temporary,bytes,{mode,flag:'wx'});renameSync(temporary,file);}
 finally {rmSync(temporary,{force:true});}
}
function stop(o) {
 const result=execute(o,['bootout',o.target]);
 if(result.status!==0&&loaded(o))throw new Error('停止自动检查后台服务失败：'+String(result.stderr||`exit ${result.status}`).trim().slice(0,300));
 if(loaded(o))throw new Error('停止自动检查后台服务失败：服务仍在运行。');
}
function bootstrap(o) {
 const result=execute(o,['bootstrap',o.domain,o.plist]);
 if(result.status!==0)throw new Error('启动自动检查后台服务失败：'+String(result.stderr||`exit ${result.status}`).trim().slice(0,300));
 if(!loaded(o))throw new Error('启动自动检查后台服务失败：launchd 未装载服务。');
}
function content(o) {
 if(!isAbsolute(o.node||'')||!isAbsolute(o.app||'')||!isAbsolute(o.profile||''))throw new Error('自动检查服务需要完整 Node、Harness 和 profile 路径。');
 if(o.profile!==join(dirname(dirname(o.profile)),'profiles','desktop'))throw new Error('自动检查服务只使用原生 profiles/desktop 配置。');
 const log=join(o.root,'.local/auto-reload/launchd.log');
 return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${xml(o.node)}</string><string>${xml(join(o.root,'scripts/auto-cli.mjs'))}</string><string>tick</string></array>
  <key>WorkingDirectory</key><string>${xml(o.root)}</string>
  <key>EnvironmentVariables</key><dict><key>HARNESS_APP</key><string>${xml(o.app)}</string><key>DSH_HOME</key><string>${xml(dirname(dirname(o.profile)))}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>30</integer>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`;
}

// These helpers manage only the user's owned launchd job. Automatic-recovery
// preference/status and the native Harness profile belong to the caller.
export function getServiceStatus(input) {
 const o=options(input);const previous=ownedFile(o);
 return {label,plist:o.plist,installed:!!previous,loaded:loaded(o)};
}
export function enableAutoService(input) {
 const o=options(input), bytes=Buffer.from(content(o)), previous=ownedFile(o), wasLoaded=loaded(o);
 if(!previous&&wasLoaded)throw new Error('已有同名后台服务但无法确认归属，未接管或覆盖。');
 if(previous&&wasLoaded&&previous.bytes.equals(bytes))return {label,plist:o.plist,installed:true,loaded:true};
 mkdirSync(dirname(o.plist),{recursive:true,mode:0o700});
 mkdirSync(join(o.root,'.local/auto-reload'),{recursive:true,mode:0o700});
 if(wasLoaded)stop(o);
 try {
  writeAtomic(o.plist,bytes);bootstrap(o);
  return {label,plist:o.plist,installed:true,loaded:true};
 } catch(error) {
  const rollback=[];
  try{if(loaded(o))stop(o);}catch(e){rollback.push(e.message);}
  try{if(previous)writeAtomic(o.plist,previous.bytes,previous.mode);else rmSync(o.plist,{force:true});}
  catch(e){rollback.push('恢复后台服务配置失败：'+e.message);}
  if(previous&&wasLoaded)try{bootstrap(o);}catch(e){rollback.push('恢复旧后台服务失败：'+e.message);}
  throw new Error(error.message+(rollback.length?'；'+rollback.join('；'):''),{cause:error});
 }
}
export function disableAutoService(input) {
 const o=options(input), previous=ownedFile(o);
 if(loaded(o))stop(o);
 if(previous)rmSync(o.plist);
 return {label,plist:o.plist,installed:false,loaded:false};
}
