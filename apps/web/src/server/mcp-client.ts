import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { loadWebEnvironment } from "./env";
import { createTimedFetch } from "./step-timeouts.js";

loadWebEnvironment();

export function createAuthenticatedMcpClient(
  token: string,
  options: { requestId?: string; turnDeadline?: number } = {},
) {
  const client = new Client(
    { name: "twiggy-genie-web", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(process.env.TWIGGY_MCP_URL ?? "http://127.0.0.1:3000/mcp"),
    {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: createTimedFetch({
        stepName: "mcp transport",
        timeoutMs: 20_000,
        requestId: options.requestId ?? "mcp-client",
        turnDeadline: options.turnDeadline,
        redactionSecrets: [token],
      }),
    },
  );
  return { client, transport };
}
