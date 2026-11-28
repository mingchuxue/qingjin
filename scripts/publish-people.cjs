#!/usr/bin/env node
/*
 青衿人民日报素材自动上线脚本（幂等，可重复运行）。
 流程：读 ready/ 未上线素材包 → 校验(schema/来源/核验记录/摘要限制) → 在origin/main的临时克隆里合并到 live/people-materials.json
      → 回归测试 → 普通commit+普通push → 轮询线上数据文件核验哈希 → 记录 state/published.json。
 只改 live/people-materials.json。失败时丢弃临时克隆，不推送、不记录已上线，开发树不受影响。
 退出码：0 成功/无新素材；1 失败且未发布；3 已推送但线上暂未核验到（再次运行会补核验，不会重复提交）。
 stdout只输出最后一行JSON摘要；日志在stderr。
*/
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process');
const DEV=path.resolve(__dirname,'..');
const P=require(path.join(DEV,'assets/people-core.js'));
const LIVE_REL='live/people-materials.json';
const DEFAULTS={inbox:'/workspace/qingjin-people-inbox',liveUrl:'https://mingchuxue.github.io/qingjin/live/people-materials.json',remote:null,dryRun:false,pollSeconds:900,pollInterval:15,skipTests:false,devTree:DEV};
const QUOTE_LIMIT=80;
function parseArgs(argv){const o={...DEFAULTS};for(let i=0;i<argv.length;i++){const a=argv[i],next=()=>{if(i+1>=argv.length)throw new Fail('参数缺少值：'+a);return argv[++i];};
 if(a==='--dry-run')o.dryRun=true;else if(a==='--inbox')o.inbox=path.resolve(next());else if(a==='--live-url')o.liveUrl=next();else if(a==='--remote')o.remote=next();else if(a==='--poll-seconds')o.pollSeconds=+next();else if(a==='--poll-interval')o.pollInterval=+next();else if(a==='--skip-tests')o.skipTests=true;else if(a==='--dev-tree')o.devTree=path.resolve(next());else if(a==='-h'||a==='--help'){console.error('用法：publish-people.sh [--dry-run] [--inbox DIR] [--poll-seconds N]\n  --dry-run  只校验、合并、跑测试，不commit/push');process.exit(0);}else throw new Fail('未知参数：'+a);}return o;}
class Fail extends Error{constructor(m,code=1){super(m);this.exitCode=code;}}
const log=(...x)=>console.error('['+new Date().toISOString()+']',...x);
const sha256=b=>crypto.createHash('sha256').update(b).digest('hex');
function run(cmd,args,opts={}){const r=cp.spawnSync(cmd,args,{encoding:'utf8',maxBuffer:64*1024*1024,...opts});if(r.error)throw new Fail(`${cmd} 无法执行：${r.error.message}`);if(r.status!==0&&!opts.allowFail)throw new Fail(`${cmd} ${args.join(' ')} 失败(${r.status})：${(r.stderr||r.stdout||'').trim().slice(-800)}`);return r;}
function git(cwd,...args){return run('git',args,{cwd}).stdout.trim();}
function atomicWrite(file,text){const tmp=file+'.tmp-'+process.pid;fs.writeFileSync(tmp,text);fs.renameSync(tmp,file);}
function readJson(file,fallback){if(!fs.existsSync(file)){if(fallback!==undefined)return fallback;throw new Fail('缺少文件：'+file);}try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){throw new Fail(`JSON无法解析：${file}（${e.message}）`);}}
function plainFile(file){const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink())throw new Fail('只接受普通文件，拒绝符号链接：'+file);return st;}

/* ---------- 校验 ---------- */
function quotedChars(text){let total=0;for(const re of [/“([^”]*)”/g,/「([^」]*)」/g,/『([^』]*)』/g,/"([^"]*)"/g]){for(const m of text.matchAll(re))total+=[...m[1]].length;}return total;}
function verifiedIds(inbox){const ids=new Set(),dir=path.join(inbox,'reviewed');if(!fs.existsSync(dir))return ids;
 for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.review.json'))){const file=path.join(dir,name);plainFile(file);let audit;try{audit=JSON.parse(fs.readFileSync(file,'utf8'));}catch{continue;}
  if(audit?.kind!=='qingjin-people-review'||!Array.isArray(audit.checks))continue;
  for(const c of audit.checks)if(c&&typeof c.id==='string'&&['officialPageRead','titleChecked','dateChecked','authorChecked','editionChecked','factsChecked','rightsChecked'].every(k=>c[k]===true))ids.add(c.id);}
 return ids;}
