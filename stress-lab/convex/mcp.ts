import { z } from "zod";
import {
  convexValidatorToZod,
  defineMcpServer,
  prompt,
  promptResult,
  resource,
  resourceTemplate,
  tool,
  userText,
} from "../../src/index.js";
import { api } from "./_generated/api";

export const mcp = defineMcpServer({
  name: "ledger",
  version: "1.0.0",
  tools: {
    ledger: {
      open: tool(api.ledger.openFromNumber, {
        kind: "mutation",
        args: { owner: z.string(), cents: z.number().int() },
      }),
      // Derived from the Convex validator with the library's own helper.
      openInt64: tool(api.ledger.open, {
        kind: "mutation",
        args: (z) => ({
          owner: z.string(),
          cents: convexValidatorToZod({ type: "int64" }),
        }),
      }),
      deposit: tool(api.ledger.deposit, {
        kind: "mutation",
        args: { id: z.string(), cents: z.number().int().positive() },
      }),
      balance: tool(api.ledger.balance, { kind: "query", args: { id: z.string() } }),
      transfer: tool(api.ledger.transfer, {
        kind: "mutation",
        description: "Move money between two different accounts",
        args: z
          .object({
            from: z.string(),
            to: z.string(),
            cents: z.number().int().positive(),
            memo: z.string().optional(),
          })
          .strict()
          .refine((t) => t.from !== t.to, "from and to must differ"),
      }),
      setAvatar: tool(api.ledger.setAvatar, {
        kind: "mutation",
        args: (z) => ({ id: z.string(), avatar: convexValidatorToZod({ type: "bytes" }) }),
      }),
      avatar: tool(api.ledger.avatar, { kind: "query", args: { id: z.string() } }),
      ratio: tool(api.ledger.ratio, {
        kind: "query",
        args: { a: z.number(), b: z.number().default(1) },
      }),
      count: tool(api.ledger.countAccounts, { kind: "query", args: {} }),
      echo: tool(api.ledger.echo, { kind: "action", args: { value: z.any() } }),
    },
    messages: {
      post: tool(api.messages.post, {
        kind: "mutation",
        args: { type: z.string(), body: z.string() },
      }),
    },
  },
  prompts: {
    summarize: prompt(
      { args: (z) => ({ days: z.number().int().min(1) }) },
      ({ days }) => promptResult([userText(`Summarize the last ${days} days of transfers.`)]),
    ),
  },
  resources: {
    latestMessage: resource(api.messages.latest, {
      kind: "query",
      uri: "chat://latest",
      mimeType: "application/json",
    }),
  },
  resourceTemplates: {
    account: resourceTemplate(api.ledger.balance, {
      kind: "query",
      uriTemplate: "ledger://accounts/{id}",
      mimeType: "application/json",
    }),
    files: resourceTemplate(api.messages.byPath, {
      kind: "query",
      uriTemplate: "files://{path}",
    }),
  },
});
