export class FrameBudgetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameBudgetValidationError";
  }
}

export class FrameStabilityDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameStabilityDependencyError";
  }
}

export type MobilePlatformTarget = "ios" | "android";

export interface FrameTimingSample {
  frameIndex: number;
  jsThreadMs: number;
  uiThreadMs: number;
  animatedProps: string[];
  useNativeDriver: boolean;
  platform: MobilePlatformTarget;
  accessibleFallback?: boolean;
}

export interface FrameBudgetReport {
  ok: boolean;
  totalFrames: number;
  framesOverBudget: number;
  p95FrameMs: number;
  remediations: string[];
}

export interface FrameBenchmarkResult {
  totalFrames: number;
  framesOver16Ms: number;
  p95FrameMs: number;
}

const LAYOUT_PROPS = new Set(["width", "height", "top", "left", "right", "bottom", "marginTop", "padding"]);

export function evaluateFrameBudget(
  samples: readonly FrameTimingSample[],
  budgetMs = 16.67,
  telemetryProbe?: (samples: readonly FrameTimingSample[]) => boolean
): FrameBudgetReport {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new FrameBudgetValidationError("samples must be a non-empty array");
  }
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new FrameBudgetValidationError("budgetMs must be > 0");
  }

  for (const s of samples) {
    if (!s || typeof s !== "object") {
      throw new FrameBudgetValidationError("FrameTimingSample entry must be an object");
    }
    if (!Number.isFinite(s.jsThreadMs) || s.jsThreadMs < 0 || !Number.isFinite(s.uiThreadMs) || s.uiThreadMs < 0) {
      throw new FrameBudgetValidationError(`Invalid frame timing for frame ${s.frameIndex}`);
    }
    if (!Array.isArray(s.animatedProps) || s.animatedProps.length === 0) {
      throw new FrameBudgetValidationError(`animatedProps must be non-empty for frame ${s.frameIndex}`);
    }
    if (s.platform !== "ios" && s.platform !== "android") {
      throw new FrameBudgetValidationError(`Unsupported mobile platform: ${String(s.platform)}`);
    }
  }

  if (telemetryProbe) {
    let ok = false;
    try {
      ok = telemetryProbe(samples);
    } catch (err) {
      throw new FrameStabilityDependencyError(`Telemetry probe failed: ${(err as Error).message}`);
    }
    if (!ok) {
      throw new FrameStabilityDependencyError("Telemetry probe reported unhealthy runtime session");
    }
  }

  const maxFrameTimes: number[] = [];
  const remediations: string[] = [];
  let framesOverBudget = 0;

  for (const s of samples) {
    const worstMs = Math.max(s.jsThreadMs, s.uiThreadMs);
    maxFrameTimes.push(worstMs);
    if (worstMs > budgetMs) {
      framesOverBudget += 1;
      remediations.push(`Frame ${s.frameIndex} (${s.platform}) exceeded ${budgetMs}ms (${worstMs.toFixed(2)}ms)`);
    }
    if (!s.useNativeDriver) {
      remediations.push(`Frame ${s.frameIndex} (${s.platform}): enable useNativeDriver=true for compositor execution`);
    }
    const layoutHit = s.animatedProps.filter((p: string) => LAYOUT_PROPS.has(p));
    if (layoutHit.length > 0) {
      remediations.push(`Frame ${s.frameIndex}: replace layout props [${layoutHit.join(", ")}] with transform/opacity`);
    }
    if (s.accessibleFallback === false) {
      remediations.push(`Frame ${s.frameIndex}: provide reduced-motion accessibility fallback`);
    }
  }

  const sorted = [...maxFrameTimes].sort((a, b) => a - b);
  const p95Idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  const p95FrameMs = Number(sorted[p95Idx].toFixed(2));

  return {
    ok: framesOverBudget === 0 && remediations.length === 0,
    totalFrames: samples.length,
    framesOverBudget,
    p95FrameMs,
    remediations,
  };
}

export function benchmarkFrameBudget(): { before: FrameBenchmarkResult; after: FrameBenchmarkResult } {
  const beforeSamples: FrameTimingSample[] = Array.from({ length: 12 }, (_, i) => ({
    frameIndex: i,
    jsThreadMs: i >= 5 ? 18.4 + (i - 5) * 1.1 : 12.0 + i * 0.6,
    uiThreadMs: 9.2,
    animatedProps: ["width", "top"],
    useNativeDriver: false,
    platform: i % 2 === 0 ? "ios" : "android",
    accessibleFallback: true,
  }));
  const afterSamples: FrameTimingSample[] = Array.from({ length: 12 }, (_, i) => ({
    frameIndex: i,
    jsThreadMs: 2.1 + (i % 3) * 0.4,
    uiThreadMs: 4.5 + (i % 4) * 0.6,
    animatedProps: ["transform", "opacity"],
    useNativeDriver: true,
    platform: i % 2 === 0 ? "ios" : "android",
    accessibleFallback: true,
  }));

  const beforeRep = evaluateFrameBudget(beforeSamples, 16.0);
  const afterRep = evaluateFrameBudget(afterSamples, 16.0);
  return {
    before: { totalFrames: beforeRep.totalFrames, framesOver16Ms: beforeRep.framesOverBudget, p95FrameMs: beforeRep.p95FrameMs },
    after: { totalFrames: afterRep.totalFrames, framesOver16Ms: afterRep.framesOverBudget, p95FrameMs: afterRep.p95FrameMs },
  };
}
