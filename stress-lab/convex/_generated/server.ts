// Minimal stand-in for `npx convex codegen` output so convex-test can load the app.
export {
  queryGeneric as query,
  mutationGeneric as mutation,
  actionGeneric as action,
  httpActionGeneric as httpAction,
} from "convex/server";
