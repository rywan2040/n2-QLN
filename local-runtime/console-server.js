"use strict";
// QLN 三级控制台后端：只绑 127.0.0.1，读真实索引，开关走 registry/managed 门（不删缓存）。
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Store } = require("./dist/lib/store.js");
const { Registry } = require("./dist/lib/registry.js");
const { Router } = require("./dist/lib/router.js");
const { VectorIndex } = require("./dist/lib/vector-index.js");
const { McpDiscovery } = require("./dist/lib/mcp-discovery.js");

const ROOT = __dirname;
const PORT = Number(process.env.QLN_CONSOLE_PORT || 17890);
const HOST = "127.0.0.1";

async function buildState() {
  const store = new Store(path.join(ROOT, "data"));
  await store.init();
  const registry = new Registry(store);
  registry.load();
  // 启动门表：与正式进程一致，从 servers-state.json 灌入
  try {
    const adopt = require("./dist/lib/hermes-adopt.js");
    const st = adopt.loadServersState(path.join(ROOT, "data", "servers-state.json"));
    if (registry.syncGateMapFromState) registry.syncGateMapFromState(st);
  } catch {}
  const router = new Router(registry, new VectorIndex(), null, {});
  const discovery = new McpDiscovery(registry, router, 15000, path.join(ROOT, "data"));
  const serversMeta = discovery.listServers ? discovery.listServers() : [];
  const metaByName = {};
  for (const s of serversMeta) metaByName[s.name] = s;
  const gateMap = registry.getGateMap ? registry.getGateMap() : {};
  const schema = require("./dist/lib/schema.js");
  const groups = new Map();
  for (const t of registry.getAll()) {
    const server = t.provider || schema.serverNameFromSource(t.source) || t.source || "unknown";
    if (!groups.has(server)) groups.set(server, []);
    groups.get(server).push({
      name: t.name,
      server,
      description: (t.description || "").slice(0, 300),
      serverOpen: !(server in gateMap && gateMap[server] === false) && t.gateOpen !== false,
      toolOpen: t.toolOpen !== false,
    });
  }
  // 托管清单里有、索引里暂无工具的服务器也要露出来（状态可见）
  for (const s of serversMeta) {
    if (!groups.has(s.name)) groups.set(s.name, []);
  }
  const servers = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, tools]) => {
    const m = metaByName[name] || {};
    return {
      name,
      origin: m.origin || "index",
      transport: m.transport || (tools.length ? "stdio" : "-"),
      enabled: m.enabled !== false && !(name in gateMap && gateMap[name] === false),
      status: m.status || "indexed",
      connected: !!m.connected,
      target: m.target || "",
      tools: tools.sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
  return { store, registry, router, discovery, payload: { generatedAt: new Date().toISOString(), servers } };
}

let ctxPromise = null;
function ctx() {
  if (!ctxPromise) ctxPromise = buildState();
  return ctxPromise;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/console.html")) {
      const c = await ctx();
      const tpl = fs.readFileSync(path.join(ROOT, "console.html"), "utf-8");
      const html = tpl.replace("__DATA_JSON__", JSON.stringify(c.payload).replace(/</g, "\\u003c"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(html);
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      const c = await ctx();
      return sendJson(res, 200, { ok: true, ...c.payload });
    }
    if (req.method === "POST" && url.pathname === "/api/action") {
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (raw.length > 65536) throw new Error("body too large"); }
      const body = JSON.parse(raw || "{}");
      const action = body.action;
      const c = await ctx();
      if (action === "enable" || action === "disable") {
        const name = body.name || body.tool;
        if (!name) return sendJson(res, 400, { ok: false, error: "missing name" });
        const r = await c.discovery.setEnabled(name, action === "enable");
        if (r && r.error && !r.ok) return sendJson(res, 400, { ok: false, error: r.error });
        try { c.router.invalidateIDF && c.router.invalidateIDF(); } catch {}
        return sendJson(res, 200, { ok: true, message: "OK", result: r });
      }
      if (action === "tool_enable" || action === "tool_disable") {
        const tool = body.tool || body.name;
        if (!tool) return sendJson(res, 400, { ok: false, error: "missing tool" });
        const r = c.registry.setToolGate(tool, action === "tool_enable");
        if (!r.ok) return sendJson(res, 400, { ok: false, error: r.error || "tool gate failed" });
        try { c.router.invalidateIDF && c.router.invalidateIDF(); } catch {}
        return sendJson(res, 200, { ok: true, message: "OK", result: r });
      }
      return sendJson(res, 400, { ok: false, error: "unknown action: " + action });
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("not found");
  } catch (e) {
    sendJson(res, 500, { ok: false, error: String(e && e.message || e) });
  }
});

server.listen(PORT, HOST, () => {
  console.error(`[QLN console] http://${HOST}:${PORT}/`);
});
