'use strict';

const { parentPort } = require('node:worker_threads');
const { createStudioMedia } = require('./studio-media.cjs');
let media;
parentPort.on('message', async ({ id, request }) => {
  try {
    const { tools, method, file, cacheRoot, cacheOnly } = request;
    media ||= createStudioMedia({
      tools: () => tools,
      send: (_channel, progress) => parentPort.postMessage({ progress }),
    });
    let value;
    if (method === 'encoder') value = await media.selectVideoEncoder();
    else if (method === 'probe') value = await media.probe(file);
    else if (['proxy', 'waveform', 'thumbnails'].includes(method)) {
      value = await media[method](cacheRoot, file, cacheOnly, request.rebuild);
    } else throw new Error('未知媒体操作');
    parentPort.postMessage({ id, value });
  } catch (error) {
    parentPort.postMessage({ id, error: { message: error.message, code: error.code } });
  }
});
