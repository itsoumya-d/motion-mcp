import { spawn } from "node:child_process";
import { REPO_ROOT } from "./emitter-fixtures.ts";

export interface ToolCall {
  isError: boolean;
  /** Parsed JSON receipt, or the error text. */
  data: any;
}

export interface McpClient {
  call(name: string, args?: Record<string, unknown>): Promise<ToolCall>;
  listTools(): Promise<Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>>;
  close(): Promise<void>;
}

/** Talks to the real server over stdio, the way an MCP host does. */
export async function startMcpClient(rootPath: string, env: Record<string, string> = {}): Promise<McpClient> {
  const child = spawn("node", ["--import", "tsx", "packages/mcp-server/src/index.ts"], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"]
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const pending = new Map<number, (message: any) => void>();
  let buffer = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      const message = JSON.parse(line) as { id?: number };
      pending.get(message.id ?? -1)?.(message);
      pending.delete(message.id ?? -1);
    }
  });

  let nextId = 0;
  const send = (payload: object): void => void child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
  const request = (method: string, params: object): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}; stderr=${stderr}`)), 60_000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else resolve(message.result);
      });
      send({ id, method, params });
    });

  await request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "motion-mcp-tests", version: "0.0.1" }
  });
  send({ method: "notifications/initialized" });

  return {
    async call(name, args = {}) {
      const result = await request("tools/call", { name, arguments: { rootPath, ...args } });
      const text = (result.content?.[0]?.text ?? "") as string;
      if (result.isError) return { isError: true, data: text };
      return { isError: false, data: JSON.parse(text) };
    },
    async listTools() {
      return (await request("tools/list", {})).tools;
    },
    async close() {
      child.kill("SIGTERM");
      if (child.exitCode === null) await new Promise((resolve) => child.once("exit", resolve));
    }
  };
}
