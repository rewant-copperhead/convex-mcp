/**
 * Stress lab for @vibeflowai/convex-mcp.
 *
 * A real Convex app (stress-lab/convex) mounted through `mcp.addHttpRoutes`
 * and driven end-to-end with convex-test over HTTP. Every test asserts what
 * the MCP / JSON-RPC spec (or the developer's declared schema) requires, so a
 * failing test is a bug in the library. "sanity" tests should pass.
 */
import { convexTest } from "convex-test";
import { anyApi } from "convex/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { defineMcpServer, prompt, tool, userText } from "../src/index.js";
import schema from "./convex/schema";

const modules = import.meta.glob("./convex/**/*.ts");
const TOKEN = "s3cret";

function setup() {
  return convexTest(schema, modules);
}
type T = ReturnType<typeof setup>;

let nextId = 1;
async function post(t: T, body: unknown, headers: Record<string, string> = {}) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
      "mcp-protocol-version": "2025-06-18",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function call(t: T, name: string, args: unknown) {
  const r = await post(t, {
    jsonrpc: "2.0",
    id: nextId++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return r.json;
}

async function openAccount(t: T, owner: string, cents: number) {
  const r = await call(t, "ledger.open", { owner, cents });
  return r.result.content[0].text as string; // string results come back as plain text
}

beforeEach(() => {
  process.env.MCP_TOKEN = TOKEN;
});
afterEach(() => {
  delete process.env.MCP_TOKEN;
});

describe("sanity (should pass)", () => {
  it("initialize + tools/list over a real Convex HTTP route", async () => {
    const t = setup();
    const init = await post(t, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lab", version: "1" } },
    });
    expect(init.status).toBe(200);
    const list = await post(t, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(list.json.result.tools.length).toBeGreaterThan(5);
  });

  it("open + balance round-trip", async () => {
    const t = setup();
    const id = await openAccount(t, "alice", 100);
    const r = await call(t, "ledger.balance", { id });
    expect(r.result.structuredContent).toEqual({ owner: "alice", cents: 100 });
  });
});

describe("result serialization", () => {
  it("BUG: a committed mutation returning int64 is reported to the client as a failure", async () => {
    const t = setup();
    const id = await openAccount(t, "bob", 100);
    const r = await call(t, "ledger.deposit", { id, cents: 50 });
    // The deposit DID commit...
    const bal = await call(t, "ledger.balance", { id });
    expect(bal.result.structuredContent.cents).toBe(150);
    // ...but the client is told it failed ("Do not know how to serialize a BigInt").
    expect(r.result.isError).not.toBe(true);
  });

  it("BUG: an agent that retries the 'failed' deposit double-charges the account", async () => {
    const t = setup();
    const id = await openAccount(t, "carol", 0);
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await call(t, "ledger.deposit", { id, cents: 10 });
      if (!r.result.isError) break; // well-behaved retry-on-error client
    }
    const bal = await call(t, "ledger.balance", { id });
    expect(bal.result.structuredContent.cents).toBe(10);
  });

  it("BUG: v.bytes() return values are silently turned into {}", async () => {
    const t = setup();
    const id = await openAccount(t, "dave", 0);
    await t.mutation(anyApi.ledger.setAvatar, { id, avatar: new Uint8Array([1, 2, 3]).buffer });
    const r = await call(t, "ledger.avatar", { id });
    expect(r.result.structuredContent.avatar).not.toEqual({});
  });

  it("BUG: Infinity / NaN results silently become null", async () => {
    const t = setup();
    const r = await call(t, "ledger.ratio", { a: 1, b: 0 });
    expect(r.result.structuredContent.ratio).not.toBeNull();
  });

  it("BUG: app data with a `type: \"text\"` field is mistaken for MCP resource content", async () => {
    const t = setup();
    await call(t, "messages.post", { type: "text", body: "hello world" });
    const r = await post(t, { jsonrpc: "2.0", id: 9, method: "resources/read", params: { uri: "chat://latest" } });
    const content = r.json.result.contents[0];
    expect(typeof content.text).toBe("string");
    expect(content.text).toContain("hello world");
  });
});

describe("argument validation", () => {
  it("BUG: object-level .refine() is dropped -> self-transfer reaches the database", async () => {
    const t = setup();
    const id = await openAccount(t, "erin", 100);
    const r = await call(t, "ledger.transfer", { from: id, to: id, cents: 30 });
    expect(r.error?.code).toBe(-32602);
  });

  it("BUG: .strict() is dropped -> a typo'd field is silently discarded instead of rejected", async () => {
    const t = setup();
    const a = await openAccount(t, "fay", 100);
    const b = await openAccount(t, "gus", 0);
    const r = await call(t, "ledger.transfer", { from: a, to: b, cents: 5, meno: "rent" });
    expect(r.error?.code).toBe(-32602);
  });

  it("BUG: a field with .default() is advertised as required in tools/list", async () => {
    const t = setup();
    const list = await post(t, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const ratio = list.json.result.tools.find((x: any) => x.name === "ledger.ratio");
    expect(ratio.inputSchema.required).not.toContain("b");
  });

  it("BUG: convexValidatorToZod({type:'int64'}) produces args Convex rejects", async () => {
    const t = setup();
    const r = await call(t, "ledger.openInt64", { owner: "hal", cents: "1000" });
    expect(r.result.isError).not.toBe(true);
  });

  it("BUG: convexValidatorToZod({type:'bytes'}) produces args Convex rejects", async () => {
    const t = setup();
    const id = await openAccount(t, "ivy", 0);
    const r = await call(t, "ledger.setAvatar", { id, avatar: "AQID" });
    expect(r.result.isError).not.toBe(true);
  });

  it("BUG: z.bigint() args (the natural fit for v.int64) crash defineMcpServer", () => {
    expect(() =>
      defineMcpServer({
        name: "x",
        version: "1",
        tools: { t: tool(anyApi.ledger.open, { kind: "mutation", args: { cents: z.bigint() } }) },
      }),
    ).not.toThrow();
  });

  it("BUG: a .transform()ed args schema crashes defineMcpServer with an opaque TypeError", () => {
    let err: unknown;
    try {
      defineMcpServer({
        name: "x",
        version: "1",
        tools: {
          t: tool(anyApi.ledger.open, {
            kind: "mutation",
            args: (z) => z.object({ owner: z.string() }).transform((v) => v) as any,
          }),
        },
      });
    } catch (e) {
      err = e;
    }
    expect(err === undefined || !(err instanceof TypeError)).toBe(true);
  });

  it("BUG: prompt arguments are strings on the wire, but z.number() prompt args reject them", async () => {
    const t = setup();
    const r = await post(t, {
      jsonrpc: "2.0",
      id: 1,
      method: "prompts/get",
      params: { name: "summarize", arguments: { days: "7" } },
    });
    expect(r.json.error).toBeUndefined();
  });
});

describe("JSON-RPC / MCP protocol conformance", () => {
  it("BUG: `ping` (mandatory in MCP) returns Method not found", async () => {
    const t = setup();
    const r = await post(t, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(r.json.error).toBeUndefined();
    expect(r.json.result).toEqual({});
  });

  it("BUG: notifications other than `initialized` get a response (must not)", async () => {
    const t = setup();
    const r = await post(t, {
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: { requestId: 1 },
    });
    expect(r.status).toBe(202);
    expect(r.text).toBe("");
  });

  it("BUG: a tools/call without an id (a notification) still runs the mutation and answers", async () => {
    const t = setup();
    const before = (await call(t, "ledger.count", {})).result.structuredContent.result;
    const r = await post(t, {
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "ledger.open", arguments: { owner: "ghost", cents: 1 } },
    });
    const after = (await call(t, "ledger.count", {})).result.structuredContent.result;
    expect({ status: r.status, created: after - before }).toEqual({ status: 202, created: 0 });
  });

  it("BUG: an empty batch [] returns 202 instead of an Invalid Request error", async () => {
    const t = setup();
    const r = await post(t, []);
    expect(r.status).toBe(400);
    expect(r.json?.error?.code).toBe(-32600);
  });

  it("BUG: non-scalar ids are accepted and echoed back", async () => {
    const t = setup();
    const r = await post(t, { jsonrpc: "2.0", id: { evil: true }, method: "tools/list" });
    expect(r.json.error?.code).toBe(-32600);
  });

  it("BUG: messages with the wrong jsonrpc version are executed", async () => {
    const t = setup();
    const r = await post(t, { jsonrpc: "1.0", id: 1, method: "tools/list" });
    expect(r.json.error?.code).toBe(-32600);
  });

  it("BUG: an unsupported MCP-Protocol-Version header is accepted and echoed back", async () => {
    const t = setup();
    const r = await post(t, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { "mcp-protocol-version": "1999-01-01" });
    expect(r.status).toBe(400);
  });

  it("BUG: JSON-RPC batching is still accepted on 2025-06-18 (removed from the spec)", async () => {
    const t = setup();
    const r = await post(t, [
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    expect(r.status).toBe(400);
  });

  it("BUG: capabilities advertise listChanged even though a stateless server can never notify", async () => {
    const t = setup();
    const r = await post(t, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } },
    });
    expect(r.json.result.capabilities.tools.listChanged).not.toBe(true);
  });
});

describe("HTTP transport", () => {
  it("BUG: GET /mcp is a 404 from the router, not the 405 the transport spec requires", async () => {
    const t = setup();
    const r = await t.fetch("/mcp", { method: "GET" });
    expect(r.status).toBe(405);
  });

  it("BUG: no CORS preflight support -> browser MCP clients cannot connect", async () => {
    const t = setup();
    const r = await t.fetch("/mcp", {
      method: "OPTIONS",
      headers: { origin: "https://inspector.example", "access-control-request-method": "POST" },
    });
    expect(r.status).toBeLessThan(300);
  });

  it("BUG: the `Bearer` auth scheme is matched case-sensitively (RFC 7235 says it isn't)", async () => {
    const t = setup();
    const r = await post(t, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: `bearer ${TOKEN}` });
    expect(r.status).toBe(200);
  });

  it("BUG: a missing auth env var leaks its name to unauthenticated callers", async () => {
    const t = setup();
    delete process.env.MCP_TOKEN;
    const r = await post(t, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: "" });
    expect(r.text).not.toContain("MCP_TOKEN");
  });
});

