// A tiny configurable MCP server for tests. Usage: node server.mjs <good|bad|v2>
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const variant = process.argv[2] ?? "good";

const searchV1 = {
  name: "search_issues",
  description: "Search issues in the tracker by text and state. Returns up to 20 matches with id, title and state.",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Free-text query" },
      state: { type: "string", enum: ["open", "closed", "all"], description: "Issue state filter" },
    },
    required: ["query"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: { count: { type: "integer" } },
    required: ["count"],
  },
};

const echo = {
  name: "echo",
  description: "Echo the given text back unchanged. Useful for checking connectivity.",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object", properties: { text: { type: "string", description: "Text to echo" } }, required: ["text"], additionalProperties: false },
};

const tools = {
  good: [searchV1, echo],
  v2: [
    {
      ...searchV1,
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Free-text query" },
          state: { type: "string", enum: ["open", "all"], description: "Issue state filter" },
          repo: { type: "string", description: "owner/name" },
        },
        required: ["query", "repo"],
        additionalProperties: false,
      },
    },
  ],
  bad: [
    {
      name: "files.read",
      description: "Read",
      inputSchema: {
        type: "object",
        properties: {
          paths: { type: "array" },
          mode: { enum: [1, 2] },
          options: { type: "object" },
          maybe: { type: ["string", "null"] },
        },
        required: ["paths", "ghost"],
      },
    },
    {
      name: `a_really_long_tool_name_that_keeps_going_and_going_forever_${"and_on".repeat(10)}`, // 119 chars: valid MCP, too long for Claude Code
      description: "Does many things for many people in many situations.",
      inputSchema: { anyOf: [{ type: "object" }, { type: "string" }] },
    },
    { name: "Echo", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
    { name: "echo", description: "Echo text back to the caller unchanged.", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
  ],
};

const server = new Server({ name: `fixture-${variant}`, version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools[variant] }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  if (name === "echo") return { content: [{ type: "text", text: String(args.text ?? "") }] };
  if (name === "search_issues") {
    if (args.query === "boom") return { content: [{ type: "text", text: "backend unavailable" }], isError: true };
    if (args.query === "wrongshape") return { content: [{ type: "text", text: "0" }], structuredContent: { count: "zero" } };
    return { content: [{ type: "text", text: "1 match" }], structuredContent: { count: 1 } };
  }
  throw new Error(`unknown tool ${name}`);
});
await server.connect(new StdioServerTransport());
