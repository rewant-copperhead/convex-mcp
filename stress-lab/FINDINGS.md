# convex-mcp stress lab: findings

A small ledger app (`stress-lab/convex/`) exposes accounts, transfers, chat messages and
resource templates through `defineMcpServer` and `mcp.addHttpRoutes` with bearer auth. The
suite drives it end to end over HTTP with `convex-test`.

```bash
npx vitest run stress-lab
```

Result against `@vibeflowai/convex-mcp@0.1.3` (commit 24b2431): **34 bugs reproduced, 2 sanity tests pass.**
Each test asserts the correct behavior, so a failing test is a bug.

## Critical: data integrity

| # | Bug | Where |
|---|-----|-------|
| 1 | A mutation that returns `v.int64()` (bigint) **commits**, but `JSON.stringify` throws inside the `try` block, so the client receives `isError: true` ("Do not know how to serialize a BigInt"). | `protocol.ts` tools/call, `result.ts` |
| 2 | Because of #1, an agent that retries on error **applies the deposit 3 times** (expected 10, got 30). | same |
| 3 | Object-level `.refine()` / `.superRefine()` is silently dropped: the server rebuilds the schema with `z.object(tool.inputShape)`. A self-transfer (`from === to`) that the schema forbids reaches the database. | `protocol.ts` (`z.object(shape)`) |
| 4 | `.strict()` is dropped too: a typo (`meno` instead of `memo`) is silently discarded instead of rejected, even though `tools/list` advertises `additionalProperties: false`. | same |
| 5 | In a batch, one oversized URI throws out of the handler and the whole request fails with a 500. Mutations earlier in the batch have already committed, but their responses are lost. | `server.ts` batch loop, `resources.ts` |

## High: wrong data / crashes

| # | Bug |
|---|-----|
| 6 | `v.bytes()` results serialize as `{}`. The data is silently lost. |
| 7 | `Infinity` / `NaN` results silently become `null`. |
| 8 | Query results with a `type: "text" \| "json" \| "blob"` field (for example a chat message) are treated as MCP resource content, so `contents[0].text` is missing. |
| 9 | `convexValidatorToZod({type:"int64"})` passes a string; Convex rejects it ("Expected `bigint`"). |
| 10 | `convexValidatorToZod({type:"bytes"})` passes base64; Convex rejects it ("Expected `ArrayBuffer`"). |
| 11 | `z.bigint()` args crash `defineMcpServer` ("BigInt cannot be represented in JSON Schema"), which takes down the whole HTTP router at deploy time. |
| 12 | A `.transform()`ed args schema crashes with an opaque `TypeError: Cannot read properties of undefined (reading 'def')`. |
| 13 | A URI longer than 1 MB makes the SDK's `UriTemplate.match` throw. The error isn't caught, so the response is a raw 500 instead of a JSON-RPC error. |

## Protocol conformance (MCP 2025-06-18 / JSON-RPC 2.0)

| # | Bug |
|---|-----|
| 14 | `ping` returns -32601 Method not found. MCP requires servers to support it. |
| 15 | Notifications other than `notifications/initialized` (for example `notifications/cancelled`) get an error response. Notifications must never get one. |
| 16 | A `tools/call` with no `id` (a notification) still runs the mutation and returns a response. |
| 17 | An empty batch `[]` returns 202. JSON-RPC requires a single Invalid Request error. |
| 18 | Non-scalar ids (`{"evil": true}`) are accepted and echoed back. |
| 19 | `jsonrpc: "1.0"` messages are executed. The version is never checked. |
| 20 | An unsupported `MCP-Protocol-Version` header is accepted and echoed back. The spec requires a 400. |
| 21 | Batching is still accepted on protocol 2025-06-18, which removed it. |
| 22 | The server advertises `listChanged: true`, but a stateless HTTP server can never send that notification. |
| 23 | Prompt arguments arrive as strings on the wire, but `z.number()` prompt args reject `"7"`, so the prompt can't be used from real clients. |
| 24 | A field with `.default()` is listed as `required` in `tools/list`, because `z.toJSONSchema` runs in output mode instead of `io: "input"`. |

## HTTP / auth

| # | Bug |
|---|-----|
| 25 | `addHttpRoutes` only registers POST, so `GET /mcp` returns the router's 404 rather than the 405 the transport spec requires. |
| 26 | There is no OPTIONS/CORS support, so browser-based MCP clients can't connect. |
| 27 | The `bearer` scheme is matched case-sensitively. RFC 7235 says schemes are case-insensitive. |
| 28 | If the auth env var is missing, unauthenticated callers get a 500 that names it (`Missing required auth env "MCP_TOKEN"`). |
| 29 | Resource template variables aren't percent-decoded (`my%20notes` stays as is). |
| 30 | The query string is captured into the template variable (`files://report?version=2` gives `path = "report?version=2"`). |

## Definition-time traps

| # | Bug |
|---|-----|
| 31 | Colliding tool names (`"users.delete"` and `users: { delete }`) silently overwrite each other, so a soft delete can become a hard delete. |
| 32 | A namespace containing a tool called `ref` is mistaken for a tool definition and throws a misleading "must provide kind" error. |
| 33 | A prompt namespace containing a prompt called `handler` collapses into one bogus prompt. |
| 34 | Batch size is unbounded: one HTTP request runs 2,000 serial mutations (amplification / timeout risk). |

## Suggested fixes (most impactful first)

1. Keep the user's full `ZodObject` in the normalized definition and parse with it, instead of rebuilding it with `z.object(shape)`. This fixes #3 and #4.
2. Serialize results with a Convex-aware encoder (`convexToJson`) outside the `try` that decides `isError`. This fixes #1, #2, #6 and #7.
3. Only treat results as resource content when they were built by the `textResource` / `jsonResource` / `blobResource` helpers (a brand symbol), not by duck typing. This fixes #8.
4. Wrap every message in the batch loop in try/catch, cap batch size, and reject batches on 2025-06-18. This fixes #5, #13, #21 and #34.
5. Add `ping`, ignore all `notifications/*`, and validate `jsonrpc`, `id` and the protocol-version header. This fixes #14 to #20.
