export class SurfaceSpecValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SurfaceSpecValidationError";
  }
}

export class SurfaceDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SurfaceDependencyError";
  }
}

export type SurfaceViewMode = "list" | "board" | "table" | "mindmap" | "gantt" | "calendar" | "org_chart" | "automation_flow" | "prompt_split";
export type SurfacePlatform = "web" | "desktop" | "mobile_web" | "ios" | "android";

export interface InteractiveTargetSpec {
  id: string;
  widthPx: number;
  heightPx: number;
}

export interface RealtimePatchSample {
  clientSeq: number;
  baseVersion: number;
  serverVersion: number;
}

export interface WorkspaceSurfaceSpec {
  surfaceId: string;
  viewMode: SurfaceViewMode;
  platform: SurfacePlatform;
  paneMinWidthPx: number;
  hotReloadDebounceMs: number;
  tokensUsed: string[];
  registeredTokens: string[];
  usesGlassBlur: boolean;
  hasGlassFallback: boolean;
  scrollObserverGated: boolean;
  hasReducedMotionFallback: boolean;
  animatedProps: string[];
  interactiveTargets: InteractiveTargetSpec[];
  patches: RealtimePatchSample[];
}

export interface SurfaceViolation {
  rule: string;
  message: string;
}

export interface WorkspaceSurfaceReport {
  ok: boolean;
  surfaceId: string;
  score: number;
  violations: SurfaceViolation[];
}

export interface WorkspaceSurfaceEvalFixture {
  id: string;
  spec: WorkspaceSurfaceSpec;
  expectedOk: boolean;
}

export interface WorkspaceSurfaceEvalSummary {
  total: number;
  passed: number;
  results: Array<{ id: string; ok: boolean; expectedOk: boolean; score: number }>;
}

const LAYOUT_TRIGGER_PROPS = new Set(["width", "height", "top", "left", "right", "bottom", "margin", "padding"]);
const TOUCH_PLATFORMS = new Set<SurfacePlatform>(["mobile_web", "ios", "android"]);

/** Evaluates a workspace UI surface for token conformance, OT patch monotonicity, motion, and touch parity. */
export function evaluateWorkspaceSurface(
  spec: WorkspaceSurfaceSpec,
  resolveRegistry?: (surfaceId: string) => readonly string[]
): WorkspaceSurfaceReport {
  if (!spec || typeof spec !== "object" || typeof spec.surfaceId !== "string" || !spec.surfaceId.trim()) {
    throw new SurfaceSpecValidationError("surfaceId must be a non-empty string");
  }
  if (!Number.isFinite(spec.paneMinWidthPx) || spec.paneMinWidthPx <= 0) {
    throw new SurfaceSpecValidationError("paneMinWidthPx must be a positive number");
  }
  if (!Number.isFinite(spec.hotReloadDebounceMs) || spec.hotReloadDebounceMs < 0) {
    throw new SurfaceSpecValidationError("hotReloadDebounceMs must be >= 0");
  }
  if (!Array.isArray(spec.interactiveTargets) || spec.interactiveTargets.length === 0) {
    throw new SurfaceSpecValidationError("interactiveTargets must contain at least one element");
  }
  for (const p of spec.patches) {
    if (!Number.isInteger(p.clientSeq) || p.clientSeq < 0 || !Number.isInteger(p.baseVersion) || p.baseVersion < 0 || !Number.isInteger(p.serverVersion) || p.serverVersion < 0) {
      throw new SurfaceSpecValidationError("Patch versions and sequences must be non-negative integers");
    }
  }

  let registry = spec.registeredTokens;
  if (resolveRegistry) {
    try {
      registry = [...resolveRegistry(spec.surfaceId)];
    } catch (err) {
      throw new SurfaceDependencyError(`Token registry lookup failed: ${(err as Error).message}`);
    }
  }

  const violations: SurfaceViolation[] = [];
  const allowedTokens = new Set(registry);
  const unknownTokens = spec.tokensUsed.filter((t) => !allowedTokens.has(t));
  if (unknownTokens.length > 0) {
    violations.push({ rule: "design-token-conformance", message: `Unregistered surface tokens: ${unknownTokens.join(", ")}` });
  }
  if (spec.usesGlassBlur && !spec.hasGlassFallback) {
    violations.push({ rule: "glass-surface-fallback", message: "Glass blur surface missing reduced-transparency / CSS fallback" });
  }
  if (spec.viewMode === "prompt_split" && spec.paneMinWidthPx < 240) {
    violations.push({ rule: "split-pane-min-width", message: `paneMinWidthPx ${spec.paneMinWidthPx}px is below 240px floor` });
  }
  if (spec.hotReloadDebounceMs < 50 || spec.hotReloadDebounceMs > 500) {
    violations.push({ rule: "hot-reload-debounce-range", message: `hotReloadDebounceMs ${spec.hotReloadDebounceMs}ms outside [50, 500]` });
  }
  if (!spec.hasReducedMotionFallback || !spec.scrollObserverGated) {
    violations.push({ rule: "motion-observer-discipline", message: "Surface requires prefers-reduced-motion fallback and IntersectionObserver gating" });
  }
  if (spec.animatedProps.some((prop) => LAYOUT_TRIGGER_PROPS.has(prop))) {
    violations.push({ rule: "compositor-only-animation", message: "Non-compositor layout properties detected in animatedProps" });
  }
  const minTarget = TOUCH_PLATFORMS.has(spec.platform) ? 44 : 24;
  if (spec.interactiveTargets.some((t) => !Number.isFinite(t.widthPx) || !Number.isFinite(t.heightPx) || t.widthPx < minTarget || t.heightPx < minTarget)) {
    violations.push({ rule: "touch-target-minimum", message: `Interactive target below ${minTarget}x${minTarget}px minimum for ${spec.platform}` });
  }
  let prevSeq = 0;
  for (const patch of spec.patches) {
    if (patch.clientSeq <= prevSeq || patch.baseVersion > patch.serverVersion) {
      violations.push({ rule: "realtime-ot-version-monotonicity", message: `Out-of-order or stale patch seq=${patch.clientSeq} base=${patch.baseVersion} server=${patch.serverVersion}` });
      break;
    }
    prevSeq = patch.clientSeq;
  }

  const score = Math.max(0, 100 - violations.length * 20);
  return { ok: violations.length === 0, surfaceId: spec.surfaceId, score, violations };
}

