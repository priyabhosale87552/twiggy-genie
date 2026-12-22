import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { loadWebEnvironment } from "./env";

loadWebEnvironment();

export function createAuthenticatedMcpClient(token: string) {
  const client = new Client(
    { name: "twiggy-genie-web", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(process.env.TWIGGY_MCP_URL ?? "http://127.0.0.1:3000/mcp"),
    { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
  );
  return { client, transport };
}
