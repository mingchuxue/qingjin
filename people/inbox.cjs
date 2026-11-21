#!/usr/bin/env node
/* 素材准备工具：不改开发树；审核标记不是数字签名，也不声称App已接收。 */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),P=require('../assets/people-core.js');
const REPO=path.resolve(__dirname,'..');
function safeRoot(value){const root=path.resolve(value);if(root===REPO||root.startsWith(REPO+path.sep))throw Error('inbox必须在开发树外');for(let q=root;;q=path.dirname(q)){if(fs.existsSync(q)&&fs.lstatSync(q).isSymbolicLink())throw Error('inbox路径不可为符号链接');if(q===path.dirname(q))break;}return root;}
function writeJson(file,obj){for(let q=path.dirname(file);;q=path.dirname(q)){if(fs.existsSync(q)&&fs.lstatSync(q).isSymbolicLink())throw Error('输出目录不可为符号链接');if(q===path.dirname(q))break;}if(fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())throw Error('拒绝写入符号链接');fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.'+process.pid+'.tmp';try{fs.writeFileSync(temp,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}
function prepare(source,rootValue='/workspace/qingjin-people-inbox'){
 const root=safeRoot(rootValue),file=path.resolve(source);if(!file.startsWith(path.join(root,'reviewed')+path.sep)||fs.lstatSync(file).isSymbolicLink()||fs.realpathSync(file)!==file)throw Error('只接受inbox/reviewed中的普通文件');
 if(fs.statSync(file).size>P.MAX_BYTES)throw Error('素材包超过512KB');const data=P.parse(fs.readFileSync(file,'utf8')),auditFile=file+'.review.json';if(fs.statSync(auditFile).size>P.MAX_BYTES)throw Error('审核记录过大');if(fs.lstatSync(auditFile).isSymbolicLink())throw Error('审核记录不可为符号链接');const audit=JSON.parse(fs.readFileSync(auditFile,'utf8'));
 if(audit.kind!=='qingjin-people-review'||!Array.isArray(audit.checks)||audit.checks.length!==data.items.length)throw Error('缺少逐篇审核记录');
 for(const item of data.items){const matches=audit.checks.filter(x=>x.id===item.id);if(matches.length!==1||!['officialPageRead','titleChecked','dateChecked','authorChecked','editionChecked','factsChecked','rightsChecked'].every(k=>matches[0][k]===true))throw Error('审核不完整：'+item.id);}
 const body=JSON.stringify(data,null,2)+'\n',digest=crypto.createHash('sha256').update(body).digest('hex'),out=path.join(root,'ready',`people-${data.generatedAt.slice(0,10)}-${digest.slice(0,12)}.json`);
 if(fs.existsSync(out)){if(fs.readFileSync(out,'utf8')!==body)throw Error('同名包冲突，未覆盖');}else writeJson(out,data);
 const result={status:'ready-for-user-preview',path:out,sha256:digest,articles:data.items.length,appImportsConfirmed:0,productionChanges:0};writeJson(path.join(root,'state/last-prepared.json'),result);return result;
}
if(require.main===module){try{const [command,file,flag,root]=process.argv.slice(2);if(command==='validate'){if(fs.statSync(file).size>P.MAX_BYTES)throw Error('文件过大');console.log(JSON.stringify({valid:true,articles:P.parse(fs.readFileSync(file,'utf8')).items.length}));}else if(command==='prepare'&&(!flag||flag==='--inbox'))console.log(JSON.stringify(prepare(file,root),null,2));else throw Error('用法：node people/inbox.cjs validate 文件；或 prepare inbox/reviewed/文件 --inbox 外部目录');}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={prepare,safeRoot};
