const {test}=require('node:test'),a=require('node:assert/strict'),{JSDOM}=require('jsdom'),factory=require('../assets/usage.js');
const {app}=require('./dom-support.cjs');
function shared(){const map=new Map();let chain=Promise.resolve();return {storage:{getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},locks:{request:(_name,fn)=>{const next=chain.then(fn);chain=next.catch(()=>{});return next;}}};}
function client({group=shared(),config={endpoint:'https://metrics.example',operator:'测试运营者',privacyVersion:'1'},fetcher,privacy=false,signal=false}={}){
 const dom=new JSDOM('<section id="target"></section>',{url:'https://school.example/#/settings',pretendToBeVisual:true,runScripts:'outside-only'});const w=dom.window,calls=[];let time=Date.parse('2026-11-18T15:59:00Z');
 Object.defineProperty(w,'localStorage',{value:group.storage});Object.defineProperty(w.navigator,'locks',{value:group.locks});Object.defineProperty(w.navigator,'doNotTrack',{value:privacy?'1':'0'});Object.defineProperty(w.navigator,'globalPrivacyControl',{value:signal});
 w.AbortController=AbortController;w.QINGJIN_USAGE_CONFIG=config;w.Date.now=()=>time;
 w.fetch=async(url,init)=>{calls.push({url,init});if(fetcher)return fetcher(url,init);const day=new Date(time+8*3600000);return new Response(JSON.stringify(url.endsWith('/forget')?{deleted:true}:{accepted:true,window:day.toISOString().slice(0,10)+'/'+(day.getUTCHours()*2+Math.floor(day.getUTCMinutes()/30))}));};
 const usage=factory(w);usage.start();return {w,dom,usage,calls,group,advance:ms=>time+=ms,close:()=>w.close()};
}
test('默认不采集、无配置不是0、DNT/GPC禁止、HTTP外网/带凭据或query端点拒绝',async()=>{
 for(const options of [{},{privacy:true},{signal:true},{config:{}},{config:{endpoint:'http://evil.example',operator:'x',privacyVersion:'1'}},{config:{endpoint:'https://x.example/?key=not-allowed',operator:'x',privacyVersion:'1'}},{config:{endpoint:'https://u:p@x.example',operator:'x',privacyVersion:'1'}}]){
  const c=client(options);try{c.usage.mount(c.w.document.querySelector('#target'));await c.usage.send();a.equal(c.calls.length,0);a.equal(c.group.storage.getItem(c.usage.KEY),null);if(options.privacy||options.signal)a.equal(await c.usage.consent(true),false);if(options.config)a.match(c.usage.status(),/未配置/);}finally{c.close();}
 }
});
test('未确认不发送；同意后仅随机ID、无referrer/cookie；刷新跨标签共享ID并避免重复；跨日再发',async()=>{
 const group=shared(),c=client({group}),d=client({group});try{
  a.equal(await c.usage.consent(false),false);a.equal(c.calls.length,0);
  await Promise.all([c.usage.consent(true),d.usage.consent(true)]);
  const requests=[...c.calls,...d.calls];a.ok(requests.length>=1);
  const ids=new Set(requests.map(r=>JSON.parse(r.init.body).clientId));a.equal(ids.size,1);
  for(const r of requests){a.deepEqual(Object.keys(JSON.parse(r.init.body)),['clientId']);a.equal(r.init.credentials,'omit');a.equal(r.init.referrerPolicy,'no-referrer');a.equal(r.init.redirect,'error');a.ok(!r.url.includes('#'));}
  const refreshed=client({group});try{await refreshed.usage.send();a.equal(refreshed.calls.length,0);}finally{refreshed.close();}
  c.advance(120000);await c.usage.send();a.equal(c.calls.length,2);a.equal(JSON.parse(c.calls[1].init.body).clientId,[...ids][0]);
 }finally{c.close();d.close();}
});
test('离线失败不补传历史、不堵学习；后台不发送、恢复可重试；异常结构不确认',async()=>{
 let mode='offline';const c=client({fetcher:async()=>{if(mode==='offline')throw Error('network');return new Response('{}');}});
 try{Object.defineProperty(c.w.document,'visibilityState',{value:'hidden',configurable:true});await c.usage.consent(true);a.equal(c.calls.length,0);
  Object.defineProperty(c.w.document,'visibilityState',{value:'visible',configurable:true});await c.usage.send();a.equal(c.calls.length,1);a.match(c.usage.status(),/暂不可用/);
  c.advance(120000);mode='invalid';await c.usage.send();a.equal(c.calls.length,2);a.equal(JSON.parse(c.group.storage.getItem(c.usage.KEY)).lastWindow,undefined);
 }finally{c.close();}
});
test('撤回立刻停止；失败保留删除专用标识，可重试且不再发visit；成功清除',async()=>{
 let fail=false;const c=client({fetcher:async(url)=>{if(url.endsWith('/forget')&&fail)throw Error('offline');return new Response(JSON.stringify(url.endsWith('/forget')?{deleted:true}:{accepted:true,window:'2026-11-18/47'}));}});
 try{await c.usage.consent(true);fail=true;await c.usage.withdraw();a.equal(c.usage.enabled(),false);a.match(c.usage.status(),/已停止/);const n=c.calls.length;c.advance(3600000);await c.usage.send();a.equal(c.calls.length,n);
  a.equal(await c.usage.consent(true),false);fail=false;await c.usage.withdraw();a.equal(c.group.storage.getItem(c.usage.KEY),null);a.equal(c.calls.filter(x=>x.url.endsWith('/visit')).length,1);
 }finally{c.close();}
});
test('配置变化不复用同意/ID；无跨标签锁和存储不可用时安全停用',async()=>{
 const group=shared(),c=client({group});await c.usage.consent(true);
 const d=client({group,config:{endpoint:'https://other.example',operator:'other',privacyVersion:'2'}});try{await d.usage.send();a.equal(d.calls.length,0);a.equal(d.usage.enabled(),false);}finally{c.close();d.close();}
 const bad=shared();bad.storage.setItem=()=>{throw Error('quota');};const e=client({group:bad});try{a.equal(await e.usage.consent(true),false);a.equal(e.calls.length,0);}finally{e.close();}
 const noLock=shared();noLock.locks=null;const f=client({group:noLock});try{a.equal(await f.usage.consent(true),false);a.equal(f.calls.length,0);}finally{f.close();}
});
test('设置真实DOM默认未配置、未勾选、无全站样例数；运营者恶意文本不执行',async()=>{
 const x=await app();try{await x.go('#/settings');const section=x.w.document.querySelector('#usage-privacy');a.match(section.textContent,/未配置/);a.equal(section.querySelector('input').checked,false);a.equal(section.querySelector('button').disabled,true);a.deepEqual(x.errors,[]);}finally{x.w.close();}
 const c=client({config:{endpoint:'https://metrics.example',operator:'<img src=x onerror=alert(1)>',privacyVersion:'1'}});try{c.usage.mount(c.w.document.querySelector('#target'));a.equal(c.w.document.querySelectorAll('img,script').length,0);a.match(c.w.document.body.textContent,/<img/);}finally{c.close();}
});
test('请求超时自动停止等待；撤回取消在途上报并串行删除',async()=>{
 const hanging=(url,init)=>url.endsWith('/forget')?Promise.resolve(new Response('{"deleted":true}')):new Promise((resolve,reject)=>{init.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});});
 const c=client({fetcher:hanging});try{const timer=c.w.setTimeout.bind(c.w);c.w.setTimeout=(fn,ms)=>timer(fn,ms===5000?5:ms);await c.usage.consent(true);a.match(c.usage.status(),/暂不可用/);a.equal(c.calls[0].init.signal.aborted,true);}finally{c.close();}
 const d=client({fetcher:hanging});try{const sending=d.usage.consent(true);await new Promise(resolve=>setTimeout(resolve,5));await d.usage.withdraw();await sending;a.equal(d.calls[0].init.signal.aborted,true);a.ok(d.calls[1].url.endsWith('/forget'));a.equal(d.usage.enabled(),false);a.equal(d.group.storage.getItem(d.usage.KEY),null);}finally{d.close();}
});
test('统计ID/同意不进学习备份；旧备份恢复不迁移或启用统计',async()=>{
 let blob;const x=await app({setup:w=>{w.Blob=Blob;w.URL.createObjectURL=b=>(blob=b,'blob:test');w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){};w.FileReader=class{readAsText(f){this.result=f._text;this.onload();}};}});
 try{const id='55555555-5555-4555-8555-555555555555';x.w.localStorage.setItem(x.w.QingjinUsage.KEY,JSON.stringify({binding:'not-active',enabled:true,clientId:id}));await x.go('#/settings');const d=x.w.document;d.querySelector('#st-export').click();const text=await blob.text();a.ok(!text.includes(id));a.ok(!text.includes(x.w.QingjinUsage.KEY));
  const before=x.w.localStorage.getItem(x.w.QingjinUsage.KEY),input=d.querySelector('#st-import');Object.defineProperty(input,'files',{value:[{_text:JSON.stringify({data:{profile:{name:'旧记录',onboarded:true},wrong:[],mastery:{},favorites:{knowledge:[]},plan:{custom:[],checked:{}},practiceLog:[],examLog:[],mockScores:[]}})}],configurable:true});input.dispatchEvent(new x.w.Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,25));a.equal(x.w.localStorage.getItem(x.w.QingjinUsage.KEY),before);a.equal(x.w.QingjinUsage.enabled(),false);a.deepEqual(x.errors,[]);
 }finally{x.w.close();}
});
