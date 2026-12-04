import assert from "node:assert/strict";
import test from "node:test";
import {
  EVAL_SURFACE_FIXTURES,
  SurfaceDependencyError,
  SurfaceSpecValidationError,
  evaluateWorkspaceSurface,
  evaluateWorkspaceSurfaceSuite,
  type WorkspaceSurfaceSpec
} from "../packages/critic/src/index.ts";

function compliantSpec(overrides: Partial<WorkspaceSurfaceSpec> = {}): WorkspaceSurfaceSpec {
  return {
    surfaceId: "prompt-builder-split",
    viewMode: "prompt_split",
    platform: "mobile_web",
    paneMinWidthPx: 320,
    hotReloadDebounceMs: 150,
    tokensUsed: ["--surface-canvas", "--surface-glass", "--accent-primary"],
    registeredTokens: ["--surface-canvas", "--surface-glass", "--accent-primary", "--text-primary"],
    usesGlassBlur: true,
    hasGlassFallback: true,
    scrollObserverGated: true,
    hasReducedMotionFallback: true,
    animatedProps: ["transform", "opacity"],
    interactiveTargets: [{ id: "run-prompt", widthPx: 44, heightPx: 44 }],
    patches: [
      { clientSeq: 1, baseVersion: 10, serverVersion: 10 },
      { clientSeq: 2, baseVersion: 11, serverVersion: 11 }
    ],
    ...overrides
  };
}

test("Workspace Surface: 1. normal case: compliant split-view surface passes at 100", () => {
  const report = evaluateWorkspaceSurface(compliantSpec());
  assert.equal(report.ok, true);
  assert.equal(report.score, 100);
  assert.deepEqual(report.violations, []);
});

test("Workspace Surface: 2. empty input: empty surfaceId or target list throws SurfaceSpecValidationError", () => {
  assert.throws(
    () => evaluateWorkspaceSurface(compliantSpec({ surfaceId: "   " })),
    SurfaceSpecValidationError
  );
  assert.throws(
    () => evaluateWorkspaceSurface(compliantSpec({ interactiveTargets: [] })),
    SurfaceSpecValidationError
  );
});

test("Workspace Surface: 3. malformed input: NaN width, negative version, or raw unscaled values throw validation error", () => {
  assert.throws(
    () => evaluateWorkspaceSurface(compliantSpec({ paneMinWidthPx: Number.NaN })),
    SurfaceSpecValidationError
  );
  assert.throws(
    () =>
      evaluateWorkspaceSurface(
        compliantSpec({ patches: [{ clientSeq: 1, baseVersion: -1, serverVersion: 0 }] })
      ),
    SurfaceSpecValidationError
  );
});

test("Workspace Surface: 4. boundary values: 44x44 mobile touch pass vs 43x44 fail & 50ms debounce bound", () => {
  const exactPass = evaluateWorkspaceSurface(
    compliantSpec({
      hotReloadDebounceMs: 50,
      paneMinWidthPx: 240,
      interactiveTargets: [{ id: "node-btn", widthPx: 44, heightPx: 44 }]
    })
  );
  assert.equal(exactPass.ok, true);

  const justBelowTouch = evaluateWorkspaceSurface(
    compliantSpec({
      hotReloadDebounceMs: 49,
      interactiveTargets: [{ id: "node-btn", widthPx: 43, heightPx: 44 }]
    })
  );
  assert.equal(justBelowTouch.ok, false);
  assert.ok(justBelowTouch.violations.some((v) => v.rule === "touch-target-minimum"));
  assert.ok(justBelowTouch.violations.some((v) => v.rule === "hot-reload-debounce-range"));
});

test("Workspace Surface: 5. dependency failure: token registry resolver failure throws SurfaceDependencyError", () => {
  assert.throws(
    () =>
      evaluateWorkspaceSurface(compliantSpec(), () => {
        throw new Error("token registry ETIMEDOUT");
      }),
    SurfaceDependencyError
  );
});

test("Workspace Surface: 6. property invariant: score in [0,100], OT drift fails, and 12-case eval suite reaches 12/12", () => {
  const otDrift = evaluateWorkspaceSurface(
    compliantSpec({
      patches: [{ clientSeq: 1, baseVersion: 14, serverVersion: 10 }]
    })
  );
  assert.equal(otDrift.ok, false);
  assert.ok(otDrift.violations.some((v) => v.rule === "realtime-ot-version-monotonicity"));

  const suite = evaluateWorkspaceSurfaceSuite(EVAL_SURFACE_FIXTURES);
  assert.equal(suite.total, 12);
  assert.equal(suite.passed, 12);
  for (const item of suite.results) {
    assert.ok(item.score >= 0 && item.score <= 100);
  }
});
