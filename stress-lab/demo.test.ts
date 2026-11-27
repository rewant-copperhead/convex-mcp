import { convexTest } from "convex-test";
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import schema from "./convex/schema";

const modules = import.meta.glob("./convex/**/*.ts");

// Writes real request/response transcripts used for media/convex-mcp-double-charge.mp4.
// Run: DEMO_OUT=out.json npx vitest run stress-lab/demo.test.ts
it.skipIf(!process.env.DEMO_OUT)("demo", async () => {
  process.env.MCP_TOKEN = "k";
  const t = convexTest(schema, modules);
  const steps: Array<{ label: string; req: unknown; res: unknown }> = [];
  let id = 1;
  const call = async (label: string, name: string, args: Record<string, unknown>) => {
    const req = { jsonrpc: "2.0", id: id++, method: "tools/call", params: { name, arguments: args } };
    const r = await t.fetch("/mcp", { method: "POST", headers: { authorization: "Bearer k" }, body: JSON.stringify(req) });
    const res = await r.json();
    steps.push({ label, req, res });
    return res;
  };
  const acct = (await call("Open Alice's account with $1.00", "ledger.open", { owner: "alice", cents: 100 })).result.content[0].text;
  for (let i = 1; i <= 3; i++) {
    const r = await call(i === 1 ? "Deposit 10¢" : `Agent saw an error, retries (#${i - 1})`, "ledger.deposit", { id: acct, cents: 10 });
    if (!r.result.isError) break;
  }
  await call("Check the balance (one 10¢ deposit was intended)", "ledger.balance", { id: acct });
  await call("Transfer 30¢ from Alice to Alice (schema forbids this)", "ledger.transfer", { from: acct, to: acct, cents: 30 });
  await call("Check the balance again", "ledger.balance", { id: acct });
  writeFileSync(process.env.DEMO_OUT!, JSON.stringify(steps, null, 2));
});
