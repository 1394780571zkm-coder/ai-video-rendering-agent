'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

function readRecentProjectId(filePath) {
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return typeof data?.projectId === 'string' ? data.projectId : null;
  } catch {
    return null;
  }
}

async function writeRecentProjectId(filePath, projectId) {
  const target = path.resolve(filePath);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  try {
    await fsp.writeFile(temporary, JSON.stringify({ projectId }) + '\n', 'utf8');
    try {
      await fsp.rename(temporary, target);
    } catch (error) {
      if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
      await fsp.rm(target, { force: true });
      await fsp.rename(temporary, target);
    }
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {});
  }
}

module.exports = { readRecentProjectId, writeRecentProjectId };
