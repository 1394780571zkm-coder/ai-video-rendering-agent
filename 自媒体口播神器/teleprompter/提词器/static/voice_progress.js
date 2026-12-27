(function exposeVoiceProgress(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TeleprompterVoiceProgress = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createVoiceProgress() {
  "use strict";

  const PROGRESS_CONTRACT_VERSION = 1;

  function deriveVoiceProgressView(payload) {
    const data = payload || {};
    const spoken = Number(data.spoken_characters);
    const remaining = Number(data.remaining_characters);
    const total = Number(data.line_characters);
    const progressLineIndex = Number(data.progress_line_index);
    const recognizedRaw = data.recognized_text ?? data.latest_text;
    const recognizedText = String(recognizedRaw || "");
    const contractReady = (
      Number(data.progress_contract_version) === PROGRESS_CONTRACT_VERSION
      && Number.isInteger(spoken)
      && Number.isInteger(remaining)
      && Number.isInteger(total)
      && spoken >= 0
      && remaining >= 0
      && total >= 0
      && spoken <= total
      && remaining === total - spoken
    );

    if (!contractReady) {
      return {
        contractReady: false,
        recognizedText: recognizedText || "还没有开始识别",
        headline: "后台未加载朗读进度",
        alignment: "请完全退出旧程序后重新打开",
        tooltip: "",
        message: "当前仍是旧后台，无法记录本行已念和剩余字数；请完全退出软件后重新打开。",
      };
    }

    if (total === 0) {
      return {
        contractReady: true,
        recognizedText: recognizedText || "等待语音",
        headline: "等待开始语音跟随",
        alignment: "开始后将显示已念 / 总数 / 剩余",
        tooltip: "",
        message: "",
      };
    }

    const lineNumber = Number.isInteger(progressLineIndex)
      ? Math.max(1, progressLineIndex + 1)
      : 1;
    const spokenLineText = String(data.progress_spoken_text || "");
    const sourceText = String(data.progress_source_text || recognizedText);
    const lineText = String(data.progress_line_text || "");
    const remainingText = String(data.progress_remaining_text || "");
    return {
      contractReady: true,
      recognizedText: recognizedText || "等待语音",
      headline: `第 ${lineNumber} 行 · 已念 ${spoken} / ${total} · 剩 ${remaining}`,
      alignment: spokenLineText
        ? `本行已配对：${spokenLineText}`
        : `第 ${lineNumber} 行等待识别`,
      tooltip: [
        `识别文字：${sourceText}`,
        `本行文字：${lineText}`,
        `已经念到：${spokenLineText}`,
        `尚未念：${remainingText}`,
      ].join("\n"),
      message: "",
    };
  }

  function shouldDisableVoiceStart({ voiceAvailable, contractReady, microphoneAvailable, voiceRunning }) {
    return (
      voiceAvailable === false
      || contractReady === false
      || microphoneAvailable === false
      || Boolean(voiceRunning)
    );
  }

  return {
    PROGRESS_CONTRACT_VERSION,
    deriveVoiceProgressView,
    shouldDisableVoiceStart,
  };
});
