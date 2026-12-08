import assert from "node:assert/strict";
import test from "node:test";
import {
  EVAL_FLOW_RESILIENCE_FIXTURES,
  FlowResilienceDependencyError,
  FlowResilienceValidationError,
  auditProductFlowResilience,
  evaluateFlowResilienceSuite,
  type ProductFlowSpec
} from "../packages/critic/src/index.ts";

function compliantCheckoutFlow(overrides: Partial<ProductFlowSpec> = {}): ProductFlowSpec {
  return {
    flowId: "checkout-payment-confirm",
    surface: "checkout",
    platform: "mobile_web",
    requestTimeoutMs: 8000,
    preservesInputOnError: true,
    idempotentMutation: true,
    states: [
      { kind: "loading", hasVisibleUi: true, hasRecoveryAction: false, feedbackLatencyMs: 80 },
      { kind: "empty", hasVisibleUi: true, hasRecoveryAction: true, message: "Your cart is empty. Browse items to continue." },
      { kind: "error", hasVisibleUi: true, hasRecoveryAction: true, message: "Payment could not be completed. Retry or choose another card." },
      { kind: "offline", hasVisibleUi: true, hasRecoveryAction: true, message: "Offline detected. Draft saved and queued for reconnect." },
      { kind: "slow_network", hasVisibleUi: true, hasRecoveryAction: true, feedbackLatencyMs: 120, maxWaitMs: 4000, message: "Still confirming payment. You can wait or cancel safely." }
    ],
    ...overrides
  };
}

test("Flow Resilience: 1. normal case: compliant checkout flow passes all 8 controls at score 100", () => {
  const report = auditProductFlowResilience(compliantCheckoutFlow());
  assert.equal(report.ok, true);
  assert.equal(report.score, 100);
  assert.equal(report.controlsChecked, 8);
  assert.equal(report.controlsPassed, 8);
  assert.deepEqual(report.violations, []);
});

test("Flow Resilience: 2. empty input: blank flowId or empty states rejects with FlowResilienceValidationError", () => {
  assert.throws(() => auditProductFlowResilience(compliantCheckoutFlow({ flowId: "   " })), FlowResilienceValidationError);
  assert.throws(() => auditProductFlowResilience(compliantCheckoutFlow({ states: [] })), FlowResilienceValidationError);
});

test("Flow Resilience: 3. malformed input: non-finite timeout, negative latency, or unknown surface throws", () => {
  assert.throws(() => auditProductFlowResilience(compliantCheckoutFlow({ requestTimeoutMs: Number.NaN })), FlowResilienceValidationError);
  assert.throws(
    () => auditProductFlowResilience(compliantCheckoutFlow({ states: [{ kind: "loading", hasVisibleUi: true, hasRecoveryAction: false, feedbackLatencyMs: -5 }] })),
    FlowResilienceValidationError
  );
  assert.throws(() => auditProductFlowResilience(compliantCheckoutFlow({ surface: "unknown" as ProductFlowSpec["surface"] })), FlowResilienceValidationError);
});

test("Flow Resilience: 4. boundary values: 200ms loading ack & 15000ms timeout pass while 201ms & 15001ms fail", () => {
  const baseStates = compliantCheckoutFlow().states;
  const passStates = baseStates.map((s) => (s.kind === "loading" ? { ...s, feedbackLatencyMs: 200 } : s.kind === "slow_network" ? { ...s, feedbackLatencyMs: 200, maxWaitMs: 5000 } : s));
  const atBoundary = auditProductFlowResilience(compliantCheckoutFlow({ requestTimeoutMs: 15000, states: passStates }));
  assert.equal(atBoundary.ok, true);

  const failStates = passStates.map((s) => (s.kind === "loading" ? { ...s, feedbackLatencyMs: 201 } : s));
  const justOver = auditProductFlowResilience(compliantCheckoutFlow({ requestTimeoutMs: 15001, states: failStates }));
  assert.equal(justOver.ok, false);
  assert.ok(justOver.violations.some((v) => v.rule === "request-timeout-budget"));
  assert.ok(justOver.violations.some((v) => v.rule === "loading-feedback-latency"));
});

test("Flow Resilience: 5. dependency failure: throwing or false telemetryProbe raises FlowResilienceDependencyError", () => {
  assert.throws(() => auditProductFlowResilience(compliantCheckoutFlow(), () => { throw new Error("health probe ETIMEDOUT"); }), FlowResilienceDependencyError);
  assert.throws(() => auditProductFlowResilience(compliantCheckoutFlow(), () => false), FlowResilienceDependencyError);
});

test("Flow Resilience: 6. invariant property & 12-case eval: score bounded [0,100], controlsPassed <= controlsChecked, 12/12 eval", () => {
  const broken = auditProductFlowResilience(
    compliantCheckoutFlow({
      preservesInputOnError: false,
      idempotentMutation: false,
      states: [{ kind: "error", hasVisibleUi: true, hasRecoveryAction: false, message: "TypeError: SQLSTATE ECONNREFUSED" }]
    })
  );
  assert.ok(broken.score >= 0 && broken.score <= 100);
  assert.ok(broken.controlsPassed >= 0 && broken.controlsPassed < broken.controlsChecked);
  assert.ok(broken.violations.some((v) => v.rule === "missing-resilience-states"));
  assert.ok(broken.violations.some((v) => v.rule === "safe-user-error-message"));

  const suite = evaluateFlowResilienceSuite(EVAL_FLOW_RESILIENCE_FIXTURES);
  assert.equal(suite.total, 12);
  assert.equal(suite.passed, 12);
});