describe("resource templates", () => {
  it("BUG: percent-encoded template variables are not decoded", async () => {
    const t = setup();
    const r = await post(t, { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "files://my%20notes" } });
    expect(JSON.parse(r.json.result.contents[0].text).path).toBe("my notes");
  });

  it("BUG: the query string is swallowed into the template variable", async () => {
    const t = setup();
    const r = await post(t, { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "files://report?version=2" } });
    expect(JSON.parse(r.json.result.contents[0].text).path).toBe("report");
  });

  it("BUG: an oversized URI throws out of the handler -> raw 500, no JSON-RPC error", async () => {
    const t = setup();
    let status: number;
    let json: any;
    try {
      const r = await post(t, {
        jsonrpc: "2.0",
        id: 1,
        method: "resources/read",
        params: { uri: "files://" + "a".repeat(1_000_001) },
      });
      status = r.status;
      json = r.json;
    } catch {
      status = 500; // convex-test rethrows uncaught http action errors
    }
    expect(status).toBe(200);
    expect(json?.error?.code).toBe(-32602);
  });

  it("BUG: one poisoned message in a batch discards the responses of mutations that already committed", async () => {
    const t = setup();
    let got: any;
    try {
      got = (
        await post(t, [
          { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ledger.open", arguments: { owner: "z", cents: 5 } } },
          { jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri: "files://" + "a".repeat(1_000_001) } },
        ])
      ).json;
    } catch {
      got = undefined;
    }
    const committed = (await call(t, "ledger.count", {})).result.structuredContent.result;
    expect(committed).toBe(1);
    expect(Array.isArray(got) && got.some((m: any) => m.id === 1)).toBe(true);
  });
});

