export class FlowResilienceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlowResilienceValidationError";
  }
}

export class FlowResilienceDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlowResilienceDependencyError";
  }
}

export type FlowStateKind = "loading" | "empty" | "error" | "offline" | "slow_network";
export type FlowSurface = "checkout" | "discovery" | "onboarding" | "messaging" | "notifications" | "seller_tools";
export type FlowPlatform = "web" | "ios" | "android" | "mobile_web";

export interface FlowStateSpec {
  kind: FlowStateKind;
  hasVisibleUi: boolean;
  hasRecoveryAction: boolean;
  feedbackLatencyMs?: number;
  maxWaitMs?: number;
  message?: string;
}

export interface ProductFlowSpec {
  flowId: string;
  surface: FlowSurface;
  platform: FlowPlatform;
  requestTimeoutMs: number;
  preservesInputOnError: boolean;
  idempotentMutation: boolean;
  states: readonly FlowStateSpec[];
}

export interface FlowResilienceViolation {
  rule: string;
  message: string;
}

export interface FlowResilienceReport {
  ok: boolean;
  flowId: string;
  score: number;
  controlsChecked: number;
  controlsPassed: number;
  violations: FlowResilienceViolation[];
}

export interface FlowResilienceEvalFixture {
  id: string;
  spec: ProductFlowSpec;
  expectedOk: boolean;
}

export interface FlowResilienceEvalSummary {
  total: number;
  passed: number;
  results: Array<{ id: string; ok: boolean; expectedOk: boolean; score: number }>;
}

const VALID_SURFACES = new Set<FlowSurface>(["checkout", "discovery", "onboarding", "messaging", "notifications", "seller_tools"]);
const VALID_PLATFORMS = new Set<FlowPlatform>(["web", "ios", "android", "mobile_web"]);
const REQUIRED_STATES: readonly FlowStateKind[] = ["loading", "empty", "error", "offline", "slow_network"];
const VALID_STATE_KINDS = new Set<FlowStateKind>(REQUIRED_STATES);
const MUTATING_SURFACES = new Set<FlowSurface>(["checkout", "messaging", "seller_tools"]);
const INPUT_SURFACES = new Set<FlowSurface>(["checkout", "messaging", "seller_tools", "onboarding"]);
const LEAKED_TECHNICAL_TOKENS = /(TypeError:|ReferenceError:|ECONNREFUSED|ETIMEDOUT|SQLSTATE|at Object\.)/i;

function validateFlowSpec(spec: ProductFlowSpec): void {
  if (!spec || typeof spec !== "object" || typeof spec.flowId !== "string" || !spec.flowId.trim()) {
    throw new FlowResilienceValidationError("flowId must be a non-empty string");
  }
  if (!VALID_SURFACES.has(spec.surface)) {
    throw new FlowResilienceValidationError(`Unsupported flow surface: ${String(spec.surface)}`);
  }
  if (!VALID_PLATFORMS.has(spec.platform)) {
    throw new FlowResilienceValidationError(`Unsupported flow platform: ${String(spec.platform)}`);
  }
  if (!Number.isFinite(spec.requestTimeoutMs) || spec.requestTimeoutMs <= 0) {
    throw new FlowResilienceValidationError("requestTimeoutMs must be a positive finite number");
  }
  if (!Array.isArray(spec.states) || spec.states.length === 0) {
    throw new FlowResilienceValidationError("states must contain at least one UI state definition");
  }
  for (const s of spec.states) {
    if (!VALID_STATE_KINDS.has(s.kind)) {
      throw new FlowResilienceValidationError(`Unsupported state kind: ${String(s.kind)}`);
    }
    if (s.feedbackLatencyMs !== undefined && (!Number.isFinite(s.feedbackLatencyMs) || s.feedbackLatencyMs < 0)) {
      throw new FlowResilienceValidationError(`feedbackLatencyMs must be >= 0 for state ${s.kind}`);
    }
    if (s.maxWaitMs !== undefined && (!Number.isFinite(s.maxWaitMs) || s.maxWaitMs < 0)) {
      throw new FlowResilienceValidationError(`maxWaitMs must be >= 0 for state ${s.kind}`);
    }
  }
}

