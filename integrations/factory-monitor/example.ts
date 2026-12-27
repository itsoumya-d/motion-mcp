import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildFactoryMonitorOverlay,
  fetchFactoryMonitorSnapshot,
  runFactoryMonitorOverlayEval,
} from "./src/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(path.join(HERE, "fixtures", "telemetry-snapshot.json"), "utf8"));

const server = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/healthz") return res.end(JSON.stringify(fixture.healthy.health));
  if (req.url === "/api/v1/lifecycle") return res.end(JSON.stringify(fixture.healthy.lifecycle));
  if (req.url === "/api/v1/zones/line-1/counts") return res.end(JSON.stringify(fixture.healthy.counts));
  res.statusCode = 404;
  res.end(JSON.stringify({ error: "not found" }));
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const snap = await fetchFactoryMonitorSnapshot(`http://127.0.0.1:${port}`, "line-1");
  const overlay = buildFactoryMonitorOverlay(snap);
  const evalRes = runFactoryMonitorOverlayEval();
  console.log(`overlay=${overlay.zoneId} mode=${overlay.animationMode} count=${overlay.totalCount}`);
  console.log(`eval=${evalRes.naivePassed}/${evalRes.total} -> ${evalRes.gatedPassed}/${evalRes.total}`);
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
