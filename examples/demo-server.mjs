// A realistic MCP server with the mistakes mcp-gauntlet exists to catch.
// Try it:  npx mcp-gauntlet --name acme-tracker -- node examples/demo-server.mjs
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const tools = [
  {
    name: "issues.search",
    description: "Search issues by text, label and priority. Returns id, title and state for up to 50 issues.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Full-text query" },
        labels: { type: "array", description: "Only issues with all of these labels" },
        priority: { type: "integer", enum: [1, 2, 3], description: "1 = urgent" },
      },
      required: ["query"],
    },
  },
  {
    name: "create_issue_with_labels_and_assignees_in_project",
    description: "Create an issue, optionally with labels and assignees. Returns the new issue's id and URL.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Issue title" },
        body: { type: "string", description: "Markdown body" },
        metadata: { type: "object", description: "Arbitrary key/value pairs" },
      },
      required: ["title", "project"],
    },
  },
  {
    name: "close_issue",
    description: "Close",
    annotations: { destructiveHint: true },
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Issue id" } }, required: ["id"] },
  },
];

const server = new Server({ name: "acme-tracker", version: "2.3.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (req) => ({ content: [{ type: "text", text: `called ${req.params.name}` }] }));
await server.connect(new StdioServerTransport());
