const test = require('node:test');
const assert = require('node:assert/strict');
const { registerQlnCall } = require('../dist/tools/qln-call.js');
const { McpDiscovery } = require('../dist/lib/mcp-discovery.js');

const TARGET = 'mcp__foo__bar__do__work';
const SCHEMA = {
  type: 'object',
  properties: { value: { type: 'string', description: 'Value to process' } },
  required: ['value'],
};

function fakeZod() {
  const chain = {
    optional() { return this; },
    describe() { return this; },
  };
  return new Proxy({}, { get: () => () => chain });
}

function setup({ open = true, score = 3.5 } = {}) {
  const entry = {
    name: TARGET,
    description: 'Process a value',
    source: 'mcp:foo__bar',
    category: 'data',
    provider: 'foo__bar',
    inputSchema: SCHEMA,
    toolOpen: true,
    gateOpen: open,
  };
  const registry = {
    getAll: () => open ? [entry] : [],
    get: name => name === TARGET ? entry : null,
    stats: () => ({ total: open ? 1 : 0, byCategory: open ? { data: 1 } : {} }),
    recordUsage: () => {},
  };
  const router = {
    route: async () => ({
      results: open ? [{ ...entry, score }] : [],
      timing: { total: 1, stage1: 0, stage2: 0, stage3: 0 },
    }),
  };
  const calls = [];
  const discovery = {
    resolveTarget: target => target === TARGET ? { serverName: 'foo__bar', mcpTool: 'do__work' } : null,
    isGateOpen: () => open,
    callToolTarget: async (target, args) => {
      calls.push({ target, args });
      return { content: [{ type: 'text', text: 'executed' }], isError: false };
    },
  };
  const executor = { exec: async () => ({ result: 'local', source: 'local', elapsed: 0 }) };
  const registered = [];
  const server = { tool: (name, description, schema, handler) => registered.push({ name, description, schema, handler }) };
  registerQlnCall(server, fakeZod(), router, executor, registry, discovery);
  assert.equal(registered.length, 1);
  return { handler: registered[0].handler, toolName: registered[0].name, registry, calls };
}

function jsonContent(response) {
  return JSON.parse(response.content[0].text);
}

test('tools/list registration exposes exactly n2_qln_call', () => {
  const { handler, toolName } = setup();
  assert.equal(toolName, 'n2_qln_call');
});

test('search returns the registered full input schema and invocation executes', async () => {
  const { handler, calls } = setup();
  const search = jsonContent(await handler({ action: 'search', query: 'process value' }));
  assert.equal(search.matches.length, 1);
  const match = search.matches[0];
  assert.equal(match.target, TARGET);
  assert.equal(match.server, 'foo__bar');
  assert.equal(match.name, 'do__work');
  assert.deepEqual(match.input_schema, SCHEMA);
  assert.deepEqual(match.invocation.arguments.args, { value: '<string>' });

  const invocation = match.invocation.arguments;
  const result = await handler(invocation);
  assert.match(result.content[0].text, /executed/);
  assert.deepEqual(calls, [{ target: TARGET, args: { value: '<string>' } }]);
});

test('server gate removes search hits and returns a clear exec gate error', async () => {
  const { handler } = setup({ open: false });
  const search = await handler({ action: 'search', query: 'process value' });
  assert.doesNotMatch(search.content[0].text, new RegExp(TARGET.replaceAll('__', '\\\\__')));
  const exec = await handler({ action: 'exec', tool: TARGET, args: { value: 'x' } });
  assert.equal(exec.isError, true);
  assert.match(exec.content[0].text, /MCP 门未打开/);
  assert.match(exec.content[0].text, /foo__bar/);
});

test('unknown MCP target is rejected instead of delimiter-parsed', async () => {
  const { handler } = setup();
  const result = await handler({ action: 'exec', tool: 'mcp__foo__bar__not_discovered', args: {} });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Unknown MCP tool target/);
});

test('discovery route map preserves a server name containing __', () => {
  const discovery = Object.create(McpDiscovery.prototype);
  discovery._targetMap = new Map();
  discovery._registry = {
    getAll: () => [],
    registerBatch: entries => entries.length,
  };
  const count = discovery._indexTools('foo__bar', [{ name: 'do__work', description: 'Process a value', inputSchema: SCHEMA }]);
  assert.equal(count, 1);
  assert.deepEqual(discovery.resolveTarget(TARGET), { serverName: 'foo__bar', mcpTool: 'do__work' });
});

test('auto low confidence uses the same structured matches contract', async () => {
  const { handler } = setup({ score: 0.25 });
  const result = jsonContent(await handler({ action: 'auto', query: 'uncertain', args: {} }));
  assert.equal(result.matches.length, 1);
  assert.equal(result.auto.executed, false);
  assert.equal(result.auto.reason, 'low_confidence');
});
