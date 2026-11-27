import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  accounts: defineTable({ owner: v.string(), cents: v.int64(), avatar: v.optional(v.bytes()) }),
  transfers: defineTable({ from: v.id("accounts"), to: v.id("accounts"), cents: v.int64(), memo: v.optional(v.string()) }),
  messages: defineTable({ type: v.string(), body: v.string() }),
});
