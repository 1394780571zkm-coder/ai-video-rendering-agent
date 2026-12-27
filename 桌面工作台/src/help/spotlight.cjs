'use strict';
// Runs in an Electron isolated world. No access to preload or page JS.
module.exports = function spotlight(step) {
  globalThis.workbenchGuide?.dispose();
  if (!step) return;
  const host = document.createElement('div');
  host.id = 'workbench-guide';
  host.popover = 'manual';
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;overflow:visible;background:none;border:0;padding:0;z-index:2147483647';
  const shadow = host.attachShadow({mode: 'open'});
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    *{box-sizing:border-box;font:14px/1.5 "Microsoft YaHei",sans-serif}
    @keyframes pulseMark{0%,100%{box-shadow:0 0 0 2px #fff,0 0 14px #ff722faa,0 0 0 9999px #17132145}50%{box-shadow:0 0 0 3px #fff,0 0 24px #ff722fff,0 0 0 9999px #17132145}}
    #mark{position:fixed;border:3px solid #ff722f;border-radius:10px;box-shadow:0 0 0 2px #fff,0 0 18px #ff722fcc,0 0 0 9999px #17132145;pointer-events:none;animation:pulseMark 1.8s ease-in-out infinite}
    aside{position:fixed;width:min(324px,95vw);padding:14px 16px;background:#fffdf9;color:#2c201b;border-radius:16px;box-shadow:0 8px 30px #2411014a;pointer-events:auto;border:1.5px solid #ffb98a}
    header,footer{display:flex;align-items:center;gap:6px}
    b{color:#ae410c;font-weight:700;flex:1;font-size:12px}
    p{margin:7px 0 11px;font-weight:600}
    small{display:block;color:#91532b;font-size:12px;margin-bottom:8px}
    button{cursor:pointer;color:#43352b;border:none;background:#f4eee8;padding:5px 11px;border-radius:9px;font-size:13px}
    header button{padding:0 6px;background:none;font-size:18px}
    button:hover{filter:brightness(.93)}button:disabled{opacity:.4;cursor:default}
    footer button:last-child{margin-left:auto;background:#c34b12;color:white}
  `);
  shadow.adoptedStyleSheets = [sheet];
  shadow.innerHTML = '<div id="mark"></div><aside role="dialog" aria-label="黑猫先生操作引导"><header><b></b><button aria-label="退出引导" data-do="stop">×</button></header><p></p><small></small><footer><button data-do="back">上一步</button><button data-do="stop">退出</button><button data-do="next"></button></footer></aside>';
  const get = s => shadow.querySelector(s);
  const mark = get('#mark'), card = get('aside');
  get('b').textContent = '黑猫先生 · ' + step.workspace + '　第 ' + (step.index + 1) + ' / ' + step.total + ' 步';
  get('p').textContent = step.text;
  get('[data-do=back]').disabled = !step.index;
  get('[data-do=next]').textContent = step.index + 1 === step.total ? '完成引导' : '下一步';
  let target, stopped = false, action = '', rect;
  const controller = new AbortController();
  const options = {capture: true, signal: controller.signal};
  const started = Date.now();
  function dispose() {
    stopped = true;
    controller.abort();
    clearInterval(timer);
    host.remove();
  }
  function send(cmd) { action = cmd; dispose(); }
  shadow.addEventListener('click', event => {
    const cmd = event.target.dataset.do;
    if (cmd) send(cmd);
  });
  function advance(event) {
    if (!event.isTrusted || !target || !event.composedPath().includes(target) || target.matches(':disabled,[aria-disabled=true]')) return;
    if (event.type === 'click' ? target.matches('button,[role=button],#styleGallery') : target.matches('select,input[type=range],input[type=checkbox]')) send('next');
  }
  document.addEventListener('click', advance, options);
  document.addEventListener('change', advance, options);
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); send('stop'); }
  }, options);
  const clamp = (v, max) => Math.max(8, Math.min(v, Math.max(8, max - 8)));
  function update() {
    if (stopped) return;
    const modal = document.querySelector('dialog:modal');
    const parent = modal || document.body;
    if (host.parentNode !== parent) parent.append(host);
    if (!host.matches(':popover-open')) host.showPopover();
    const found = [...parent.querySelectorAll(step.selector)].find(el => el.checkVisibility({visibilityProperty: true, opacityProperty: true}) && el.getClientRects().length);
    if (found && target !== found) found.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'});
    target = found;
    const r = target?.getBoundingClientRect();
    let visible = r && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    if (visible) {
      card.style.pointerEvents = 'none';
      const top = document.elementFromPoint(clamp(r.x + r.width / 2, innerWidth), clamp(r.y + r.height / 2, innerHeight));
      visible = target.contains(top) || top?.contains(target);
      card.style.pointerEvents = '';
    }
    const disabled = target?.matches(':disabled,[aria-disabled=true]') || target?.closest('[inert]');
    const message = !visible ? Date.now() - started < 1600 ? '黑猫先生正在定位按钮…' : step.missing :
      disabled ? '此项暂不可用，请先完成前置步骤或等待当前任务结束。' : '';
    if (get('small').textContent !== message) get('small').textContent = message;
    mark.hidden = !visible;
    const w = card.offsetWidth, h = card.offsetHeight;
    let x = (innerWidth - w) / 2, y = innerHeight - h - 25;
    if (visible) {
      mark.style.cssText = 'left:' + (r.x - 5) + 'px;top:' + (r.y - 5) + 'px;width:' + (r.width + 10) + 'px;height:' + (r.height + 10) + 'px';
      const gap = 12;
      // 优先显示在亮标按钮的右上方；靠近窗口边缘时智能避让，不遮挡按钮本身。
      const canRight = r.right + gap + w <= innerWidth - 8;
      const canAbove = r.top - gap - h >= 8;
      if (canRight && canAbove) {
        x = r.right + gap;
        y = r.top - h - gap;
      } else if (canAbove) {
        x = clamp(r.right - 24, innerWidth - w);
        y = r.top - h - gap;
      } else if (canRight) {
        x = r.right + gap;
        y = clamp(r.top - 12, innerHeight - h);
      } else if (r.bottom + gap + h <= innerHeight - 8) {
        x = clamp(r.right - w, innerWidth - w);
        y = r.bottom + gap;
      } else {
        x = clamp(r.left - w - gap, innerWidth - w);
        y = clamp(r.top - h + 28, innerHeight - h);
      }
    }
    card.style.left = clamp(x, innerWidth - w) + 'px';
    card.style.top = clamp(y, innerHeight - h) + 'px';
    const c = card.getBoundingClientRect();
    rect = [c.x, c.y, c.width, c.height];
    if (visible) rect.push(r.x, r.y, r.width, r.height);
  }
  const timer = setInterval(update, 180);
  globalThis.workbenchGuide = {dispose, status: () => ({action, rect})};
  update();
};
