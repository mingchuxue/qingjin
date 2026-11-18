const {test}=require('node:test'),a=require('node:assert/strict'),{JSDOM}=require('jsdom'),factory=require('../assets/pwa-updates.js');
function sample(controlled=true){
 const dom=new JSDOM('<main id="main"></main>',{url:'https://school.example/',pretendToBeVisual:true}),w=dom.window;let reloads=0,saves=0,updates=0,confirmed=false;
 w.localStorage.setItem('qingjin-v1','old-learning-record');const sw=new w.EventTarget();sw.controller=controlled?controller():null;sw.register=async(url,options)=>{a.equal(url,'sw.js');a.equal(options.updateViaCache,'none');return {update:async()=>{updates++;}}};
 function controller(){return {postMessage:(value,ports)=>{a.equal(value.type,'QINGJIN_VERSION');ports[0].deliver({cache:'qingjin-v25-012345abcdef'});}};}
 class Channel{constructor(){const port=this.port1={close:()=>{},onmessage:null};this.port2={deliver:data=>queueMicrotask(()=>port.onmessage?.({data}))};}}
 const env={document:w.document,navigator:{serviceWorker:sw},MessageChannel:Channel,Date,setTimeout:(fn,ms)=>setTimeout(fn,ms===1500?15:ms),clearTimeout,confirm:()=>confirmed,location:{reload:()=>{reloads++;}},addEventListener:w.addEventListener.bind(w)};
 const pwa=factory(env);return {w,sw,pwa,controller,env,get reloads(){return reloads},get saves(){return saves},get updates(){return updates},allow:()=>{confirmed=true},save:()=>{saves++},close:()=>w.close()};
}
test('控制器更新只提示，绝不自动刷新/删除学习数据；用户确认才保存并刷新',async()=>{
 const x=sample();try{await x.pwa.register({beforeReload:x.save});x.sw.dispatchEvent(new x.w.Event('controllerchange'));a.equal(x.reloads,0);a.equal(x.w.localStorage.getItem('qingjin-v1'),'old-learning-record');const button=x.w.document.querySelector('#pwa-update-notice button');a.ok(button);button.click();a.equal(x.reloads,0);x.allow();button.click();a.equal(x.saves,1);a.equal(x.reloads,1);a.equal(x.updates,1);}finally{x.close();}
});
test('首次安装不骚扰刷新；旧控制器超时不会覆盖新控制器版本',async()=>{
 const first=sample(false);try{await first.pwa.register();first.sw.controller=first.controller();first.sw.dispatchEvent(new first.w.Event('controllerchange'));a.equal(first.w.document.querySelector('#pwa-update-notice'),null);a.equal(first.reloads,0);}finally{first.close();}
 const x=sample();let status='';try{x.sw.controller={postMessage:()=>{}};x.pwa.bindStatus(value=>status=value);await x.pwa.register();x.sw.controller=x.controller();x.sw.dispatchEvent(new x.w.Event('controllerchange'));await new Promise(resolve=>setTimeout(resolve,30));a.equal(status,'qingjin-v25-012345abcdef');}finally{x.close();}
});
