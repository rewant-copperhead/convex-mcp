import { httpRouter } from "convex/server";
import { bearerAuth } from "../../src/index.js";
import { mcp } from "./mcp";

const http = httpRouter();
mcp.addHttpRoutes(http, { auth: bearerAuth({ env: "MCP_TOKEN" }) });
export default http;
