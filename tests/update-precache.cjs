// 只列运行资源，不包含测试、源码管理或任何凭据。同步版本后运行此脚本。
const fs=require('fs'),path=require('path'),crypto=require('crypto'),root=path.resolve(__dirname,'..');
function files(dir){return fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(dir+'/'+e.name):[dir+'/'+e.name]).sort()}
const list=['./','./index.html','./favicon.svg','./manifest.webmanifest',...files('assets').filter(p=>/\.(?:js|css|woff2?|ttf)$/.test(p)).map(p=>'./'+p),...files('data').filter(p=>p.endsWith('.json')).map(p=>'./'+p)];
const digests=Object.fromEntries(list.map(relative=>[relative,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,relative==='./'?'index.html':relative))).digest('hex')]));
const revision=crypto.createHash('sha256').update(JSON.stringify(digests)).digest('hex').slice(0,12);
let s=fs.readFileSync(path.join(root,'sw.js'),'utf8');s=s.replace(/const VER = "[^"]+"/,'const VER = '+JSON.stringify(JSON.parse(fs.readFileSync(path.join(root,'data/meta.json'))).cacheVersion)).replace(/const PRECACHE = \[[\s\S]*?\];/,'const PRECACHE = '+JSON.stringify(list,null,2)+';');s=s.replace(/const DIGESTS = \{[\s\S]*?\};/,'const DIGESTS = '+JSON.stringify(digests,null,2)+';').replace(/const REVISION = "[^"]*"/,'const REVISION = '+JSON.stringify(revision));fs.writeFileSync(path.join(root,'sw.js'),s);console.log('预缓存资源',list.length);
