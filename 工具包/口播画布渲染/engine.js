/* Original semantic scene renderer. Restricted easing is loaded by index.html separately. */
(() => {
const P=window.SCENE, root=document.getElementById('stage'), W=P.width||1920,H=P.height||1080;
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tl=gsap.timeline({paused:true});window.__timelines={scene:tl};
const clamp=x=>Math.max(0,Math.min(1,x));
const rect=(el,b)=>Object.assign(el.style,{left:b[0]+'px',top:b[1]+'px',width:b[2]+'px',height:b[3]+'px'});
const restricted=window.USE_RESTRICTED_MOTION?window.RESTRICTED_MOTION:null;
const ease=restricted?.pop||'power3.out';
function el(tag,id,cls,parent=root){const existing=$(id);if(existing)return existing;const e=document.createElement(tag);e.id=id;e.className=cls||'';parent.appendChild(e);return e;}
function clip(item){const wrap=el('div',item.id,'video-shell');rect(wrap,item.rect||[0,0,W,H]);wrap.style.zIndex=item.z||1;
 const v=el('video',item.id+'-media','',wrap);if(!v.getAttribute('src'))v.src=item.src;v.muted=true;v.playsInline=true;v.setAttribute('data-start',String(item.start||0));v.setAttribute('data-duration',String(item.end-(item.start||0)));v.setAttribute('data-track-index',String(item.track||0));v.setAttribute('data-media-start',String(item.sourceStart||0));v.style.objectFit=item.fit||'cover';v.style.objectPosition=item.position||'center';
 if(item.frame)wrap.classList.add('framed');return wrap;}
for(const v of P.videos||[])clip(v);
function show(e,start,end,kind='pop'){
 tl.set(e,{opacity:0},0);let vals=kind==='slide'?{opacity:0,x:90}:kind==='rise'?{opacity:0,y:65}:{opacity:0,scale:.78,rotation:-4};
 tl.fromTo(e,vals,{opacity:1,x:0,y:0,scale:1,rotation:0,duration:.42,ease},start);
 if(end<P.duration-.05)tl.to(e,{opacity:0,y:-24,duration:.2,ease:'power2.in'},end-.2);
}
function artwork(kind,color){
 const common=`fill="none" stroke="${color}" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"`;
 const paths={pen:'M78 182 L181 79 L217 115 L114 218 L69 231 Z M167 93 L203 129 M69 231 L83 192',screen:'M51 56 H244 V189 H51 Z M149 189 V229 M106 232 H193 M81 89 L117 126 L151 92 L210 151',folder:'M44 86 H119 L144 112 H248 V219 H44 Z',brain:'M143 65 C98 29 58 70 77 113 C31 134 57 188 98 183 C109 224 155 210 153 178 V85 M161 66 C207 30 248 75 226 116 C270 136 244 190 204 182 C193 224 151 209 155 179',hand:'M111 229 V138 C111 116 137 116 137 138 V49 C137 21 166 21 166 49 V137 V92 C166 68 193 68 193 92 V146 V110 C193 87 219 88 219 110 V157 V132 C219 111 245 111 245 133 V202 C245 249 206 274 165 273 C133 271 97 248 80 225 L55 191 C39 169 62 151 79 172 Z',spark:'M147 39 L170 112 L242 136 L170 160 L147 236 L122 160 L48 136 L122 112 Z'};
 return `<svg viewBox="0 0 300 300" aria-hidden="true"><path d="${paths[kind]||paths.folder}" ${common}/></svg>`;
}
function node(o,parent=root){const e=el('div',o.id,'object '+(o.style||''),parent);rect(e,o.rect);e.style.zIndex=o.z||8;if(o.color)e.style.setProperty('--item-color',o.color);
 if(o.type==='paper'){e.classList.add('paper');e.innerHTML=(o.kicker?`<small class="eyebrow">${esc(o.kicker)}</small>`:'')+(o.lines||[[{text:o.label}]]).map(line=>`<div class="type-line">${line.map(r=>`<span class="${r.mark?'marked ':''}${r.accent?'accent ':''}">${esc(r.text)}</span>`).join('')}</div>`).join('')+(o.caption?`<small class="caption">${esc(o.caption)}</small>`:'');}
 else if(o.type==='concept'){e.classList.add('concept');e.innerHTML=`<img class="cutout-art" src="${esc(o.src)}"><div class="concept-tile"><strong>${esc(o.label)}</strong></div><small>${esc(o.caption||'')}</small>`;}
 else if(o.type==='clock'){e.classList.add('clock');e.innerHTML=`<svg viewBox="0 0 240 240"><circle cx="120" cy="120" r="105" fill="#fffaf0" stroke="#292924" stroke-width="7"/>${Array.from({length:12},(_,i)=>`<path d="M120 23V36" stroke="#292924" stroke-width="${i%3?3:5}" transform="rotate(${i*30} 120 120)"/>`).join('')}<path class="hour-hand" d="M120 120L120 68" stroke="#292924" stroke-width="9" stroke-linecap="round"/><path class="second-hand" d="M120 137V38" stroke="#bb4033" stroke-width="4" stroke-linecap="round"/><circle cx="120" cy="120" r="7" fill="#292924"/></svg><small>${esc(o.caption||'')}</small>`;tl.fromTo(e.querySelector('.second-hand'),{rotation:0,svgOrigin:'120 120'},{rotation:o.turns?360*o.turns:150,duration:o.end-o.start,ease:'none',svgOrigin:'120 120'},o.start);tl.set(e.querySelector('.hour-hand'),{rotation:45,svgOrigin:'120 120'},0);}
 else
 if(o.type==='image'){const im=document.createElement('img');im.src=o.src;im.style.objectFit=o.fit||'contain';e.append(im);}
 else if(o.type==='window'){e.innerHTML=`<div class="window-bar"><i></i><i></i><i></i><b>${esc(o.label)}</b></div><div class="window-well"></div>`;}
 else if(o.type==='hand'){e.innerHTML=artwork('hand',o.color||'#252b39');}
 else if(o.type==='icon'){e.innerHTML=artwork(o.icon,o.ink||'#252b39')+(o.label?`<strong>${esc(o.label)}</strong>`:'');}
 else if(o.type==='point'){e.innerHTML=`<i class="point-dot"></i><strong>${esc(o.label)}</strong>`;}
 else {e.innerHTML=`${o.kicker?`<small>${esc(o.kicker)}</small>`:''}${o.label?`<strong>${esc(o.label)}</strong>`:''}`;}
 if(o.fontSize)e.style.fontSize=o.fontSize+'px';if(o.rotation)e.style.rotate=o.rotation+'deg';show(e,o.start||0,o.end??P.duration,o.enter||'pop');return e;}
const world=el('div','world','world');
for(const o of P.objects||[])node(o,o.world?world:root);
for(const x of P.lines||[]){const svg=el('div',x.id,'connection',x.world?world:root);svg.style.zIndex=x.z||9;svg.innerHTML=`<svg viewBox="0 0 ${W} ${H}"><path d="${esc(x.path)}" stroke="${x.color||'#d63b2a'}" stroke-width="${x.width||4}" fill="none" stroke-linecap="round"/></svg>`;const p=svg.querySelector('path'),L=p.getTotalLength();gsap.set(p,{strokeDasharray:L,strokeDashoffset:L});tl.set(svg,{opacity:0},0);tl.set(svg,{opacity:1},x.start);tl.to(p,{strokeDashoffset:0,duration:.6,ease:'power2.out'},x.start);if(x.end<P.duration)tl.to(svg,{opacity:0,duration:.2},x.end-.2);}
for(const a of P.actions||[]){const e=$(a.target);if(!e)throw Error('Unknown action target '+a.target);const t=a.at;
 if(a.verb==='toss'){const d=a.duration||.75;tl.to(e,{x:a.to[0],y:a.to[1],rotation:a.rotation||12,scale:.72,duration:d*.7,ease:'power2.in'},t);tl.to(e,{scale:0,opacity:0,duration:d*.3,ease:'power2.in'},t+d*.7);}
 else if(a.verb==='move')tl.to(e,{x:a.x||0,y:a.y||0,scale:a.scale||1,rotation:a.rotation||0,duration:a.duration||.6,ease:'power3.inOut'},t);
 else if(a.verb==='focus')tl.to(e,{x:a.x||0,y:a.y||0,scale:a.scale||1,transformOrigin:a.origin||'50% 50%',duration:a.duration||.75,ease:'power3.inOut'},t);
 else if(a.verb==='exit')tl.to(e,{x:a.x||-1050,opacity:0,duration:a.duration||.45,ease:'power3.inOut'},t);
 else if(a.verb==='frame'){e.classList.add('morph-frame');const bw=parseFloat(e.style.width),bh=parseFloat(e.style.height),sx=a.rect[2]/bw,sy=a.rect[3]/bh;tl.set(e,{borderWidth:(a.border??10)/sx,borderRadius:(a.radius??22)/sx,transformOrigin:'0 0'},t);tl.to(e,{opacity:1,x:a.rect[0]-parseFloat(e.style.left),y:a.rect[1]-parseFloat(e.style.top),scaleX:sx,scaleY:sy,rotation:a.rotation??-1,duration:a.duration||.7,ease:'power3.inOut'},t);}
 else if(a.verb==='spin')tl.to(a.part?e.querySelector(a.part):e,{rotation:a.rotation??360,duration:a.duration||1,ease:a.ease||'power2.inOut'},t);
 else if(a.verb==='ring'){const b=a.rect,wrap=el('div','ring-'+t,'ring',e.closest('#world')?world:root);rect(wrap,b);wrap.innerHTML=`<svg viewBox="0 0 600 220"><path d="${restricted?.ellipse||'M 35 120 C 12 13 551 -9 570 98 C 601 211 16 235 29 109 C 33 79 51 53 84 41'}"/></svg>`;const p=wrap.querySelector('path'),L=p.getTotalLength();gsap.set(p,{strokeDasharray:L,strokeDashoffset:L});tl.set(wrap,{opacity:0},0);tl.set(wrap,{opacity:1},t);tl.to(p,{strokeDashoffset:0,duration:.55,ease:'power2.out'},t);tl.to(wrap,{opacity:0,duration:.18},a.end||t+2);}
}
if(P.audio){const a=el('audio','original-audio','');if(!a.getAttribute('src'))a.src=P.audio.src;a.setAttribute('data-start','0');a.setAttribute('data-duration',P.duration);a.setAttribute('data-track-index','20');a.setAttribute('data-media-start',P.audio.sourceStart||0);}
root.style.background=P.background||'#eeeade';window.SCENE_READY=true;
})();
