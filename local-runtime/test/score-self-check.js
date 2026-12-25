const test = require('node:test');
const assert = require('node:assert/strict');
const { Router } = require('../dist/lib/router.js');

const tools = [
  ['mcp__github__create_issue', ['create', 'github', 'issue'], 'Create an issue in a GitHub repository.'],
  ['mcp__github__list_issues', ['list', 'github', 'issue'], 'List issues from a GitHub repository.'],
  ['mcp__github__create_pull_request', ['create', 'github', 'pull', 'request'], 'Create a GitHub pull request.'],
  ['mcp__github__search_repository', ['search', 'github', 'repository'], 'Search GitHub repositories.'],
  ['mcp__github__update_issue', ['update', 'github', 'issue'], 'Update a GitHub issue.'],
].map(([name, triggers, description]) => ({
  name, triggers, description, source: 'mcp:github', provider: 'github', category: 'dev',
  inputSchema: { type: 'object', properties: {} }, zhTriggers: [], tags: [], examples: [],
  boostKeywords: '', usageCount: 0, successRate: 0, gateOpen: true, toolOpen: true,
  searchText: `${name} ${description}`.toLowerCase(), lastUsedAt: null,
}));

const queryTarget = new Map([
  ['create GitHub issue', ['mcp__github__create_issue', 0.85]],
  ['list GitHub issues', ['mcp__github__list_issues', 0.85]],
  ['create GitHub pull request', ['mcp__github__create_pull_request', 0.85]],
  ['search GitHub repository', ['mcp__github__search_repository', 0.85]],
  ['update GitHub issue', ['mcp__github__update_issue', 0.85]],
  ['quantum gardening', ['mcp__github__search_repository', 0.30]],
  ['piano tuning', ['mcp__github__search_repository', 0.30]],
  ['medieval recipes', ['mcp__github__search_repository', 0.30]],
]);

class FakeEmbedding {
  async isAvailable() { return true; }
  async embed(query) { this.query = query; return [1]; }
}
class FakeVectorIndex {
  search(_vector) {
    const [name, score] = queryTarget.get(this.embedding.query) || ['mcp__github__search_repository', 0.30];
    return [{ name, score }];
  }
  build() { return { indexed: tools.length, categories: 1 }; }
  stats() { return { tools: tools.length, dimension: 1, memoryKB: 1 }; }
}

function makeRouter() {
  const registry = {
    getAll: () => tools,
    get: name => tools.find(t => t.name === name) || null,
    getGateMap: () => ({}),
    size: tools.length,
  };
  const embedding = new FakeEmbedding();
  const vector = new FakeVectorIndex();
  vector.embedding = embedding;
  return new Router(registry, vector, embedding);
}

// Reconstruct the old behavior's confidence: min-max made a one-result vector
// hit equal 2.0, and the old successRate default added another 1.0.
function legacyConfidence(result) {
  const hasSemantic = result.stages.semantic > 0;
  return result.stages.trigger + result.stages.keyword + (hasSemantic ? 1 : 0) + 1;
}

test('confidence calibration keeps related queries above and unrelated queries below the auto gate', async () => {
  const router = makeRouter();
  const related = [...queryTarget.keys()].slice(0, 5);
  const unrelated = [...queryTarget.keys()].slice(5);
  const rows = [];
  for (const query of [...related, ...unrelated]) {
    const { results } = await router.route(query, { topK: 1 });
    assert.equal(results.length, 1, `expected a scored candidate for ${query}`);
    const result = results[0];
    const oldScore = legacyConfidence(result);
    const auto = result.score >= 2.0;
    rows.push({ query, old: oldScore.toFixed(2), current: result.score.toFixed(2), auto });
    if (related.includes(query)) assert.equal(auto, true, query);
    else assert.equal(auto, false, query);
  }
  console.log('\nConfidence self-check (legacy min-max/prior vs fixed absolute score):');
  console.table(rows);
  assert.ok(rows.slice(5).every(row => Number(row.old) >= 2), 'legacy model should expose the false-positive baseline');
  assert.ok(rows.slice(5).every(row => row.auto === false), 'unrelated queries must not auto-execute');
});
