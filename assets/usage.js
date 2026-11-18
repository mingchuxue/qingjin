(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else { root.QingjinUsage = factory(root); root.QingjinUsage.start(); }
})(typeof window === 'object' ? window : this, function (env) {
  'use strict';
  const KEY = 'qingjin-usage-consent-v1', LOCK = 'qingjin-usage-identity-v1';
  const nav = env.navigator || {}, doc = env.document;
  const raw = env.QINGJIN_USAGE_CONFIG || {};
  let base = '', configured = false;
  try {
    const url = new URL(raw.endpoint);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (typeof raw.operator === 'string' && raw.operator.trim().length > 0 && raw.operator.length <= 120 && typeof raw.privacyVersion === 'string' && raw.privacyVersion.length <= 64 && (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) && !url.username && !url.password && !url.search && !url.hash && raw.operator && raw.privacyVersion) {
      base = url.href.replace(/\/$/, ''); configured = true;
    }
  } catch (_) { /* Missing/invalid configuration never contacts a service. */ }
  const binding = [base, raw.operator, raw.privacyVersion].join('|');
  const supported = !!(nav.locks && nav.locks.request && env.crypto && env.crypto.randomUUID);
  let started = false, target, controller, lastAttempt = -Infinity, message = '', forceStopped = false;
  const now = () => env.Date.now();
  const privateSignal = () => nav.doNotTrack === '1' || env.doNotTrack === '1' || nav.globalPrivacyControl === true;
  const validId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
  function read() {
    try {
      const value = JSON.parse(env.localStorage.getItem(KEY) || '{}');
      return value && value.binding === binding ? value : {};
    } catch (_) { return {}; }
  }
  function write(value) { env.localStorage.setItem(KEY, JSON.stringify(value)); }
  function enabled() { const value = read(); return !forceStopped && configured && supported && !privateSignal() && value.enabled === true && validId(value.clientId); }
  function active() { return !doc || doc.visibilityState === 'visible'; }
  function localWindow() {
    const date = new env.Date(now() + 8 * 3600000);
    return date.toISOString().slice(0, 10) + '/' + (date.getUTCHours() * 2 + Math.floor(date.getUTCMinutes() / 30));
  }
  function notify() { if (target && target.isConnected) mount(target); }
  function status() {
    if (!configured) return '未配置统计服务：未采集，不代表全站使用量为0。';
    if (privateSignal()) return '已尊重DNT/GPC隐私信号：不发送使用统计。';
    if (!supported) return '此环境缺少安全随机ID或跨标签锁：不采集，学习不受影响。';
    if (read().pendingErase) return '已停止统计；删除请求尚未确认，可点击重试。';
    return message || (enabled() ? '已自愿参与匿名设备统计（不是精确人数）。' : '默认关闭：未同意前不生成标识、不发送统计。');
  }
  async function send() {
    if (!enabled() || !active() || controller || now() - lastAttempt < 60000) return;
    lastAttempt = now();
    try {
      await nav.locks.request(LOCK, async () => {
        if (!enabled() || !active()) return;
        const value = read();
        if (value.lastWindow === localWindow()) return;
        const current = new env.AbortController(); controller = current;
        const timer = env.setTimeout(() => current.abort(), 5000);
        try {
          const response = await env.fetch(base + '/v1/visit', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({clientId: value.clientId}), signal: current.signal,
            credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error'
          });
          if (!response.ok) throw Error('unavailable');
          const result = await response.json();
          if (result.accepted !== true || !/^\d{4}-\d{2}-\d{2}\/(?:[0-9]|[1-3][0-9]|4[0-7])$/.test(result.window)) throw Error('invalid response');
          const latest = read();
          if (enabled() && latest.clientId === value.clientId) write({...latest, lastWindow: result.window});
          message = '当前使用时段已确认；全站汇总仅管理员可查看。';
        } catch (_) { message = '统计暂不可用；学习照常。不会补传离线历史，后续前台活动时再尝试。'; }
        finally { env.clearTimeout(timer); if (controller === current) controller = null; }
      });
    } catch (_) { message = '无法安全保存统计选择：不影响学习。'; }
    notify();
  }
  async function consent(confirmed) {
    if (!confirmed || !configured || !supported || privateSignal() || read().pendingErase) return false;
    try {
      await nav.locks.request(LOCK, () => {
        const old = read();
        if (old.pendingErase) throw Error('deletion pending');
        write({binding, enabled: true, clientId: validId(old.clientId) ? old.clientId : env.crypto.randomUUID()});
      });
      forceStopped = false; lastAttempt = -Infinity; message = ''; notify(); await send(); return true;
    } catch (_) { message = '本机存储不可用，未启用统计。'; notify(); return false; }
  }
  async function withdraw() {
    forceStopped = true;
    if (controller) controller.abort();
    // Stop synchronously, before waiting for a possibly in-flight cross-tab lock.
    const old = read(), clientId = old.clientId || old.pendingErase;
    if (!validId(clientId)) return;
    try { write({binding, enabled: false, pendingErase: clientId}); }
    catch (_) { message = '本窗口已停止；无法持久保存撤回，请恢复存储后重试，并检查其他标签页。'; notify(); return; }
    notify();
    try {
      const deleteSerial = nav.locks?.request ? fn => nav.locks.request(LOCK, fn) : fn => fn();
      await deleteSerial(async () => {
        if (controller) controller.abort();
        const current = new env.AbortController(), timer = env.setTimeout(() => current.abort(), 5000);
        try {
          const response = await env.fetch(base + '/v1/forget', {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({clientId}),
            signal: current.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error'
          });
          if (!response.ok || (await response.json()).deleted !== true) throw Error('not confirmed');
          env.localStorage.removeItem(KEY); message = '已撤回：本机标识及服务端关联计数删除已确认；防迟到撤回标记约保留7天（定期清理）。';
        } finally { env.clearTimeout(timer); }
      });
    } catch (_) { message = ''; /* ID retained solely to retry this explicit deletion, never visits. */ }
    notify();
  }
  function mount(container) {
    target = container; container.replaceChildren();
    const append = (tag, text) => { const node = doc.createElement(tag); node.textContent = text; container.append(node); return node; };
    append('h2', '隐私与匿名使用统计');
    const current = append('p', status()); current.className = 'muted'; current.setAttribute('role', 'status');
    append('p', '只在你自愿选择后发送随机设备/浏览器标识与必要的计数请求。不发送姓名、IP持久记录、指纹、访问网址、学习内容、照片或AI Key；网络服务必然处理连接地址，运营者须关闭接入日志。');
    append('p', '口径：已同意且未删除的累计标识、上海时区日活标识、每标识每30分钟最多1个使用时段。刷新/跨标签不重复；清理数据、重装、跨浏览器或跨端会产生新标识，因此不等于精确人数，只覆盖同意参与者。');
    append('p', '日活/时段关联明细最多90天；去标识化标识索引保留至撤回删除，用于累计去重；删除后仅防迟到请求的撤回标记约7天（定期清理）。标识及同意选择不进入学习备份；未启用/离线失败不影响学习，不补传离线历史。管理员汇总不对公众展示。');
    if (configured) append('p', '运营者：' + raw.operator + '；统计接收地址：' + base + '。');
    const value = read();
    if (value.enabled || value.pendingErase) {
      const button = append('button', value.pendingErase ? '重试删除（保持停止统计）' : '撤回并请求删除统计');
      button.type = 'button'; button.className = 'btn btn-ghost'; button.addEventListener('click', withdraw);
    } else {
      const label = append('label', ''); label.className = 'photo-consent';
      const checkbox = doc.createElement('input'); checkbox.type = 'checkbox'; checkbox.id = 'usage-understood';
      checkbox.disabled = !configured || !supported || privateSignal();
      label.append(checkbox, doc.createTextNode('我已阅读并自愿参与；未满14周岁已取得监护人同意（不收集年龄信息）。'));
      const button = append('button', '自愿开启匿名统计'); button.type = 'button'; button.className = 'btn btn-soft';
      button.disabled = true; checkbox.addEventListener('change', () => { button.disabled = !checkbox.checked; });
      button.addEventListener('click', () => consent(checkbox.checked));
    }
  }
  function start() {
    if (started) return; started = true;
    env.addEventListener('storage', event => {
      if (event.key === KEY || event.key === null) { if (!enabled() && controller) controller.abort(); notify(); }
    });
    env.addEventListener('online', send);
    doc?.addEventListener('visibilitychange', () => { if (!active() && controller) controller.abort(); else send(); });
    for (const event of ['pointerdown', 'keydown']) doc?.addEventListener(event, send, {passive: true});
    send();
  }
  return {start, mount, consent, withdraw, send, status, enabled, KEY};
});
