// Model CacheStorage + actual Response bytes; no browser/profile access.
const fs=require('fs'),path=require('path'),vm=require('vm'),crypto=require('crypto');
const root=path.resolve(__dirname,'..');
function worker(options={}){
 const events={},stores=new Map(),deleted=[],cached=[],messages=[],requests=[];
 const scope='http://localhost/qingjin/';let skipped=0,claimed=0,offline=false;
 const key=input=>new URL(typeof input==='string'?input:input.url,scope).href;
 const caches={keys:async()=>[...stores.keys()],delete:async name=>(deleted.push(name),stores.delete(name)),open:async name=>{
  if(!stores.has(name))stores.set(name,new Map());const data=stores.get(name);
  return {match:async req=>data.get(key(req))?.clone(),put:async(req,res)=>{data.set(key(req),res.clone());cached.push(key(req));},addAll:async list=>Promise.all(list.map(async relative=>{const res=await ctx.fetch(new Request(new URL(relative,scope)));data.set(key(relative),res.clone());cached.push(key(relative));}))};
 }};
 const ctx={URL,Request,Response,Uint8Array,crypto:crypto.webcrypto,caches,
  self:{location:{origin:'http://localhost'},registration:{scope},clients:{claim:async()=>{claimed++},matchAll:async()=>[{url:scope+'#/settings',postMessage:m=>messages.push(m)},{url:'http://localhost/other-app/',postMessage:()=>{throw Error('cross-app message')}}]},skipWaiting:async()=>{skipped++},addEventListener:(name,fn)=>events[name]=fn},
  fetch:async request=>{requests.push(request);if(offline||options.fail)throw Error('offline');const url=new URL(typeof request==='string'?request:request.url,scope),relative=url.pathname.replace(/^\/qingjin\//,'')||'index.html';const body=Object.hasOwn(options.responses||{},relative)?options.responses[relative]:fs.readFileSync(path.join(root,relative));const response=new Response(body,{status:200});Object.defineProperty(response,'type',{value:'basic'});return response;}
 };
 vm.runInNewContext(options.code||fs.readFileSync(path.join(root,'sw.js'),'utf8'),ctx);
 async function lifecycle(name){let result;events[name]({waitUntil:promise=>result=promise});return result;}
 async function request(relative,method='GET'){let response;events.fetch({request:new Request(new URL(relative,scope),{method}),respondWith:promise=>response=promise});return response?await response:null;}
 return {ctx,events,caches,stores,deleted,cached,messages,requests,lifecycle,request,scope,offline:()=>{offline=true},get skipped(){return skipped},get claimed(){return claimed}};
}
module.exports={worker,root};
