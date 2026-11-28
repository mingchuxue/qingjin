// Execute the actual HTTP index and its declared defer scripts in JSDOM.
// This is DOM/HTTP integration, not browser automation or real SW/visual testing.
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('fs'),path=require('path'),{execFileSync}=require('node:child_process');
const {JSDOM,ResourceLoader,VirtualConsole}=require('jsdom'),{createPreviewServer,ROOT}=require('./preview-server.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function loaded(options={}){
 const live=process.env.QJ_PREVIEW_URL;if(live)a.match(live,/^http:\/\/127\.0\.0\.1:\d+\/$/);
 const server=live?null:createPreviewServer();if(server)await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=live||`http://127.0.0.1:${server.address().port}/`,errors=[],network=[];
 class Loader extends ResourceLoader{fetch(url,opts){a.ok(url.startsWith(base),'external resource denied');if(options.app&&url.endsWith('/assets/app.js'))return Promise.resolve(Buffer.from(options.app));return super.fetch(url,opts);}}
 const html=options.html||await(await fetch(base)).text();
 const dom=new JSDOM(html,{url:base+'#/settings',runScripts:'dangerously',resources:new Loader(),pretendToBeVisual:true,virtualConsole:new VirtualConsole().on('jsdomError',error=>errors.push(error.message)),beforeParse(w){
  w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.AbortController=AbortController;w.TextDecoder=TextDecoder;w.TextEncoder=TextEncoder;w.Response=Response;
  w.fetch=(relative,init)=>{const url=new URL(relative,base).href;a.ok(url.startsWith(base),'external request denied');network.push(url);return fetch(url,init);};
  w.localStorage.setItem('qingjin-v1',JSON.stringify({profile:{onboarded:true,name:'保留旧记录',theme:'light',mode:'3+1+2',firstChoice:'physics',secondChoices:['chemistry','biology']},wrong:[],favorites:{knowledge:['m-01']},plan:{custom:[{id:'keep-plan',title:'保留计划',date:'2026-11-18'}],checked:{}}}));
 }});
 for(let n=0;n<160&&!dom.window.document.querySelector('#ai-settings');n++)await pause(30);
 return {dom,w:dom.window,base,errors,network,async close(){dom.window.close();if(server)await new Promise(resolve=>server.close(resolve));}};
}
test('真实HTTP index声明脚本顺序生成settings：隐私未配置/默认关闭、旧计划收藏保留，路由往返仍可达',async()=>{
 const x=await loaded();try{const d=x.w.document,section=d.querySelector('#usage-privacy');a.ok(section);a.match(section.textContent,/未配置统计服务/);a.equal(section.querySelector('input').checked,false);a.equal(section.querySelector('button').disabled,true);a.match(d.querySelector('#runtime-build').textContent,/people-live-sw28/);a.equal(x.w.QingjinUsage.enabled(),false);
  const state=JSON.parse(x.w.localStorage.getItem('qingjin-v1'));a.equal(state.profile.name,'保留旧记录');a.ok(state.favorites.knowledge.includes('m-01'));a.ok(state.plan.custom.some(task=>task.id==='keep-plan'));
  const backupInput=d.querySelector('#st-import');a.equal(backupInput.hidden,false);a.equal(d.querySelector('label[for="st-import"]').control,backupInput);let backupClick;backupInput.addEventListener('click',event=>backupClick=event);d.querySelector('label[for="st-import"]').click();a.ok(backupClick&&!backupClick.defaultPrevented);x.w.location.hash='#/writing';await pause(60);a.equal(d.querySelectorAll('.people-card').length,8);const materialInput=d.querySelector('#people-file');a.equal(materialInput.hidden,false);let materialClick;materialInput.addEventListener('click',event=>materialClick=event);d.querySelector('label[for="people-file"]').click();a.ok(materialClick&&!materialClick.defaultPrevented);const paste=d.querySelector('#people-json');paste.value=JSON.stringify(require('../people/examples/supplement.json'));paste.dispatchEvent(new x.w.Event('input',{bubbles:true}));d.querySelector('#people-paste-preview').click();a.match(d.querySelector('#people-preview').textContent,/新增1篇/);a.equal(d.querySelector('#people-adopt').disabled,true);a.equal(new x.w.QingjinPeople.Store(x.w.localStorage).list().length,0);x.w.location.hash='#/knowledge/chinese';await pause(60);a.match(d.querySelector('#view').textContent,/论述|文学/);x.w.location.hash='#/settings';await pause(60);a.match(d.querySelector('#usage-privacy').textContent,/未配置/);a.ok(!x.network.some(url=>url.includes('/v1/visit')));a.deepEqual(x.errors,[]);
  const response=await fetch(x.base+'assets/usage.js');a.equal(response.headers.get('cache-control'),'no-store');
 }finally{await x.close();}
});
test('旧HTML未声明统计模块时，旧应用真实settings为空的缺陷复现；修复后至少显示明确组件故障而非隐形',async()=>{
 const html=execFileSync('git',['show','0ac473a:index.html'],{cwd:ROOT,encoding:'utf8'}),oldApp=execFileSync('git',['show','6b4648e:assets/app.js'],{cwd:ROOT,encoding:'utf8'});
 const before=await loaded({html,app:oldApp});try{a.equal(before.w.QingjinUsage,undefined);a.equal(before.w.document.querySelector('#usage-privacy').textContent,'');}finally{await before.close();}
 const after=await loaded({html});try{a.equal(after.w.QingjinUsage,undefined);a.match(after.w.document.querySelector('#usage-privacy').textContent,/组件未加载.*不采集/);a.ok(after.w.document.querySelector('#st-export'));}finally{await after.close();}
});
