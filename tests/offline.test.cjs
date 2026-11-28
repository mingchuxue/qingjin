const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('fs'),path=require('path'),{execFileSync}=require('node:child_process');
const {worker,root}=require('./sw-support.cjs');
test('PWA校验完整快照后切换，升级仅清青衿缓存，不删学习记录或其他App',async()=>{
 const w=worker();await w.caches.open('qingjin-v23');await w.caches.open('qingjin-v24');await w.caches.open('qingjin-v25');await w.caches.open('other-app-v1');
 await w.lifecycle('install');a.equal(w.skipped,1);const current=(await w.caches.keys()).find(key=>/^qingjin-v28-[a-f0-9]{12}$/.test(key));a.ok(current);
 const walk=dir=>fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(dir+'/'+e.name):[dir+'/'+e.name]);
 for(const relative of ['assets/usage.js','assets/usage-config.js','assets/pwa-updates.js',...walk('data').filter(f=>f.endsWith('.json')),...walk('assets/katex').filter(f=>f.endsWith('.woff2'))])a.ok(w.cached.includes(new URL(relative,w.scope).href),relative);
 await w.lifecycle('activate');a.deepEqual((await w.caches.keys()).sort(),[current,'other-app-v1'].sort());a.equal(w.claimed,1);a.equal(w.messages.length,1);a.match(await(await w.request('./')).text(),/assets\/usage.js/);a.match(await(await w.request('assets\/app.js')).text(),/people-live-sw28/);
});
test('快照命中不做逐文件后台刷新；离线完整可用，POST/跨域/管理接口不缓存',async()=>{
 const w=worker();await w.lifecycle('install');const before=w.requests.length,expected=fs.readFileSync(path.join(root,'assets/app.js'),'utf8');
 a.equal(await(await w.request('assets/app.js')).text(),expected);a.equal(w.requests.length,before);
 w.offline();a.equal(await(await w.request('assets/app.js')).text(),expected);a.equal((await w.request('missing.json')).status,503);a.equal(await w.request('api','POST'),null);
 const count=w.cached.length;await w.request('v1/admin/summary');a.equal(w.cached.length,count);
 let touched=false;w.events.fetch({request:new Request('http://other.example/x'),respondWith:()=>touched=true});a.equal(touched,false);
});
test('安装遇到错误文件/离线不激活、不污染原快照，可失败恢复；摘要随资源变动校验',async()=>{
 const w=worker({responses:{'assets/usage.js':'wrong-version'}});const old=await w.caches.open('qingjin-v24');await old.put(w.scope,new Response('old shell'));
 await a.rejects(w.lifecycle('install'),/snapshot mismatch/);a.equal(w.skipped,0);a.equal(await(await old.match(w.scope)).text(),'old shell');a.ok(!(await w.caches.keys()).some(key=>key.endsWith('-staging')));
 const offline=worker({fail:true});await a.rejects(offline.lifecycle('install'));a.equal(offline.skipped,0);
 const good=worker();await good.lifecycle('install');a.equal(good.skipped,1);
});
test('旧SW缓存先返回旧HTML、独立后台更新会混版：用旧代码和真实历史HTML确定复现',async()=>{
 const code=execFileSync('git',['show','6b4648e:sw.js'],{cwd:root,encoding:'utf8'}),oldHTML=execFileSync('git',['show','0ac473a:index.html'],{cwd:root,encoding:'utf8'});
 const w=worker({code}),cache=await w.caches.open('qingjin-v24');await cache.put(w.scope,new Response(oldHTML));
 const served=await(await w.request('./')).text();a.ok(!served.includes('assets/usage.js'));a.equal(served,oldHTML);
 // Simultaneous script request can be fresh while the already-returned document stays old.
 const script=await(await w.request('assets/app.js')).text();a.match(script,/usage-privacy/);
});
