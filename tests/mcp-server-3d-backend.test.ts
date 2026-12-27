import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

// When KIMODO_MODEL_PATH is set and the kimodo binary answers --version, the
// server must pick kimodo.cpp by default instead of the always-available mock.
// The "binary" here is a tiny local stub script, not the real kimodo.cpp.

const ROOT = path.resolve(import.meta.dirname ?? ".", "..");

test("generate_3d_motion prefers a configured, available kimodo backend over the mock", async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "motion-mcp-kimodo-"));
  const stub = path.join(tmp, "kimodo-stub.mjs");
  writeFileSync(
    stub,
    `#!${process.execPath}\nif (process.argv.includes("--version")) { console.log("stub 0.0.0"); process.exit(0); }\nconsole.log(JSON.stringify({ frames: [], metadata: { stub: true } }));\n`
  );
  chmodSync(stub, 0o755);

  const child = spawn("node", ["--import", "tsx", "packages/mcp-server/src/index.ts"], {
    cwd: ROOT,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, KIMODO_BIN_PATH: stub, KIMODO_MODEL_PATH: path.join(tmp, "model.gguf") }
  });
  const stderr: string[] = [];
  child.stderr!.setEncoding("utf8");
  child.stderr!.on("data", (chunk) => stderr.push(chunk));

  const pending = new Map<number, (msg: any) => void>();
  let buffer = "";
  child.stdout!.setEncoding("utf8");
  child.stdout!.on("data", (chunk) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (typeof msg.id === "number" && pending.has(msg.id)) {
          pending.get(msg.id)!(msg);
          pending.delete(msg.id);
        }
      } catch {
        // non-JSON log line
      }
    }
  });

  const request = (id: number, method: string, params?: unknown): Promise<any> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout on ${method}; stderr=${stderr.join("")}`)), 30000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(`rpc error for ${method}: ${JSON.stringify(msg.error)}`));
        else resolve(msg);
      });
      child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

  try {
    await request(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-kimodo-priority", version: "0.1.0" }
    });
    child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

    const res = await request(2, "tools/call", {
      name: "generate_3d_motion",
      arguments: { rootPath: tmp, prompt: "wave", durationMs: 1000, fps: 30 }
    });
    const data = JSON.parse(res.result?.content?.[0]?.text ?? "{}");
    assert.equal(data.ok, true);
    assert.equal(data.backendUsed, "kimodo.cpp");
  } finally {
    child.kill();
  }
});
