'use strict';

const content = (text) => [...String(text || '')].filter((char) => /[\p{L}\p{N}\p{S}\p{M}]/u.test(char));

function retimeEditedText(text, sourceCharacters, startMs, endMs) {
  const target = content(text);
  const source = (Array.isArray(sourceCharacters) ? sourceCharacters : []).filter((row) => row && typeof row.char === 'string');
  if (!target.length || !source.length) throw new Error('口播文字或逐字时间戳为空。');
  const n = source.length, m = target.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) {
    dp[i][j] = source[i].char === target[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const matches = new Map();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (source[i].char === target[j]) { matches.set(j, i); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  const result = Array(m);
  for (const [j, i] of matches) result[j] = { char: target[j], startMs: Number(source[i].startMs), endMs: Number(source[i].endMs) };
  for (let j = 0; j < m;) {
    if (result[j]) { j++; continue; }
    const first = j;
    while (j < m && !result[j]) j++;
    const leftIndex = matches.get(first - 1);
    const rightIndex = matches.get(j);
    const oldFirst = leftIndex === undefined ? 0 : leftIndex + 1;
    const oldLast = rightIndex === undefined ? n - 1 : rightIndex - 1;
    const begin = oldFirst <= oldLast ? Number(source[oldFirst].startMs) : leftIndex === undefined ? startMs : Number(source[leftIndex].endMs);
    const finish = oldFirst <= oldLast ? Number(source[oldLast].endMs) : rightIndex === undefined ? endMs : Number(source[rightIndex].startMs);
    const step = Math.max(1, (finish - begin) / (j - first));
    for (let k = first; k < j; k++) {
      const start = Math.round(begin + (k - first) * step);
      result[k] = { char: target[k], startMs: start, endMs: Math.max(start + 1, Math.round(begin + (k - first + 1) * step)) };
    }
  }
  return result;
}

module.exports = { retimeEditedText };
