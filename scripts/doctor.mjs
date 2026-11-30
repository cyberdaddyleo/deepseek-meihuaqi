import {existsSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
export const supported=['0.2.0-rc.2','0.2.1-rc.2','0.2.2-rc.5'];
export async function doctor({checkCompatibility=true,quiet=false}={}) {
 if(process.platform!=='darwin')throw new Error('目前仅验证 macOS 原生程序接入。');
 if(Number(process.versions.node.split('.')[0])<24)throw new Error('需要 Node.js 24+。');
 const app=process.env.HARNESS_APP||'/Applications/DeepSeek Harness.app';
 if(!existsSync(app))throw new Error('请先安装官方 DeepSeek Harness，并打开一次。');
 if(checkCompatibility) {
  const {inspectCompatibility}=await import('./compatibility.mjs');
  const result=await inspectCompatibility({app});
  if(!result.compatible)throw new Error(result.reason);
  if(!quiet)console.log(`环境通过：macOS ${process.arch} / Node ${process.versions.node} / 原生 Harness ${result.version}。${result.reason}`);
 }
 return app;
}
if(process.argv[1]&&existsSync(process.argv[1])&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
 try{await doctor();}catch(error){console.error(error.message);process.exitCode=1;}
}
