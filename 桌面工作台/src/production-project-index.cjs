'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');

// Recovery only needs project identity and Unit directories. Loading the full
// display model also walks materials and outputs on Electron's main thread.
async function loadProductionProjectIndex(workspaceRoot) {
  const projectsRoot = path.join(workspaceRoot, '项目');
  const entries = await fsp.readdir(projectsRoot, { withFileTypes: true }).catch(() => []);
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const projectRoot = path.join(projectsRoot, entry.name);
    const manifest = await fsp.readFile(path.join(projectRoot, '项目.json'), 'utf8')
      .then(JSON.parse).catch(() => null);
    if (!manifest?.id || !Array.isArray(manifest.units)) continue;
    projects.push({ id: manifest.id, projectRoot, units: manifest.units
      .filter((unit) => /^[a-zA-Z0-9_-]+$/.test(String(unit.id || '')))
      .map((unit) => ({ id: unit.id, unitRoot: path.join(projectRoot, 'units', unit.id) })) });
  }
  return { workspaceRoot, projects };
}

module.exports = { loadProductionProjectIndex };
