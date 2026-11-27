import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

export const post = mutation({
  args: { type: v.string(), body: v.string() },
  handler: async (ctx, args) => { await ctx.db.insert("messages", args); },
});

// A chat feed: each row has a `type` discriminator, like many real apps.
export const latest = query({
  args: {},
  handler: async (ctx) => {
    const m = await ctx.db.query("messages").order("desc").first();
    return m ? { type: m.type, body: m.body } : null;
  },
});

export const byPath = query({
  args: { path: v.string() },
  handler: async (_ctx, { path }) => ({ path }),
});
