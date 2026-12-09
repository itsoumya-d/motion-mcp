export type ServiceLayer = "frontend" | "backend" | "ai_agent" | "mcp_tool";
export type ServiceHealthStatus = "HEALTHY" | "DEGRADED" | "INCIDENT";

const VALID_LAYERS = new Set<ServiceLayer>(["frontend", "backend", "ai_agent", "mcp_tool"]);

export class ServiceSloValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServiceSloValidationError";
  }
}

export class ServiceTelemetryDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServiceTelemetryDependencyError";
  }
}

export interface ServiceSpanSample {
  spanId: string;
  layer: ServiceLayer;
  operation: string;
  latencyMs: number;
  statusCode: number;
  authVerified: boolean;
  costUsd: number;
  fallbackUsed?: boolean;
}

export interface ServiceSloPolicy {
  maxP95LatencyMs: number;
  maxErrorRate: number;
  maxCostPerRequestUsd: number;
  requireAuthVerification: boolean;
}

export interface ServiceSloReport {
  ok: boolean;
  status: ServiceHealthStatus;
  totalSpans: number;
  passedSpans: number;
  failedSpans: number;
  errorRate: number;
  p95LatencyMs: number;
  meanCostUsd: number;
  unauthenticatedCount: number;
  fallbackCount: number;
  remediations: string[];
}

export interface ServiceSloBenchmarkSummary {
  totalCases: number;
  baselinePassed: number;
  monitorPassed: number;
  baselineAccuracy: number;
  monitorAccuracy: number;
}

function validatePolicy(policy: ServiceSloPolicy): void {
  if (!Number.isFinite(policy.maxP95LatencyMs) || policy.maxP95LatencyMs <= 0) {
    throw new ServiceSloValidationError("maxP95LatencyMs must be positive");
  }
  if (!Number.isFinite(policy.maxErrorRate) || policy.maxErrorRate < 0 || policy.maxErrorRate > 1) {
    throw new ServiceSloValidationError("maxErrorRate must lie within [0, 1]");
  }
  if (!Number.isFinite(policy.maxCostPerRequestUsd) || policy.maxCostPerRequestUsd < 0) {
    throw new ServiceSloValidationError("maxCostPerRequestUsd must be non-negative");
  }
}

function validateSpan(span: ServiceSpanSample): void {
  if (!span.spanId || !span.spanId.trim() || !span.operation || !span.operation.trim()) {
    throw new ServiceSloValidationError("Each span requires non-empty spanId and operation");
  }
  if (!VALID_LAYERS.has(span.layer)) {
    throw new ServiceSloValidationError(`Unsupported service layer: ${String(span.layer)}`);
  }
  if (!Number.isFinite(span.latencyMs) || span.latencyMs < 0) {
    throw new ServiceSloValidationError(`Invalid latencyMs on span ${span.spanId}`);
  }
  if (!Number.isFinite(span.costUsd) || span.costUsd < 0) {
    throw new ServiceSloValidationError(`Invalid costUsd on span ${span.spanId}`);
  }
  if (!Number.isInteger(span.statusCode) || span.statusCode < 100 || span.statusCode > 599) {
    throw new ServiceSloValidationError(`Invalid HTTP statusCode on span ${span.spanId}`);
  }
}