function validatePack(file,verified){
 const st=plainFile(file);if(st.size>P.MAX_BYTES)throw new Fail(`${path.basename(file)} 超过512KB`);
 const bytes=fs.readFileSync(file),m=path.basename(file).match(/^people-\d{4}-\d{2}-\d{2}-([0-9a-f]{12})\.json$/);
 if(!m)throw new Fail('素材包文件名不符合 people-YYYY-MM-DD-<12位哈希>.json：'+path.basename(file));
 let raw;try{raw=JSON.parse(bytes.toString('utf8'));}catch(e){throw new Fail(`${path.basename(file)} 不是合法JSON`);}
 const expected=sha256(JSON.stringify(raw,null,2)+'\n').slice(0,12);if(expected!==m[1])throw new Fail(`${path.basename(file)} 内容哈希与文件名不符（包被改动过？）`);
 let data;try{data=P.validate(raw);}catch(e){throw new Fail(`${path.basename(file)} 未通过schema/来源校验：${e.message}`);}
 for(const it of data.items){
  if(!/^https:\/\/paper\.people\.com\.cn\/rmrb\/pc\/content\/\d{6}\/\d{2}\/content_\d+\.html$/.test(it.url))throw new Fail(`${it.id} 来源链接不是人民日报官方数字报`);
  const q=quotedChars(it.summary);if(q>QUOTE_LIMIT)throw new Fail(`${it.id} 摘要中引号内原文累计${q}字，超过${QUOTE_LIMIT}字上限`);
  if(/https?:\/\/|www\./i.test(it.summary+it.title))throw new Fail(`${it.id} 标题/摘要含链接文本`);
  if(!verified.has(it.id))throw new Fail(`${it.id} 缺少完整的逐篇核验记录（reviewed/*.review.json）`);
 }
 return {name:path.basename(file),sha256:sha256(bytes),file,items:data.items};}

/* ---------- 合并 ---------- */
function mergeItems(existing,incoming){const result=P.preview(existing,incoming);return {merged:[...existing,...result.added],added:result.added,duplicates:result.duplicates,conflicts:result.conflicts};}
const sortItems=items=>[...items].sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)||a.id.localeCompare(b.id));
function liveText(items,generatedAt){const data={kind:'qingjin-people-materials',schemaVersion:1,generatedAt,items:sortItems(items)};P.validateLive(data);return JSON.stringify(data,null,2)+'\n';}
const bjNow=()=>new Date(Date.now()+8*3600000).toISOString().replace(/\.\d+Z$/,'+08:00');

