const fs=require('node:fs');const path=require('node:path');
const root=path.resolve(__dirname,'..');
const arg=process.argv.indexOf('--input-file');
const inputFile=path.resolve(arg>=0?process.argv[arg+1]:path.join(root,'params/内容输入模板.json'));
const input=JSON.parse(fs.readFileSync(inputFile,'utf8'));
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function text(value,max,label,required=true){if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw new Error(`${label}需要1至${max}字的文字`);return value.trim();}
text(input.topic,40,'主题');
if(!['left','right'].includes(input.heroSide||'right'))throw new Error('heroSide仅支持left或right');
if(!Array.isArray(input.pages)||input.pages.length<1||input.pages.length>6)throw new Error('需要1至6个页面');
const imports=[];
function asset(source,label){if(typeof source!=='string'||!source.trim())throw new Error(`${label}缺少本地图片`);const file=path.resolve(path.dirname(inputFile),source);const ext=path.extname(file).toLowerCase();if(!['.png','.jpg','.jpeg','.webp'].includes(ext)||!fs.statSync(file).isFile())throw new Error(`${label}不是可用的本地图片：${file}`);const name=`IMG-${String(imports.length+1).padStart(2,'0')}${ext}`;const dest=path.join(root,'assets/imported',name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(file,dest);imports.push({label,source:file,local:`assets/imported/${name}`});return `assets/imported/${name}`;}
const poster=asset(input.poster,'主题海报');
let cursor=0;const pages=input.pages.map((page,i)=>{
 if(!['timeline','augments','guide','board'].includes(page.type))throw new Error(`第${i+1}页类型无效`);
 const duration=page.duration??15;if(!Number.isFinite(duration)||duration<12||duration>30)throw new Error('每页时长需要12至30秒');
 text(page.title,18,'标题');text(page.subtitle||'',42,'副标题',false);text(page.eyebrow||'',12,'栏目',false);text(page.panelTitle||'',18,'面板标题',false);
 const items=page.items;if(page.type==='board'){page._image=asset(page.image,`第${i+1}页棋盘或攻略配图`);if(!Array.isArray(items)||items.length<1||items.length>4)throw new Error('配图页需要1至4条说明');items.forEach(v=>text(v.text,72,'配图说明'));}
 else{const bounds=page.type==='timeline'?[2,5]:page.type==='augments'?[1,12]:[2,6];if(!Array.isArray(items)||items.length<bounds[0]||items.length>bounds[1])throw new Error(`${page.type}需要${bounds[0]}至${bounds[1]}项`);items.forEach((v,j)=>{if(page.type==='augments'){text(v.name,14,'海克斯名称');v._icon=asset(v.icon,`第${i+1}页第${j+1}个图标`);}else{text(v.label,14,'阶段或短标题');text(v.text,page.type==='timeline'?96:72,'攻略文字');}});}
 const start=cursor;cursor+=duration;return {...page,index:i,start,duration};
});
const htmlBody=pages.map(p=>{
 const prefix=`page-${p.index}`;let body='';
 if(p.type==='timeline'){const weights=p.items.length===5?'.8fr .95fr 1.12fr 1.24fr 1.45fr':`repeat(${p.items.length},minmax(0,1fr))`;body=`<div class="route-bar"><div class="route-fill" id="${prefix}-fill"></div></div><div class="route-items" style="grid-template-columns:${weights}">${p.items.map((x,j)=>`<article class="route-item"><span class="route-dot"></span><div class="route-mask"><div class="stage-copy entry" id="${prefix}-entry-${j}" data-layout-allow-overflow><strong class="stage-no">${esc(x.label)}</strong><p>${esc(x.text)}</p></div></div></article>`).join('')}</div>`;}
 if(p.type==='augments')body=`<div class="hex-grid">${p.items.map(x=>`<article class="hex-item entry"><img class="hex-icon" src="${x._icon}" alt=""><span class="hex-name">${esc(x.name)}</span></article>`).join('')}</div>`;
 if(p.type==='guide')body=`<div class="guide-grid" style="grid-template-columns:repeat(${Math.min(3,p.items.length)},minmax(0,1fr))">${p.items.map(x=>`<article class="guide-card entry"><strong>${esc(x.label)}</strong><p>${esc(x.text)}</p></article>`).join('')}</div>`;
 if(p.type==='board')body=`<div class="board-grid"><img class="board-image entry" src="${p._image}" alt="攻略配图"><div class="board-notes">${p.items.map(x=>`<p class="entry">${esc(x.text)}</p>`).join('')}</div></div>`;
 return `<section class="clip scene ${p.type}" data-start="${p.start}" data-duration="${p.duration}" data-track-index="1" id="${prefix}"><div class="scene-content" id="${prefix}-content"><header class="heading" id="${prefix}-heading">${p.eyebrow?`<div class="eyebrow"><i></i>${esc(p.eyebrow)}</div>`:''}<h1>${esc(p.title)}</h1>${p.subtitle?`<p class="subtitle">${esc(p.subtitle)}</p>`:''}</header><div class="panel" id="${prefix}-panel"><div class="panel-intro"><strong>${esc(p.panelTitle||'')}</strong></div>${body}</div></div></section>`;
}).join('\n');
const template=fs.readFileSync(path.join(root,'template.html.tpl'),'utf8');
const config={duration:cursor,pages:pages.map(p=>({index:p.index,start:p.start,duration:p.duration,type:p.type,count:p.items.length}))};
const result=template.replaceAll('%%DURATION%%',String(cursor)).replace('%%POSTER%%',poster).replace('%%HERO%%',input.heroSide||'right').replace('%%SCENES%%',htmlBody).replace('%%CONFIG%%',JSON.stringify(config));
fs.writeFileSync(path.join(root,'index.html'),result);
fs.writeFileSync(path.join(root,'build-manifest.json'),JSON.stringify({inputFile,topic:input.topic,duration:cursor,pages:config.pages,imports},null,2));
console.log(JSON.stringify({ok:true,pages:pages.length,duration:cursor,imports:imports.length}));