function makeFixture(id: string, expectedOk: boolean, patch: Partial<WorkspaceSurfaceSpec> = {}): WorkspaceSurfaceEvalFixture {
  return {
    id,
    expectedOk,
    spec: {
      surfaceId: id,
      viewMode: "prompt_split",
      platform: "mobile_web",
      paneMinWidthPx: 320,
      hotReloadDebounceMs: 150,
      tokensUsed: ["--surface-canvas", "--accent-primary"],
      registeredTokens: ["--surface-canvas", "--accent-primary", "--surface-glass"],
      usesGlassBlur: true,
      hasGlassFallback: true,
      scrollObserverGated: true,
      hasReducedMotionFallback: true,
      animatedProps: ["transform", "opacity"],
      interactiveTargets: [{ id: "cta", widthPx: 44, heightPx: 44 }],
      patches: [{ clientSeq: 1, baseVersion: 1, serverVersion: 1 }],
      ...patch
    }
  };
}

export const EVAL_SURFACE_FIXTURES: readonly WorkspaceSurfaceEvalFixture[] = [
  makeFixture("case-01-prompt-split-compliant", true),
  makeFixture("case-02-automation-flow-desktop", true, { viewMode: "automation_flow", platform: "desktop", interactiveTargets: [{ id: "node", widthPx: 28, heightPx: 28 }] }),
  makeFixture("case-03-board-ios-44px", true, { viewMode: "board", platform: "ios", usesGlassBlur: false, hasGlassFallback: false }),
  makeFixture("case-04-unknown-token", false, { tokensUsed: ["--surface-canvas", "#ff00ff"] }),
  makeFixture("case-05-glass-no-fallback", false, { usesGlassBlur: true, hasGlassFallback: false }),
  makeFixture("case-06-narrow-split-pane", false, { paneMinWidthPx: 180 }),
  makeFixture("case-07-debounce-too-low", false, { hotReloadDebounceMs: 20 }),
  makeFixture("case-08-missing-reduced-motion", false, { hasReducedMotionFallback: false }),
  makeFixture("case-09-missing-scroll-observer", false, { scrollObserverGated: false }),
  makeFixture("case-10-layout-prop-animation", false, { animatedProps: ["width", "top"] }),
  makeFixture("case-11-small-mobile-touch-target", false, { platform: "android", interactiveTargets: [{ id: "chip", widthPx: 36, heightPx: 36 }] }),
  makeFixture("case-12-ot-version-drift", false, { patches: [{ clientSeq: 1, baseVersion: 5, serverVersion: 3 }] })
];

/** Runs a fixed multi-surface evaluation suite and reports pass count against expected outcomes. */
export function evaluateWorkspaceSurfaceSuite(
  fixtures: readonly WorkspaceSurfaceEvalFixture[] = EVAL_SURFACE_FIXTURES
): WorkspaceSurfaceEvalSummary {
  const results = fixtures.map((f) => {
    const r = evaluateWorkspaceSurface(f.spec);
    return { id: f.id, ok: r.ok, expectedOk: f.expectedOk, score: r.score };
  });
  return { total: results.length, passed: results.filter((r) => r.ok === r.expectedOk).length, results };
}
