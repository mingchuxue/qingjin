/* Upgrade notification only: never clears learning storage or reloads a draft. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory;else root.QingjinPWA=factory(root);})(typeof window==='object'?window:this,function(env){
  let registration,started=false,lastCheck=0,inspection=0,latestStatus='离线控制器尚未检查',statusListener=()=>{};
  const sw=env.navigator?.serviceWorker;
  function status(text){latestStatus=text;statusListener(text);}
  function inspect(){
    const round=++inspection;
    if(!sw?.controller){status('无离线控制器（首次打开或不支持）');return;}
    if(!env.MessageChannel){status('离线控制器已连接，版本未响应');return;}
    const channel=new env.MessageChannel();
    const timer=env.setTimeout(()=>{channel.port1.close();if(round===inspection)status('旧控制器未回应版本；可联网普通刷新');},1500);
    channel.port1.onmessage=event=>{env.clearTimeout(timer);channel.port1.close();const value=event.data;if(round===inspection&&typeof value?.cache==='string'&&/^qingjin-v\d+-[a-f0-9]{12}$/.test(value.cache))status(value.cache);};
    sw.controller.postMessage({type:'QINGJIN_VERSION'},[channel.port2]);
  }
  function notice(beforeReload){
    if(env.document.getElementById('pwa-update-notice'))return;
    const box=env.document.createElement('aside');box.id='pwa-update-notice';box.className='card card-pad pwa-update-notice';box.setAttribute('role','status');
    const text=env.document.createElement('span');text.textContent='新版本资源已就绪；请先保存未提交输入，再刷新。学习记录不会清除。';
    const button=env.document.createElement('button');button.type='button';button.className='btn btn-soft btn-sm';button.textContent='保存后刷新';
    button.onclick=()=>{if(env.confirm('未提交的输入请先另行保存。确认刷新？不会清除学习记录。')){try{beforeReload?.();env.location.reload();}catch(_){text.textContent='当前记录未能安全保存，未刷新。请先导出备份或恢复存储。';}}};
    box.append(text,button);const main=env.document.querySelector('#main');(main||env.document.body).prepend(box);
  }
  async function check(){if(!registration||env.Date.now()-lastCheck<60000)return;lastCheck=env.Date.now();try{await registration.update();}catch(_){} }
  async function register({beforeReload}={}){
    if(started||!sw)return;started=true;
    const hadController=!!sw.controller;
    sw.addEventListener('controllerchange',()=>{inspect();if(hadController)notice(beforeReload);});
    sw.addEventListener('message',event=>{if(event.data?.type==='QINGJIN_UPDATE_READY'){inspect();if(hadController)notice(beforeReload);}});
    try{registration=await sw.register('sw.js',{updateViaCache:'none'});await check();inspect();}
    catch(_){status('离线更新暂不可用，学习记录保留');}
    env.addEventListener('online',check);env.document.addEventListener('visibilitychange',()=>{if(!env.document.hidden)check();});
  }
  function bindStatus(fn){statusListener=fn;fn(latestStatus);}
  return {register,inspect,bindStatus};
});