/** Audits a live web/mobile user flow against 8 production resilience & recovery controls. */
export function auditProductFlowResilience(
  spec: ProductFlowSpec,
  telemetryProbe?: (flowId: string) => boolean
): FlowResilienceReport {
  validateFlowSpec(spec);

  if (telemetryProbe) {
    let healthy: boolean;
    try {
      healthy = telemetryProbe(spec.flowId);
    } catch (err) {
      throw new FlowResilienceDependencyError(`Telemetry probe failed: ${(err as Error).message}`);
    }
    if (!healthy) {
      throw new FlowResilienceDependencyError(`Telemetry probe reported unhealthy pipeline for ${spec.flowId}`);
    }
  }

  const byKind = new Map<FlowStateKind, FlowStateSpec>();
  for (const state of spec.states) {
    byKind.set(state.kind, state);
  }

  const violations: FlowResilienceViolation[] = [];
  const missingOrHidden = REQUIRED_STATES.filter((kind) => !byKind.get(kind)?.hasVisibleUi);
  if (missingOrHidden.length > 0) {
    violations.push({
      rule: "missing-resilience-states",
      message: `Missing visible UI for resilience state(s): ${missingOrHidden.join(", ")}`
    });
  }

  const needsRecovery: readonly FlowStateKind[] = ["empty", "error", "offline", "slow_network"];
  const lackingRecovery = needsRecovery.filter((kind) => {
    const entry = byKind.get(kind);
    return entry !== undefined && entry.hasVisibleUi && !entry.hasRecoveryAction;
  });
  if (lackingRecovery.length > 0) {
    violations.push({
      rule: "recovery-action-required",
      message: `Interactive recovery action missing in state(s): ${lackingRecovery.join(", ")}`
    });
  }

  const errMsg = byKind.get("error")?.message ?? "";
  if (byKind.has("error") && (!errMsg.trim() || LEAKED_TECHNICAL_TOKENS.test(errMsg))) {
    violations.push({
      rule: "safe-user-error-message",
      message: "Error state must show plain user guidance without raw stack traces or system error codes"
    });
  }

  const slowAck = (["loading", "slow_network"] as const).find((k) => (byKind.get(k)?.feedbackLatencyMs ?? 0) > 200);
  if (slowAck) {
    violations.push({
      rule: "loading-feedback-latency",
      message: `Visual acknowledgement in ${slowAck} exceeds 200ms response threshold`
    });
  }

  const slowMaxWait = byKind.get("slow_network")?.maxWaitMs;
  if (slowMaxWait !== undefined && slowMaxWait > 5000) {
    violations.push({
      rule: "slow-network-wait-cap",
      message: `slow_network maxWaitMs (${slowMaxWait}ms) exceeds 5000ms user-notice cap`
    });
  }

  if (spec.requestTimeoutMs < 500 || spec.requestTimeoutMs > 15000) {
    violations.push({
      rule: "request-timeout-budget",
      message: `requestTimeoutMs (${spec.requestTimeoutMs}ms) outside [500, 15000]`
    });
  }

  if (INPUT_SURFACES.has(spec.surface) && !spec.preservesInputOnError) {
    violations.push({
      rule: "preserve-user-input",
      message: `User input on ${spec.surface} surface must be preserved across errors`
    });
  }

  if (MUTATING_SURFACES.has(spec.surface) && !spec.idempotentMutation) {
    violations.push({
      rule: "idempotent-mutation-safety",
      message: `Mutating ${spec.surface} flow requires idempotent retry keys`
    });
  }

  const controlsChecked = 8;
  const controlsPassed = Math.max(0, controlsChecked - violations.length);
  const score = Math.round((controlsPassed / controlsChecked) * 100);
  return { ok: violations.length === 0, flowId: spec.flowId, score, controlsChecked, controlsPassed, violations };
}

