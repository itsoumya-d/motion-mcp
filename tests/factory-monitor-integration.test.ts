import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  FactoryMonitorError,
  buildFactoryMonitorOverlay,
  fetchFactoryMonitorSnapshot,
  runFactoryMonitorOverlayEval,
} from "../integrations/factory-monitor/src/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = JSON.parse(
  readFileSync(path.join(ROOT, "integrations", "factory-monitor", "fixtures", "telemetry-snapshot.json"), "utf8"),
);

async function withStubServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("normal case: fetches factory-monitor endpoints and builds SceneOverlaySpec + runs example", async () => {
  await withStubServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/healthz") return res.end(JSON.stringify(FIXTURES.healthy.health));
    if (req.url === "/api/v1/lifecycle") return res.end(JSON.stringify(FIXTURES.healthy.lifecycle));
    if (req.url === "/api/v1/zones/line-1/counts") return res.end(JSON.stringify(FIXTURES.healthy.counts));
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  }, async (baseUrl) => {
    const snap = await fetchFactoryMonitorSnapshot(baseUrl, "line-1");
    const overlay = buildFactoryMonitorOverlay(snap);
    assert.equal(overlay.lifecycleState, "Counting");
    assert.equal(overlay.zoneId, "line-1");
    assert.equal(overlay.totalCount, 1485);
    assert.equal(overlay.animationMode, "counter_pulse");
    assert.ok(overlay.durationMs > 0);
  });

  const demo = spawnSync(process.execPath, ["--import", "tsx", "integrations/factory-monitor/example.ts"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(demo.status, 0, demo.stderr);
  assert.match(demo.stdout, /overlay=line-1 mode=counter_pulse/);
});

test("empty input: rejects empty baseUrl, zoneId, or blank zone_id in JSON", async () => {
  await assert.rejects(() => fetchFactoryMonitorSnapshot("   ", "line-1"), FactoryMonitorError);
  await assert.rejects(() => fetchFactoryMonitorSnapshot("http://127.0.0.1:1", ""), FactoryMonitorError);
  await withStubServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/healthz") return res.end(JSON.stringify({ status: "ok" }));
    if (req.url === "/api/v1/lifecycle") return res.end(JSON.stringify({ state: "Standby" }));
    if (req.url === "/api/v1/zones/line-1/counts") {
      return res.end(JSON.stringify({ zone_id: "  ", cumulative: 1, uncertainty_flagged: false, confidence: 0.9 }));
    }
    res.statusCode = 404;
    res.end();
  }, async (baseUrl) => {
    await assert.rejects(() => fetchFactoryMonitorSnapshot(baseUrl, "line-1"), /zone_id/i);
  });
});

test("malformed input: rejects unknown lifecycle state or corrupt JSON body", async () => {
  await withStubServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/healthz") return res.end(JSON.stringify({ status: "ok" }));
    if (req.url === "/api/v1/lifecycle") return res.end(JSON.stringify({ state: "BrokenState" }));
    res.end("{not-json");
  }, async (baseUrl) => {
    await assert.rejects(() => fetchFactoryMonitorSnapshot(baseUrl, "line-1"), FactoryMonitorError);
  });
});

test("boundary values: confidence 0.0 and 1.0 pass while -0.01, 1.01, or cumulative < 0 fail", () => {
  const edgeLow = buildFactoryMonitorOverlay({
    lifecycleState: "Standby",
    zoneId: "line-1",
    cumulative: 0,
    uncertaintyFlagged: false,
    confidence: 0,
  });
  const edgeHigh = buildFactoryMonitorOverlay({
    lifecycleState: "Degraded",
    zoneId: "line-1",
    cumulative: 100,
    uncertaintyFlagged: true,
    confidence: 1,
  });
  assert.equal(edgeLow.confidence, 0);
  assert.equal(edgeHigh.animationMode, "alert_amber");

  assert.throws(
    () => buildFactoryMonitorOverlay({ lifecycleState: "Counting", zoneId: "z", cumulative: 1, uncertaintyFlagged: false, confidence: 1.01 }),
    FactoryMonitorError,
  );
  assert.throws(
    () => buildFactoryMonitorOverlay({ lifecycleState: "Counting", zoneId: "z", cumulative: -1, uncertaintyFlagged: false, confidence: 0.5 }),
    FactoryMonitorError,
  );
});

test("backend failure: HTTP 503 or exceeded timeoutMs raises FactoryMonitorError", async () => {
  await withStubServer((_req, res) => {
    res.statusCode = 503;
    res.end("service unavailable");
  }, async (baseUrl) => {
    await assert.rejects(() => fetchFactoryMonitorSnapshot(baseUrl, "line-1"), /503/);
  });

  await withStubServer((_req, _res) => {
    // intentionally hang without responding
  }, async (baseUrl) => {
    await assert.rejects(() => fetchFactoryMonitorSnapshot(baseUrl, "line-1", { timeoutMs: 80 }), FactoryMonitorError);
  });
});

test("invariants & eval benchmark: reduced motion snaps durationMs=0 and gated passes 12/12", () => {
  const reduced = buildFactoryMonitorOverlay(
    { lifecycleState: "Counting", zoneId: "line-1", cumulative: 55, uncertaintyFlagged: false, confidence: 0.9 },
    { prefersReducedMotion: true },
  );
  assert.equal(reduced.durationMs, 0);
  assert.equal(reduced.reducedMotionFallback, true);

  const evalSummary = runFactoryMonitorOverlayEval();
  assert.equal(evalSummary.total, 12);
  assert.equal(evalSummary.naivePassed, 4);
  assert.equal(evalSummary.gatedPassed, 12);
});
