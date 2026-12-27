const RULES = Object.freeze([
  Object.freeze({ type: "ensemble_discussion", label: "群体讨论", pattern: /(讨论|争论|商量|议论|纷纷说道|七嘴八舌)/g }),
  Object.freeze({ type: "stepped_traverse", label: "逐格靠近或移动", pattern: /(一步一步|一点一点|靠近|逼近|跟上|走向|走过去|追上)/g }),
  Object.freeze({ type: "enter_wobble", label: "场外入场", pattern: /(走进|跑进|闯进|赶来|来到画面|从.+进入)/g }),
  Object.freeze({ type: "exit_wobble", label: "逐格退场", pattern: /(离开|退出|走出|跑出|退场)/g }),
  Object.freeze({ type: "camera_focus", label: "镜头强调", pattern: /(注意|聚焦|盯住|看向|突然发现|危险|关键|强调)/g }),
  Object.freeze({ type: "spotlight", label: "聚光灯孔径", pattern: /(聚光灯|只照向|瞄向|把目光集中|所有人注意|众人注意)/g }),
  Object.freeze({ type: "reaction_symbol", label: "反应符号", pattern: /(疑惑|不明白|困惑|紧张|尴尬|吃惊|震惊|冒汗)/g }),
  Object.freeze({ type: "point_beat", label: "指向或强调动作", pattern: /(指出|指着|强调|警告|提醒)/g }),
  Object.freeze({ type: "state_switch", label: "人物状态切换", pattern: /(变得|转为|突然笑|突然哭|愤怒|害怕|痛苦|惊讶)/g }),
]);

export function routeSemanticCues(sourceText) {
  const text = String(sourceText || "");
  const cues = [];
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    for (const match of text.matchAll(rule.pattern)) {
      cues.push({
        type: rule.type,
        label: rule.label,
        evidence: match[0],
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  return cues.sort((a, b) => a.start - b.start || a.type.localeCompare(b.type));
}

export function auditAuthoredEvents(sourceText, events) {
  const text = String(sourceText || "");
  const cues = routeSemanticCues(text);
  const errors = [];
  const warnings = [];
  for (const event of events) {
    const evidence = String(event.evidence || "").trim();
    if (!evidence) {
      errors.push(`${event.type} 缺少 evidence，不能脱离文稿编排动作或特效`);
      continue;
    }
    if (!text.includes(evidence)) {
      errors.push(`${event.type} 的 evidence 不是文稿原文片段: ${evidence}`);
    }
  }

  return { cues, errors, warnings };
}

export const supportedCueTypes = Object.freeze(RULES.map((rule) => rule.type));
