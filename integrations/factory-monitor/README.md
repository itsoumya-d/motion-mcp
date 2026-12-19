# Factory Monitor Integration

Connects `motion-mcp` to `factory-monitor`'s public HTTP API (`/healthz`, `/api/v1/lifecycle`, `/api/v1/zones/{zone_id}/counts`) and compiles validated live venue state into deterministic SceneDoc motion overlay specs with `prefers-reduced-motion` fallbacks.

```bash
node --import tsx integrations/factory-monitor/example.ts
```

Measured on the 12-case overlay validation suite (`runFactoryMonitorOverlayEval`): naive object presence **4/12 (`0.3333`)** -> `buildFactoryMonitorOverlay` **12/12 (`1.0000`)**.

Limits: Integration tests use an offline `node:http` stub implementing `factory-monitor`'s REST routes rather than a live Rust/TimescaleDB deployment.