const DEFAULT_STATES: readonly FlowStateSpec[] = [
  { kind: "loading", hasVisibleUi: true, hasRecoveryAction: false, feedbackLatencyMs: 90 },
  { kind: "empty", hasVisibleUi: true, hasRecoveryAction: true, message: "No items here yet." },
  { kind: "error", hasVisibleUi: true, hasRecoveryAction: true, message: "Request timed out. Retry cleanly." },
  { kind: "offline", hasVisibleUi: true, hasRecoveryAction: true, message: "Offline. Queued for sync." },
  { kind: "slow_network", hasVisibleUi: true, hasRecoveryAction: true, feedbackLatencyMs: 110, maxWaitMs: 3500 }
];

function patchState(kind: FlowStateKind, patch: Partial<FlowStateSpec> | null): FlowStateSpec[] {
  if (patch === null) return DEFAULT_STATES.filter((s) => s.kind !== kind);
  return DEFAULT_STATES.map((s) => (s.kind === kind ? { ...s, ...patch } : s));
}

function makeFlowFixture(id: string, expectedOk: boolean, overrides: Partial<ProductFlowSpec> = {}): FlowResilienceEvalFixture {
  return {
    id,
    expectedOk,
    spec: {
      flowId: id,
      surface: "checkout",
      platform: "mobile_web",
      requestTimeoutMs: 8000,
      preservesInputOnError: true,
      idempotentMutation: true,
      states: DEFAULT_STATES,
      ...overrides
    }
  };
}

export const EVAL_FLOW_RESILIENCE_FIXTURES: readonly FlowResilienceEvalFixture[] = [
  makeFlowFixture("case-01-checkout-mobile-web", true),
  makeFlowFixture("case-02-discovery-ios-read", true, { surface: "discovery", platform: "ios", idempotentMutation: false, preservesInputOnError: false }),
  makeFlowFixture("case-03-messaging-android-sync", true, { surface: "messaging", platform: "android", requestTimeoutMs: 12000 }),
  makeFlowFixture("case-04-missing-offline-state", false, { states: patchState("offline", null) }),
  makeFlowFixture("case-05-deadend-error-no-retry", false, { states: patchState("error", { hasRecoveryAction: false }) }),
  makeFlowFixture("case-06-raw-stacktrace-leaked", false, { states: patchState("error", { message: "TypeError: Cannot read properties at Object.submit" }) }),
  makeFlowFixture("case-07-loading-latency-lag", false, { states: patchState("loading", { feedbackLatencyMs: 340 }) }),
  makeFlowFixture("case-08-slow-wait-unbounded", false, { states: patchState("slow_network", { maxWaitMs: 9000 }) }),
  makeFlowFixture("case-09-excessive-timeout", false, { requestTimeoutMs: 30000 }),
  makeFlowFixture("case-10-onboarding-drops-input", false, { surface: "onboarding", platform: "web", preservesInputOnError: false }),
  makeFlowFixture("case-11-seller-non-idempotent", false, { surface: "seller_tools", platform: "web", idempotentMutation: false }),
  makeFlowFixture("case-12-hidden-empty-state", false, { surface: "notifications", platform: "ios", states: patchState("empty", { hasVisibleUi: false, hasRecoveryAction: false }) })
];

/** Runs the fixed 12-case product-flow resilience suite and reports accuracy vs expected verdicts. */
export function evaluateFlowResilienceSuite(
  fixtures: readonly FlowResilienceEvalFixture[] = EVAL_FLOW_RESILIENCE_FIXTURES
): FlowResilienceEvalSummary {
  const results = fixtures.map((f) => {
    const r = auditProductFlowResilience(f.spec);
    return { id: f.id, ok: r.ok, expectedOk: f.expectedOk, score: r.score };
  });
  return { total: results.length, passed: results.filter((r) => r.ok === r.expectedOk).length, results };
}
