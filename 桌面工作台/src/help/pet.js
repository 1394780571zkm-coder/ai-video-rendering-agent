'use strict';
(() => {
  const $ = s => document.querySelector(s);
  const {control, ask, listen, openOnboarding} = window.helper;
  const main = $('main'), form = $('form'), input = $('input');
  const history = [];
  let active = null, current = null, ai = true, busy = false, drag, pass = false;

  function add(parent, tag, text, cls = '', click) {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    if (click) el.onclick = click;
    parent.append(el);
    return el;
  }

  function reset(status) {
    main.replaceChildren();
    main.scrollTop = 0;
    $('#state').textContent = status;
    $('footer').hidden = true;
  }

  function choices(items) {
    const list = add(main, 'div', '', 'choices');
    items.forEach(label => add(list, 'button', label, '', () => submit(label, false)));
  }

  function welcome() {
    current = null;
    reset('工作台助手');
    add(main, 'h1', '你好，我是黑猫先生！');
    add(main, 'p', '告诉我你想实现什么效果，我会把作者的设计思路讲给你听；需要动手操作时，自动带你跳窗口、亮标按钮一步步点。');
    const tourRow = add(main, 'div', '', 'tour-row');
    add(tourRow, 'button', '▶ 新手全流程 PPT', 'tour-btn', () => openOnboarding?.({ mode: 'quest' }));
    add(tourRow, 'button', '📖 各功能页面详解', 'tour-btn', () => openOnboarding?.({ mode: 'hub' }));
    const slot = add(main, 'div', '', 'choices');
    add(slot, 'button', '完整创作流程', '', () => submit('完整创作流程', false));
    window.helper.topics().then(topics => {
      const preferred = [
        ['新建文稿', '新建与编写文稿'],
        ['划选记录想法/素材', '划选文字记录想法与素材'],
        ['语音跟随提词', '语音跟随提词录口播'],
        ['导入口播去口误', '导入当前文稿的口播音视频'],
        ['无稿剪辑', '无稿剪辑（外部写稿直接导入口播）'],
        ['给单元做动画', '给单元挑选原子化技能并制作动画'],
        ['制作视频封面', '制作视频封面'],
        ['单篇技能出片', '单篇原子技能快速出片'],
        ['从原片吸收技能', '从原片吸收创造原子化技能'],
        ['连接与费用建议', '连接智能助手账号（Codex 与 MiniMax 选择建议）']
      ];
      for (const [shortLabel, topicTitle] of preferred.filter(([, t]) => topics.includes(t))) {
        add(slot, 'button', shortLabel, '', () => submit(topicTitle, false));
      }
      add(slot, 'button', '全部指南', '', () => {
        reset('黑猫手册');
        choices(topics);
        add(main, 'button', '返回首页', '', welcome);
      });
    }).catch(() => { slot.textContent = '暂时无法读取本地手册。'; });
    add(main, 'small', ai
      ? 'AI 模式会结合作者教程与界面按钮状态回答，并自动判断是否弹出分步亮标引导。点脚下的 AI 可切为本地查询。'
      : '本地手册模式已开启。点击脚下的「本地」可切回 AI 问答。');
    add(main, 'small', '点击黑猫先生收起或展开，按住我可以拖动换位置。');
  }

  function show(result, triggerAutoGuide = false) {
    current = result;
    reset(result.source);
    add(main, 'h1', result.question);
    if (result.designIntent) {
      const box = add(main, 'div', '', 'intent-box');
      add(box, 'strong', '作者设计理解');
      add(box, 'p', result.designIntent);
    }
    add(main, 'p', result.note);
    if (result.steps.length) {
      const list = add(main, 'div', '', 'steps');
      let workspace;
      result.steps.forEach((step, index) => {
        if (workspace !== step.workspace) add(list, 'small', workspace = step.workspace);
        const item = add(list, 'button', '', 'step', () => control('locate', {id: result.id, index}));
        add(item, 'b', String(index + 1));
        add(item, 'span', step.text);
      });
      const start = add(main, 'button', '带我操作  →', 'primary', () => control('locate', {id: result.id, index: 0}));
      main.insertBefore(start, list);
      if (triggerAutoGuide && result.autoGuide) {
        control('locate', {id: result.id, index: 0});
      }
    }
    if (result.choices.length) {
      add(main, 'small', '相关操作指南');
      choices(result.choices);
    }
    update();
  }

  function update() {
    const guiding = active?.id === current?.id && !!active?.id;
    $('footer').hidden = !guiding && !active?.message;
    $('#stop').hidden = !guiding;
    $('#progress').textContent = guiding
      ? '第 ' + (active.index + 1) + ' / ' + current.steps.length + ' 步 · 按钮右上方已弹出引导'
      : active?.message || '';
    main.querySelectorAll('.step').forEach((el, i) => {
      const selected = guiding && i === active.index;
      el.classList.toggle('current', selected);
      if (selected && i > 0) el.scrollIntoView({block: 'nearest'});
    });
  }

  function records() {
    reset('本次会话 · 最近 20 条');
    current = null;
    add(main, 'h1', '问答记录');
    if (!history.length) add(main, 'p', '这里会保留每次提问和完整步骤。关闭黑猫先生后清空。');
    for (const entry of history) add(main, 'button', entry.question, 'step', () => show(entry, false));
    const actions = add(main, 'div', '', 'actions');
    add(actions, 'button', '返回首页', '', welcome);
    if (history.length) add(actions, 'button', '清空记录', '', () => { control('clear'); history.length = 0; welcome(); });
  }

  async function submit(question, useAI) {
    if (busy || !question) return;
    active = current = null; busy = true; input.value = '';
    reset(useAI ? '黑猫先生思考中' : '查阅黑猫手册');
    add(main, 'h1', question);
    add(main, 'p', useAI ? '正在结合作者教程与当前界面状态为你解答…' : '正在翻阅作者手册与按钮说明…');
    if (useAI) add(main, 'button', '直接看本地手册', 'step', () => control('cancel'));
    try {
      const result = await ask({question, ai: useAI});
      const entry = {...result, question};
      history.unshift(entry);
      if (history.length > 20) history.pop();
      show(entry, true);
    } catch {
      reset('查询失败');
      add(main, 'p', '暂时无法读取手册，请重新提问。');
      input.value = question;
    } finally {
      busy = false;
    }
  }

  form.onsubmit = e => { e.preventDefault(); submit(input.value.trim(), ai); };
  $('#history').onclick = () => { if (!busy) records(); };
  $('#close').onclick = () => control('close');
  $('#stop').onclick = () => control('stop');
  $('#mode').onclick = () => {
    ai = !ai;
    $('#mode').textContent = ai ? 'AI' : '本地';
    $('#mode').setAttribute('aria-pressed', String(ai));
    if (!busy && !current) welcome();
    input.focus();
  };
  function toggle(fold) {
    document.body.classList.toggle('compact', fold);
    if (!fold) input.focus();
    else input.blur();
  }
  $('#fold').onclick = () => toggle(true);
  const cat = $('#cat');
  cat.onpointerdown = e => {
    if (e.button !== 0) return;
    cat.setPointerCapture(e.pointerId);
    drag = {x: e.screenX - window.screenX, y: e.screenY - window.screenY, originX: e.screenX, originY: e.screenY};
  };
  cat.onpointermove = e => {
    if (!drag) return;
    if (Math.hypot(e.screenX - drag.originX, e.screenY - drag.originY) > 4) drag.moved = true;
    if (drag.moved) control('move', {x: e.screenX - drag.x, y: e.screenY - drag.y});
  };
  cat.onpointercancel = () => { drag = null; };
  cat.onclick = () => {
    if (!drag?.moved) toggle(!document.body.classList.contains('compact'));
    drag = null;
  };
  // Let desktop clicks pass through the transparent space around the sprite.
  window.addEventListener('mousemove', e => {
    const next = !drag && !e.target.closest('.bubble,form,#cat');
    if (pass !== next) { pass = next; control('pass', pass); }
  });
  listen(status => {
    if (status.expand) { toggle(false); return; }
    active = status;
    if (status.id && current?.id !== status.id) {
      const found = history.find(e => e.id === status.id);
      if (found) show(found, false);
    } else update();
  });
  welcome();
  input.focus();
})();
