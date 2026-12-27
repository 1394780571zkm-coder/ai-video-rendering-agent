import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';
const args=process.argv.slice(2),arg=k=>args[args.indexOf(k)+1];
const root=path.resolve(arg('--root')||process.cwd());const hits=[];
const skip=new Set(['node_modules','.git','.hyperframes','参考帧','逐帧验收','renders','frames','_codex_tmp']);
async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){
 if(e.isSymbolicLink())continue;const p=path.join(dir,e.name);
 if(e.isDirectory()&&!skip.has(e.name))await walk(p);
 else if(e.isFile()&&e.name==='第三方动效标记.json')hits.push(p);
}}
await walk(root);
for(const file of hits){const m=JSON.parse(await fs.readFile(file,'utf8')),base=path.dirname(file);if(m.source!=='https://github.com/Vincentwei1021/video-talkcraft'||m.runtimeDirectory!=='assets/vendor/restricted/video-talkcraft'){console.log('SKIP unrelated manifest: '+file);continue;}console.log(JSON.stringify({manifest:file,status:m.status,restricted:m.runtimeDirectory}));
 if(args.includes('--disable')){m.enabled=false;await fs.writeFile(file,JSON.stringify(m,null,2));await fs.writeFile(path.join(base,'restricted-config.js'),'window.USE_RESTRICTED_MOTION=false;');}
 if(args.includes('--remove')){
  if(!args.includes('--apply')){console.log('DRY RUN: '+path.resolve(base,m.runtimeDirectory));continue;}
  if(m.runtimeDirectory!=='assets/vendor/restricted/video-talkcraft')throw Error('受限目录不符合已知边界');
  const target=path.resolve(base,m.runtimeDirectory),rel=path.relative(base,target);if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('越界');
  let checked=base;for(const part of m.runtimeDirectory.split('/')){checked=path.join(checked,part);const stat=await fs.lstat(checked).catch(()=>null);if(stat?.isSymbolicLink())throw Error('受限目录包含链接，拒绝删除：'+checked);}
  for(const e of m.files||[]){const p=path.resolve(base,e.path);if(!p.startsWith(target+path.sep))throw Error('清单越界');const b=await fs.readFile(p).catch(()=>null);if(b&&crypto.createHash('sha256').update(b).digest('hex')!==e.sha256)throw Error('文件已修改，请先审阅：'+p);}
  await fs.writeFile(path.join(base,'restricted-config.js'),'window.USE_RESTRICTED_MOTION=false;');
  const htmlPath=path.join(base,'index.html');const html=await fs.readFile(htmlPath,'utf8');await fs.writeFile(htmlPath,html.replace('<script src="assets/vendor/restricted/video-talkcraft/motion.js"></script>',''));
  await fs.rm(target,{recursive:true,force:true});m.enabled=false;m.status='removed-replacement-review-required';await fs.writeFile(file,JSON.stringify(m,null,2));
 }
}
console.log('受限副本数量：'+hits.length);
