'use strict';
const fs = require('node:fs');
const path = require('node:path');

const directory = path.join(__dirname, 'knowledge-base');

// Each file is independently reviewable, with stable panel and control IDs.
// Read on demand so edits to the local knowledge base apply to the next question.
function loadControlGroups() {
  const ids = JSON.parse(fs.readFileSync(path.join(directory, 'index.json'), 'utf8'));
  return ids.map(id => JSON.parse(fs.readFileSync(path.join(directory, id + '.json'), 'utf8')));
}

module.exports = { loadControlGroups };
