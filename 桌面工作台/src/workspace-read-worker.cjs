'use strict';

const { parentPort } = require('node:worker_threads');
const { readWorkspaceOperation } = require('./workspace-read-operations.cjs');

// Keep potentially large video hashes and catalog traversal off the native
// window's event loop. This worker reads files only; it never starts production.
parentPort.on('message', async ({ id, request }) => {
  try { parentPort.postMessage({ id, value: await readWorkspaceOperation(request) }); }
  catch (error) { parentPort.postMessage({ id, error: { message: error.message, code: error.code } }); }
});