describe("definition-time footguns", () => {
  it("BUG: colliding tool names are silently overwritten", () => {
    const make = () =>
      defineMcpServer({
        name: "x",
        version: "1",
        tools: {
          "users.delete": tool(anyApi.users.softDelete, { kind: "mutation", args: {} }),
          users: { delete: tool(anyApi.users.hardDelete, { kind: "mutation", args: {} }) },
        },
      });
    expect(make).toThrow();
  });

  it("BUG: a namespace that contains a tool called `ref` is mistaken for a tool definition", () => {
    expect(() =>
      defineMcpServer({
        name: "x",
        version: "1",
        tools: {
          git: { ref: tool(anyApi.git.ref, { kind: "query", args: {} }) } as any,
        },
      }),
    ).not.toThrow();
  });

  it("BUG: a prompt namespace containing a prompt called `handler` collapses into one bogus prompt", () => {
    const server = defineMcpServer({
      name: "x",
      version: "1",
      prompts: {
        errors: { handler: prompt({}, () => [userText("hi")]) } as any,
      },
    });
    expect([...server.prompts.keys()]).toEqual(["errors.handler"]);
  });
});

describe("load", () => {
  it("BUG: unbounded batches -> one HTTP request fans out into 2,000 serial mutations", async () => {
    const t = setup();
    const batch = Array.from({ length: 2000 }, (_, i) => ({
      jsonrpc: "2.0",
      id: i,
      method: "tools/call",
      params: { name: "ledger.open", arguments: { owner: `bot${i}`, cents: 1 } },
    }));
    const r = await post(t, batch);
    const created = (await call(t, "ledger.count", {})).result.structuredContent.result;
    // A server should cap batch size; this one happily executes every call.
    expect({ status: r.status, created }).toEqual({ status: 400, created: 0 });
  }, 120_000);
});
