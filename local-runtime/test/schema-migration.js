const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../dist/lib/store.js');
const { Registry } = require('../dist/lib/registry.js');

 test('loading an old search_text refreshes schema terms and clears only its embedding', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'n2-qln-schema-'));
  const store = new Store(dataDir);
  await store.init();
  store.upsert({
    name: 'schema_tool', description: 'Read a document', source: 'local', category: 'file', provider: 'local',
    inputSchema: { type: 'object', properties: { file_path: { type: 'string', description: 'Path to read' } } },
    triggers: ['schema_tool'], tags: [], examples: [], endpoint: '', searchText: 'schema_tool read a document',
    boostKeywords: '', zhDescription: '', zhTriggers: [], embedding: [0.1, 0.2], usageCount: 0,
    successRate: 1, consecutiveFailures: 0, lastUsedAt: null,
  });
  const registry = new Registry(store, null, null);
  registry.load();
  const entry = registry.get('schema_tool');
  assert.match(entry.searchText, /file path: path to read/);
  assert.equal(entry.embedding, null);
  assert.equal(entry.successRate, 0);
  assert.equal(store.loadAll().length, 1);
  fs.rmSync(dataDir, { recursive: true, force: true });
});