/* ---------- 线上轮询 ---------- */
async function fetchLive(url){if(url.startsWith('file://'))return fs.readFileSync(new URL(url));const sep=url.includes('?')?'&':'?';const r=await fetch(`${url}${sep}t=${Date.now()}`,{headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error('HTTP '+r.status);return Buffer.from(await r.arrayBuffer());}
async function waitOnline(opts,expectedSha,expectedIds){const end=Date.now()+opts.pollSeconds*1000;let last='未取得';
 for(;;){try{const buf=await fetchLive(opts.liveUrl);const got=sha256(buf);last='线上哈希 '+got.slice(0,12);if(got===expectedSha){const data=P.validateLive(JSON.parse(buf.toString('utf8')));const have=new Set(data.items.map(i=>i.id));const missing=expectedIds.filter(id=>!have.has(id));if(missing.length)throw new Fail('线上哈希一致但缺少条目：'+missing.join(','));return {sha256:got,total:data.items.length};}}catch(e){if(e instanceof Fail)throw e;last=e.message;}
  if(Date.now()>=end)throw new Fail(`推送后${opts.pollSeconds}秒内线上数据未更新到期望版本（最后观测：${last}）。提交已推送，请稍后重跑本脚本补核验；不要重复手动提交。`,3);
  log('等待线上更新…',last);await new Promise(r=>setTimeout(r,opts.pollInterval*1000));}}

/* ---------- 主流程 ---------- */
async function main(){
 const opts=parseArgs(process.argv.slice(2));
 const stateDir=path.join(opts.inbox,'state');fs.mkdirSync(stateDir,{recursive:true});
 const lockFile=path.join(stateDir,'publish.lock');let lockFd;
 try{lockFd=fs.openSync(lockFile,'wx');fs.writeSync(lockFd,String(process.pid));}catch{
  const old=+fs.readFileSync(lockFile,'utf8')||0;let alive=false;try{process.kill(old,0);alive=old>0;}catch{}
  if(alive)throw new Fail('另一个发布进程正在运行（pid '+old+'）');fs.unlinkSync(lockFile);lockFd=fs.openSync(lockFile,'wx');fs.writeSync(lockFd,String(process.pid));}
 let work;
 try{return await publish(opts,stateDir);}
 finally{try{fs.closeSync(lockFd);fs.unlinkSync(lockFile);}catch{}}
}
async function publish(opts,stateDir){
 const publishedFile=path.join(stateDir,'published.json');
 const state=readJson(publishedFile,{kind:'qingjin-people-published',schemaVersion:1,packs:[]});
 if(state.kind!=='qingjin-people-published'||!Array.isArray(state.packs))throw new Fail('published.json 格式异常，拒绝继续');
 const done=new Set(state.packs.map(p=>p.sha256));
 const readyDir=path.join(opts.inbox,'ready');if(!fs.existsSync(readyDir))throw new Fail('缺少ready目录：'+readyDir);
 const files=fs.readdirSync(readyDir).filter(n=>/^people-.*\.json$/.test(n)).sort();
 const verified=verifiedIds(opts.inbox);
 const pending=[];for(const n of files){const f=path.join(readyDir,n);plainFile(f);if(done.has(sha256(fs.readFileSync(f))))continue;pending.push(validatePack(f,verified));}
 log(`ready素材包${files.length}个，未上线${pending.length}个`);
 if(!pending.length)return {status:'noop',message:'没有未上线素材包',pending:0,total:state.lastTotal??null};

 const remote=opts.remote||git(opts.devTree,'remote','get-url','origin');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'qingjin-publish-'));const clone=path.join(tmp,'repo');
 try{
  git(tmp,'clone','--quiet','--branch','main','--single-branch',remote,clone);
  const baseSha=git(clone,'rev-parse','HEAD');
  if(!/validateLive/.test(fs.readFileSync(path.join(clone,'assets/people-core.js'),'utf8')))throw new Fail('远端站点尚不含线上素材机制（缺 validateLive），请先发布1.6.1站点代码');
  const user=run('git',['config','user.name'],{cwd:opts.devTree,allowFail:true}).stdout.trim(),mail=run('git',['config','user.email'],{cwd:opts.devTree,allowFail:true}).stdout.trim();
  if(user)git(clone,'config','user.name',user);if(mail)git(clone,'config','user.email',mail);
  const liveFile=path.join(clone,LIVE_REL);
  let existing;if(fs.existsSync(liveFile)){existing=P.validateLive(readJson(liveFile)).items;}else{existing=P.validate(readJson(path.join(clone,'data/writing.json'))).items;log('线上数据文件尚不存在，以内置素材为种子');}
  const before=existing.length;let merged=existing;const added=[],conflicts=[],dups=[];
  for(const pack of pending){const r=mergeItems(merged,pack.items);merged=r.merged;added.push(...r.added);dups.push(...r.duplicates);conflicts.push(...r.conflicts);}
  for(const c of conflicts)log('内容冲突，保留线上旧条目、跳过：',c.id);
  const allIds=pending.flatMap(p=>p.items.map(i=>i.id));
  const record=(commit,live)=>{const next={...state,packs:[...state.packs,...pending.map(p=>({name:p.name,sha256:p.sha256,articles:p.items.length,publishedAt:bjNow(),commit}))],lastTotal:live.total,lastLiveSha256:live.sha256,lastCommit:commit,lastPublishedAt:bjNow()};atomicWrite(publishedFile,JSON.stringify(next,null,2)+'\n');};
  const summarize=(extra)=>({pending:pending.length,packs:pending.map(p=>p.name),newItems:added.length,duplicates:dups.length,conflictsSkipped:conflicts.map(c=>c.id),...extra});
  if(!added.length){
   // 条目已在远端数据文件里（例如上次推送后核验超时）：只补做线上核验与记录。
   const cur=fs.readFileSync(liveFile);const sha=sha256(cur);
   log('没有新增条目，核验线上是否已是远端main版本');
   if(opts.dryRun)return {status:'dry-run-noop',...summarize({total:before})};
   const live=await waitOnline(opts,sha,existing.filter(i=>allIds.includes(i.id)).map(i=>i.id));record(baseSha,live);
   return {status:'recorded-already-live',...summarize({total:live.total,commit:baseSha,liveSha256:live.sha256})};
  }
  const text=liveText(merged,bjNow());fs.mkdirSync(path.dirname(liveFile),{recursive:true});fs.writeFileSync(liveFile,text);
  const sha=sha256(text);
  // 只允许改素材数据文件
  const changed=git(clone,'status','--porcelain','--untracked-files=all').split('\n').filter(Boolean).map(l=>l.slice(3));
  if(changed.length!==1||changed[0]!==LIVE_REL)throw new Fail('检测到素材数据以外的改动：'+changed.join(', '));
  if(/keystore|storePassword|keyPassword|local\.properties|BEGIN [A-Z ]*PRIVATE KEY|sk-[A-Za-z0-9]{16,}/i.test(text))throw new Fail('素材数据疑含密钥/签名相关字样，拒绝提交');
  // SW缓存：线上素材不在预缓存里；确认重新生成预缓存清单后sw.js不变，否则说明改了预缓存资源，拒绝自动发布。
  run('node',['tests/update-precache.cjs'],{cwd:clone});
  const after=git(clone,'status','--porcelain','--untracked-files=all').split('\n').filter(Boolean).map(l=>l.slice(3));
  if(after.length!==1||after[0]!==LIVE_REL)throw new Fail('预缓存清单会因本次改动变化（'+after.join(', ')+'），超出仅素材数据范围，拒绝自动发布');
  if(!opts.skipTests){
   const nm=path.join(opts.devTree,'node_modules');if(!fs.existsSync(nm))throw new Fail('开发树缺少node_modules，无法跑测试（先在开发树执行 npm ci）');
   fs.symlinkSync(nm,path.join(clone,'node_modules'),'dir');
   log('运行回归测试…');const t=run('npm',['test','--silent'],{cwd:clone,allowFail:true});if(t.status!==0)throw new Fail('回归测试失败，未发布：'+(t.stdout+t.stderr).split('\n').filter(l=>/✖|not ok|fail/.test(l)).slice(0,8).join(' | '));
   // 用真实前端校验器再验一次合并后的文件，且确认内置数据未被改动
   if(git(clone,'status','--porcelain','--untracked-files=all').split('\n').filter(l=>l&&!l.includes('node_modules')).length!==1)throw new Fail('测试后工作区出现额外改动');
  }
  const ids=added.map(i=>i.id);
  if(opts.dryRun)return {status:'dry-run',...summarize({total:merged.length,liveSha256:sha,wouldAdd:ids})};
  git(clone,'add','--',LIVE_REL);
  git(clone,'commit','--quiet','-m',`更新人民日报素材数据：新增${added.length}篇，共${merged.length}篇`);
  const commit=git(clone,'rev-parse','HEAD');
  // 普通push：远端若已前进会被拒绝，不会强推或改写历史。
  const push=run('git',['push','origin','HEAD:main'],{cwd:clone,allowFail:true});
  if(push.status!==0)throw new Fail('git push 被拒绝或失败（未强推）：'+(push.stderr||'').trim().slice(-500));
  log('已推送',commit);
  let live;try{live=await waitOnline(opts,sha,allIds);}catch(e){throw e;}
  record(commit,live);
  // 同步开发树（仅当干净且在main，快进）
  let sync='skipped';try{const clean=git(opts.devTree,'status','--porcelain').trim()==='';const br=git(opts.devTree,'rev-parse','--abbrev-ref','HEAD');if(clean&&br==='main'&&!opts.remote){git(opts.devTree,'pull','--quiet','--ff-only','origin','main');sync='fast-forwarded';}else sync='开发树有改动或不在main，未同步';}catch(e){sync='同步失败：'+e.message;}
  return {status:'published',...summarize({total:live.total,commit,liveSha256:live.sha256,addedIds:ids,devTreeSync:sync})};
 } finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
main().then(r=>{console.log(JSON.stringify({ok:true,...r}));process.exit(0);}).catch(e=>{const code=e instanceof Fail?e.exitCode:1;log('失败：'+e.message);console.log(JSON.stringify({ok:false,error:e.message,exitCode:code,published:code===3}));process.exit(code);});
