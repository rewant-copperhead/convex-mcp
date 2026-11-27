import { v } from "convex/values";
import { action, mutation, query } from "./_generated/server";

export const open = mutation({
  args: { owner: v.string(), cents: v.int64() },
  handler: async (ctx, args) => await ctx.db.insert("accounts", args),
});

export const openFromNumber = mutation({
  args: { owner: v.string(), cents: v.number() },
  handler: async (ctx, { owner, cents }) =>
    await ctx.db.insert("accounts", { owner, cents: BigInt(cents) }),
});

// Returns the new balance as int64 -- the natural Convex type for money.
export const deposit = mutation({
  args: { id: v.id("accounts"), cents: v.number() },
  handler: async (ctx, { id, cents }) => {
    const acct = (await ctx.db.get(id))!;
    const next = acct.cents + BigInt(cents);
    await ctx.db.patch(id, { cents: next });
    return { id, balance: next };
  },
});

export const balance = query({
  args: { id: v.id("accounts") },
  handler: async (ctx, { id }) => {
    const acct = (await ctx.db.get(id))!;
    return { owner: acct.owner, cents: Number(acct.cents) };
  },
});

export const transfer = mutation({
  args: { from: v.id("accounts"), to: v.id("accounts"), cents: v.number(), memo: v.optional(v.string()) },
  handler: async (ctx, { from, to, cents, memo }) => {
    const a = (await ctx.db.get(from))!;
    const b = (await ctx.db.get(to))!;
    await ctx.db.patch(from, { cents: a.cents - BigInt(cents) });
    await ctx.db.patch(to, { cents: b.cents + BigInt(cents) });
    await ctx.db.insert("transfers", { from, to, cents: BigInt(cents), memo });
    return null;
  },
});

export const lastTransfer = query({
  args: {},
  handler: async (ctx) => {
    const t = await ctx.db.query("transfers").order("desc").first();
    return t ? { memo: t.memo ?? null, cents: Number(t.cents) } : null;
  },
});

export const setAvatar = mutation({
  args: { id: v.id("accounts"), avatar: v.bytes() },
  handler: async (ctx, { id, avatar }) => { await ctx.db.patch(id, { avatar }); },
});

export const avatar = query({
  args: { id: v.id("accounts") },
  handler: async (ctx, { id }) => ({ avatar: (await ctx.db.get(id))!.avatar ?? null }),
});

export const ratio = query({
  args: { a: v.number(), b: v.number() },
  handler: async (_ctx, { a, b }) => ({ ratio: a / b }),
});

export const ping = query({ args: {}, handler: async () => "pong" });

export const countAccounts = query({
  args: {},
  handler: async (ctx) => (await ctx.db.query("accounts").collect()).length,
});

export const echo = action({
  args: { value: v.any() },
  handler: async (_ctx, { value }) => value,
});
