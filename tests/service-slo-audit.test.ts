import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  benchmarkServiceSloMonitor,
  evaluateServiceSlo,
  ServiceSloValidationError,
  ServiceTelemetryDependencyError,
} from "../packages/critic/src/index.ts";

const POLICY = {
  maxP95LatencyMs: 250,
  maxErrorRate: 0.05,
  maxCostPerRequestUsd: 0.04,
  requireAuthVerification: true,
};

describe("AI Agent & Service Pipeline SLO Telemetry Auditor", () => {
  it("normal case: authenticated multi-layer spans within latency and error budgets report HEALTHY", () => {
    const report = evaluateServiceSlo(
      [
        { spanId: "s-1", layer: "frontend", operation: "render-chat", latencyMs: 42, statusCode: 200, authVerified: true, costUsd: 0.0 },
        { spanId: "s-2", layer: "backend", operation: "gateway-auth", latencyMs: 38, statusCode: 200, authVerified: true, costUsd: 0.001 },
        { spanId: "s-3", layer: "ai_agent", operation: "plan-steps", latencyMs: 165, statusCode: 200, authVerified: true, costUsd: 0.018 },
        { spanId: "s-4", layer: "mcp_tool", operation: "query-kpi", latencyMs: 85, statusCode: 200, authVerified: true, costUsd: 0.002 },
      ],
      POLICY
    );
    assert.equal(report.ok, true);
    assert.equal(report.status, "HEALTHY");
    assert.equal(report.failedSpans, 0);
    assert.equal(report.remediations.length, 0);
  });

  it("empty input: rejects empty span batch and blank operation names", () => {
    assert.throws(() => evaluateServiceSlo([], POLICY), ServiceSloValidationError);
    assert.throws(
      () =>
        evaluateServiceSlo(
          [{ spanId: "s-blank", layer: "backend", operation: "   ", latencyMs: 20, statusCode: 200, authVerified: true, costUsd: 0.0 }],
          POLICY
        ),
      ServiceSloValidationError
    );
  });

  it("malformed input: rejects negative latency, NaN cost, and invalid policy thresholds", () => {
    assert.throws(
      () =>
        evaluateServiceSlo(
          [{ spanId: "s-neg", layer: "backend", operation: "api", latencyMs: -1, statusCode: 200, authVerified: true, costUsd: 0.0 }],
          POLICY
        ),
      ServiceSloValidationError
    );
    assert.throws(
      () =>
        evaluateServiceSlo(
          [{ spanId: "s-nan", layer: "ai_agent", operation: "llm", latencyMs: 50, statusCode: 200, authVerified: true, costUsd: Number.NaN }],
          POLICY
        ),
      ServiceSloValidationError
    );
    assert.throws(
      () =>
        evaluateServiceSlo(
          [{ spanId: "s-ok", layer: "backend", operation: "api", latencyMs: 20, statusCode: 200, authVerified: true, costUsd: 0.0 }],
          { ...POLICY, maxP95LatencyMs: 0 }
        ),
      ServiceSloValidationError
    );
  });

  it("boundary value: exact p95 latency ceiling passes while +0.01ms breaches SLO", () => {
    const atLimit = evaluateServiceSlo(
      [{ spanId: "s-lim", layer: "ai_agent", operation: "infer", latencyMs: 250, statusCode: 200, authVerified: true, costUsd: 0.04 }],
      POLICY
    );
    assert.equal(atLimit.ok, true);
    assert.equal(atLimit.status, "HEALTHY");

    const overLimit = evaluateServiceSlo(
      [{ spanId: "s-over", layer: "ai_agent", operation: "infer", latencyMs: 250.01, statusCode: 200, authVerified: true, costUsd: 0.04 }],
      POLICY
    );
    assert.equal(overLimit.ok, false);
    assert.ok(overLimit.remediations.includes("p95_latency_slo_breach"));
  });

  it("dependency failure: failing telemetry exporter probe raises ServiceTelemetryDependencyError", () => {
    const sample = [
      { spanId: "s-1", layer: "backend" as const, operation: "proxy", latencyMs: 40, statusCode: 200, authVerified: true, costUsd: 0.001 },
    ];
    assert.throws(
      () =>
        evaluateServiceSlo(sample, POLICY, () => {
          throw new Error("prometheus sink timeout");
        }),
      ServiceTelemetryDependencyError
    );
    assert.throws(() => evaluateServiceSlo(sample, POLICY, () => false), ServiceTelemetryDependencyError);
  });

  it("invariant property and benchmark: span conservation holds, unauthenticated spans never HEALTHY, eval beats baseline", () => {
    const unauth = evaluateServiceSlo(
      [{ spanId: "s-u", layer: "mcp_tool", operation: "exec", latencyMs: 20, statusCode: 200, authVerified: false, costUsd: 0.0 }],
      POLICY
    );
    assert.notEqual(unauth.status, "HEALTHY");
    assert.equal(unauth.passedSpans + unauth.failedSpans, unauth.totalSpans);

    const bench = benchmarkServiceSloMonitor();
    assert.equal(bench.totalCases, 12);
    assert.equal(bench.monitorPassed, 12);
    assert.ok(bench.monitorAccuracy > bench.baselineAccuracy);
  });
});