export function evaluateServiceSlo(
  spans: ServiceSpanSample[],
  policy: ServiceSloPolicy,
  exporterProbe?: (spanCount: number) => boolean
): ServiceSloReport {
  validatePolicy(policy);
  if (!Array.isArray(spans) || spans.length === 0) {
    throw new ServiceSloValidationError("spans must be a non-empty array");
  }

  let passedSpans = 0;
  let failedSpans = 0;
  let errorCount = 0;
  let unauthenticatedCount = 0;
  let fallbackCount = 0;
  let costSum = 0;
  const latencies: number[] = [];

  for (const span of spans) {
    validateSpan(span);
    latencies.push(span.latencyMs);
    costSum += span.costUsd;

    const isError = span.statusCode >= 500 || span.statusCode === 429;
    if (isError) errorCount += 1;
    if (!span.authVerified) unauthenticatedCount += 1;
    if (span.fallbackUsed) fallbackCount += 1;

    const spanBad =
      isError ||
      (policy.requireAuthVerification && !span.authVerified) ||
      span.latencyMs > policy.maxP95LatencyMs ||
      span.costUsd > policy.maxCostPerRequestUsd;

    if (spanBad) failedSpans += 1;
    else passedSpans += 1;
  }

  if (exporterProbe) {
    let ok = false;
    try {
      ok = exporterProbe(spans.length);
    } catch (err) {
      throw new ServiceTelemetryDependencyError(
        `Telemetry exporter probe failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (!ok) {
      throw new ServiceTelemetryDependencyError("Telemetry exporter probe returned false");
    }
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const p95Idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
  const p95LatencyMs = Number(sorted[p95Idx].toFixed(2));
  const errorRate = Number((errorCount / spans.length).toFixed(4));
  const meanCostUsd = Number((costSum / spans.length).toFixed(4));

  const remediations: string[] = [];
  if (policy.requireAuthVerification && unauthenticatedCount > 0) {
    remediations.push("auth_verification_failure");
  }
  if (errorRate > policy.maxErrorRate) {
    remediations.push("error_rate_slo_breach");
  }
  if (p95LatencyMs > policy.maxP95LatencyMs) {
    remediations.push("p95_latency_slo_breach");
  }
  if (meanCostUsd > policy.maxCostPerRequestUsd || spans.some((s) => s.costUsd > policy.maxCostPerRequestUsd)) {
    remediations.push("cost_ceiling_exceeded");
  }
  if (fallbackCount > 0) {
    remediations.push("fallback_degradation_active");
  }

  let status: ServiceHealthStatus = "HEALTHY";
  if (errorRate > policy.maxErrorRate || (policy.requireAuthVerification && unauthenticatedCount > 0)) {
    status = "INCIDENT";
  } else if (remediations.length > 0) {
    status = "DEGRADED";
  }

  return {
    ok: status === "HEALTHY",
    status,
    totalSpans: spans.length,
    passedSpans,
    failedSpans,
    errorRate,
    p95LatencyMs,
    meanCostUsd,
    unauthenticatedCount,
    fallbackCount,
    remediations,
  };
}

function naiveStatusOnlyBaseline(span: ServiceSpanSample): ServiceHealthStatus {
  return span.statusCode >= 500 ? "INCIDENT" : "HEALTHY";
}

export function benchmarkServiceSloMonitor(): ServiceSloBenchmarkSummary {
  const policy: ServiceSloPolicy = {
    maxP95LatencyMs: 250,
    maxErrorRate: 0.05,
    maxCostPerRequestUsd: 0.04,
    requireAuthVerification: true,
  };
  const cases: Array<[ServiceSpanSample, ServiceHealthStatus]> = [
    [{ spanId: "c1", layer: "frontend", operation: "ui-stream", latencyMs: 45, statusCode: 200, authVerified: true, costUsd: 0 }, "HEALTHY"],
    [{ spanId: "c2", layer: "backend", operation: "auth-mw", latencyMs: 30, statusCode: 200, authVerified: false, costUsd: 0 }, "INCIDENT"],
    [{ spanId: "c3", layer: "ai_agent", operation: "planner", latencyMs: 390, statusCode: 200, authVerified: true, costUsd: 0.02 }, "DEGRADED"],
    [{ spanId: "c4", layer: "mcp_tool", operation: "crm-lookup", latencyMs: 65, statusCode: 429, authVerified: true, costUsd: 0.01 }, "INCIDENT"],
    [{ spanId: "c5", layer: "ai_agent", operation: "rag-synth", latencyMs: 120, statusCode: 200, authVerified: true, costUsd: 0.09 }, "DEGRADED"],
    [{ spanId: "c6", layer: "ai_agent", operation: "voice-turn", latencyMs: 140, statusCode: 200, authVerified: true, costUsd: 0.02, fallbackUsed: true }, "DEGRADED"],
    [{ spanId: "c7", layer: "backend", operation: "recommender", latencyMs: 95, statusCode: 503, authVerified: true, costUsd: 0 }, "INCIDENT"],
    [{ spanId: "c8", layer: "mcp_tool", operation: "schema-check", latencyMs: 25, statusCode: 200, authVerified: true, costUsd: 0.001 }, "HEALTHY"],
    [{ spanId: "c9", layer: "frontend", operation: "mobile-bridge", latencyMs: 250, statusCode: 200, authVerified: true, costUsd: 0.01 }, "HEALTHY"],
    [{ spanId: "c10", layer: "ai_agent", operation: "tool-router", latencyMs: 260, statusCode: 200, authVerified: true, costUsd: 0.04 }, "DEGRADED"],
    [{ spanId: "c11", layer: "mcp_tool", operation: "billing-rpc", latencyMs: 80, statusCode: 200, authVerified: false, costUsd: 0.01 }, "INCIDENT"],
    [{ spanId: "c12", layer: "backend", operation: "cache-hit", latencyMs: 18, statusCode: 200, authVerified: true, costUsd: 0.001 }, "HEALTHY"],
  ];
  const baselinePassed = cases.filter(([s, expected]) => naiveStatusOnlyBaseline(s) === expected).length;
  const monitorPassed = cases.filter(([s, expected]) => evaluateServiceSlo([s], policy).status === expected).length;
  const totalCases = cases.length;
  return {
    totalCases,
    baselinePassed,
    monitorPassed,
    baselineAccuracy: Number((baselinePassed / totalCases).toFixed(4)),
    monitorAccuracy: Number((monitorPassed / totalCases).toFixed(4)),
  };
}
