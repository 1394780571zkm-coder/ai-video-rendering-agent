const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const local = require('node:path').join(process.env.PORTABLE_EXECUTABLE_DIR || '.', '.hf-runtime/node_modules/hyperframes/bin/hyperframes.mjs');
const args = process.argv.slice(2);
const result = fs.existsSync(local)
  ? spawnSync(process.execPath, [local, ...args], { stdio: 'inherit', cwd: process.cwd() })
  : spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', 'hyperframes@0.8.33', ...args], { stdio: 'inherit', cwd: process.cwd(), shell: process.platform === 'win32' });
if (result.error) { console.error(result.error.message); process.exit(1); }
process.exit(result.status ?? 1);
