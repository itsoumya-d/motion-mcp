import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  benchmarkFrameBudget,
  evaluateFrameBudget,
  FrameBudgetValidationError,
  FrameStabilityDependencyError,
} from "../packages/critic/src/index.ts";

describe("React Native Frame Budget & Stability Evaluator", () => {
  it("normal case: native-driver transform frames pass 16.67ms budget across iOS and Android", () => {
    const report = evaluateFrameBudget([
      { frameIndex: 0, jsThreadMs: 3.2, uiThreadMs: 4.1, animatedProps: ["opacity", "transform"], useNativeDriver: true, platform: "ios", accessibleFallback: true },
      { frameIndex: 1, jsThreadMs: 2.8, uiThreadMs: 5.4, animatedProps: ["transform"], useNativeDriver: true, platform: "android", accessibleFallback: true },
    ]);
    assert.equal(report.ok, true);
    assert.equal(report.framesOverBudget, 0);
    assert.equal(report.remediations.length, 0);
  });

  it("empty input: rejects empty frame list and empty animatedProps", () => {
    assert.equal(typeof FrameBudgetValidationError, "function");
    assert.throws(() => evaluateFrameBudget([]), FrameBudgetValidationError);
    assert.throws(
      () => evaluateFrameBudget([{ frameIndex: 0, jsThreadMs: 2, uiThreadMs: 2, animatedProps: [], useNativeDriver: true, platform: "ios" }]),
      FrameBudgetValidationError
    );
  });

  it("malformed input: rejects negative timing, NaN, invalid budget, and unsupported platform", () => {
    assert.throws(
      () => evaluateFrameBudget([{ frameIndex: 0, jsThreadMs: Number.NaN, uiThreadMs: 2, animatedProps: ["opacity"], useNativeDriver: true, platform: "ios" }]),
      FrameBudgetValidationError
    );
    assert.throws(
      () => evaluateFrameBudget([{ frameIndex: 0, jsThreadMs: -1, uiThreadMs: 2, animatedProps: ["opacity"], useNativeDriver: true, platform: "android" }]),
      FrameBudgetValidationError
    );
    assert.throws(
      () => evaluateFrameBudget([{ frameIndex: 0, jsThreadMs: 2, uiThreadMs: 2, animatedProps: ["opacity"], useNativeDriver: true, platform: "ios" }], 0),
      FrameBudgetValidationError
    );
  });

  it("boundary value: exact 16.67ms passes while 16.68ms exceeds frame budget", () => {
    const exactOk = evaluateFrameBudget([
      { frameIndex: 0, jsThreadMs: 16.67, uiThreadMs: 12.0, animatedProps: ["transform"], useNativeDriver: true, platform: "ios", accessibleFallback: true },
    ], 16.67);
    assert.equal(exactOk.framesOverBudget, 0);
    assert.equal(exactOk.ok, true);

    const overByOneHundredth = evaluateFrameBudget([
      { frameIndex: 0, jsThreadMs: 16.68, uiThreadMs: 12.0, animatedProps: ["transform"], useNativeDriver: true, platform: "ios", accessibleFallback: true },
    ], 16.67);
    assert.equal(overByOneHundredth.framesOverBudget, 1);
    assert.equal(overByOneHundredth.ok, false);
  });

  it("dependency failure: telemetry probe throwing or returning false raises FrameStabilityDependencyError", () => {
    assert.equal(typeof FrameStabilityDependencyError, "function");
    const sample = [{ frameIndex: 0, jsThreadMs: 4, uiThreadMs: 4, animatedProps: ["opacity"], useNativeDriver: true, platform: "android" as const }];
    assert.throws(() => evaluateFrameBudget(sample, 16.67, () => { throw new Error("bridge disconnected"); }), FrameStabilityDependencyError);
    assert.throws(() => evaluateFrameBudget(sample, 16.67, () => false), FrameStabilityDependencyError);
  });

  it("invariant property and benchmark: framesOverBudget <= totalFrames and compositor fixes drops", () => {
    const { before, after } = benchmarkFrameBudget();
    assert.equal(before.totalFrames, 12);
    assert.equal(after.totalFrames, 12);
    assert.ok(before.framesOver16Ms > 0 && before.framesOver16Ms <= before.totalFrames);
    assert.equal(after.framesOver16Ms, 0);
    assert.ok(after.p95FrameMs < before.p95FrameMs);
  });
});
