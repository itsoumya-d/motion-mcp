import { calculateContrastRatio } from "./a11y-audit.js";

export type ExperienceTier = "business" | "consumer" | "partner";
export type BreakpointName = "mobile" | "tablet" | "desktop";

export class ComponentLibraryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComponentLibraryValidationError";
  }
}

export class ThemeTokenResolutionError extends Error {
  constructor(message: string, public readonly causeError?: unknown) {
    super(message);
    this.name = "ThemeTokenResolutionError";
  }
}

export interface ResponsiveColumnConfig {
  mobile: number;
  tablet: number;
  desktop: number;
}

export interface ComponentVariantSpec {
  id: string;
  requiredProps: string[];
  defaultProps: Record<string, string | number | boolean>;
  responsiveColumns: ResponsiveColumnConfig;
  foregroundToken: string;
  backgroundToken: string;
  estimatedRenderMs: number;
  maxRenderBudgetMs: number;
  tierOverrides?: Partial<Record<ExperienceTier, Record<string, string | number | boolean>>>;
}

export interface ExperienceConfigInput {
  tier: ExperienceTier;
  breakpoint: BreakpointName;
  overrides?: Record<string, string | number | boolean>;
  resolveToken: (tokenName: string, tier: ExperienceTier) => string;
}

export interface ResolvedComponentOutput {
  componentId: string;
  tier: ExperienceTier;
  breakpoint: BreakpointName;
  ok: boolean;
  effectiveProps: Record<string, string | number | boolean>;
  resolvedTokens: { foreground: string; background: string };
  activeColumns: number;
  contrastRatio: number;
  estimatedRenderMs: number;
  violations: string[];
}

export interface ComponentLibraryBenchmarkSummary {
  totalCases: number;
  naivePassed: number;
  resolvedPassed: number;
  naiveAccuracy: number;
  resolvedAccuracy: number;
}

function validateSpec(spec: ComponentVariantSpec): void {
  if (!spec.id || !spec.id.trim()) {
    throw new ComponentLibraryValidationError("ComponentVariantSpec requires non-empty id");
  }
  const { mobile, tablet, desktop } = spec.responsiveColumns;
  if (!Number.isInteger(mobile) || !Number.isInteger(tablet) || !Number.isInteger(desktop) || mobile <= 0) {
    throw new ComponentLibraryValidationError(`Invalid responsiveColumns for ${spec.id}: must be positive integers`);
  }
  if (!(mobile <= tablet && tablet <= desktop)) {
    throw new ComponentLibraryValidationError(`Responsive breakpoint order broken for ${spec.id}: mobile <= tablet <= desktop required`);
  }
  if (spec.estimatedRenderMs <= 0 || spec.maxRenderBudgetMs <= 0) {
    throw new ComponentLibraryValidationError(`Render timings must be positive for ${spec.id}`);
  }
}

export function resolveConfigurableComponent(
  spec: ComponentVariantSpec,
  input: ExperienceConfigInput
): ResolvedComponentOutput {
  validateSpec(spec);
  if (!spec.foregroundToken.trim() || !spec.backgroundToken.trim()) {
    throw new ComponentLibraryValidationError(`Component ${spec.id} requires non-empty foregroundToken and backgroundToken`);
  }

  let fgHex: string;
  let bgHex: string;
  try {
    fgHex = input.resolveToken(spec.foregroundToken, input.tier);
    bgHex = input.resolveToken(spec.backgroundToken, input.tier);
  } catch (err) {
    throw new ThemeTokenResolutionError(`Token resolver failed for ${spec.id} (${input.tier})`, err);
  }
  if (!fgHex || !bgHex) {
    throw new ThemeTokenResolutionError(`Resolved empty color token for ${spec.id} (${input.tier})`);
  }

  const tierProps = spec.tierOverrides?.[input.tier] ?? {};
  const effectiveProps: Record<string, string | number | boolean> = {
    ...spec.defaultProps,
    ...tierProps,
    ...(input.overrides ?? {})
  };
  for (const key of spec.requiredProps) {
    const val = effectiveProps[key];
    if (val === undefined || val === null || (typeof val === "string" && !val.trim())) {
      throw new ComponentLibraryValidationError(`Missing required prop '${key}' for ${spec.id}`);
    }
  }

  let contrastRatio: number;
  try {
    contrastRatio = Number(calculateContrastRatio(fgHex, bgHex).toFixed(4));
  } catch (err) {
    throw new ComponentLibraryValidationError(
      `Invalid hex color token on ${spec.id}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const violations: string[] = [];
  if (contrastRatio < 4.5) {
    violations.push(`wcag-contrast-below-4.5:${contrastRatio}`);
  }
  if (spec.estimatedRenderMs > spec.maxRenderBudgetMs) {
    violations.push(`render-budget-exceeded:${spec.estimatedRenderMs}>${spec.maxRenderBudgetMs}`);
  }

  return {
    componentId: spec.id,
    tier: input.tier,
    breakpoint: input.breakpoint,
    ok: violations.length === 0,
    effectiveProps,
    resolvedTokens: { foreground: fgHex, background: bgHex },
    activeColumns: spec.responsiveColumns[input.breakpoint],
    contrastRatio,
    estimatedRenderMs: spec.estimatedRenderMs,
    violations
  };
}

function naiveResolvePasses(spec: ComponentVariantSpec, tier: ExperienceTier, overrides?: Record<string, string | number | boolean>): boolean {
  const merged = { ...spec.defaultProps, ...(spec.tierOverrides?.[tier] ?? {}), ...(overrides ?? {}) };
  return spec.requiredProps.every((k) => merged[k] !== undefined && String(merged[k]).trim().length > 0);
}

export function benchmarkComponentLibraryResolver(): ComponentLibraryBenchmarkSummary {
  const tokens: Record<ExperienceTier, Record<string, string>> = {
    business: { fg: "#111111", bg: "#ffffff", mutedFg: "#767676", lowFg: "#999999" },
    consumer: { fg: "#0f172a", bg: "#f8fafc", mutedFg: "#475569", lowFg: "#aaaaaa" },
    partner: { fg: "#18181b", bg: "#ffffff", mutedFg: "#52525b", lowFg: "#bbbbbb" }
  };
  const base: ComponentVariantSpec = {
    id: "quote-card",
    requiredProps: ["ctaLabel"],
    defaultProps: { density: "comfortable" },
    responsiveColumns: { mobile: 1, tablet: 2, desktop: 3 },
    foregroundToken: "fg",
    backgroundToken: "bg",
    estimatedRenderMs: 12.0,
    maxRenderBudgetMs: 16.67,
    tierOverrides: { business: { ctaLabel: "Bind Policy" }, consumer: { ctaLabel: "Get Quote" } }
  };
  const cases: Array<{ spec: ComponentVariantSpec; tier: ExperienceTier; bp: BreakpointName; ov?: Record<string, string>; expectedOk: boolean }> = [
    { spec: base, tier: "business", bp: "desktop", expectedOk: true },
    { spec: base, tier: "consumer", bp: "mobile", expectedOk: true },
    { spec: { ...base, foregroundToken: "mutedFg" }, tier: "business", bp: "tablet", expectedOk: true },
    { spec: { ...base, foregroundToken: "lowFg" }, tier: "business", bp: "desktop", expectedOk: false },
    { spec: { ...base, foregroundToken: "lowFg" }, tier: "consumer", bp: "mobile", expectedOk: false },
    { spec: { ...base, foregroundToken: "lowFg" }, tier: "partner", bp: "tablet", ov: { ctaLabel: "Open" }, expectedOk: false },
    { spec: { ...base, estimatedRenderMs: 16.67 }, tier: "business", bp: "desktop", expectedOk: true },
    { spec: { ...base, estimatedRenderMs: 22.5 }, tier: "business", bp: "desktop", expectedOk: false },
    { spec: { ...base, estimatedRenderMs: 19.0 }, tier: "consumer", bp: "mobile", expectedOk: false },
    { spec: { ...base, estimatedRenderMs: 8.5 }, tier: "partner", bp: "desktop", ov: { ctaLabel: "Compare" }, expectedOk: true },
    { spec: { ...base, estimatedRenderMs: 25.0 }, tier: "partner", bp: "desktop", ov: { ctaLabel: "Compare" }, expectedOk: false },
    { spec: base, tier: "consumer", bp: "tablet", expectedOk: true }
  ];

  let naiveOk = 0;
  let resolvedOk = 0;
  for (const item of cases) {
    if (naiveResolvePasses(item.spec, item.tier, item.ov) === item.expectedOk) naiveOk++;
    const res = resolveConfigurableComponent(item.spec, {
      tier: item.tier,
      breakpoint: item.bp,
      overrides: item.ov,
      resolveToken: (tok, t) => tokens[t][tok] ?? ""
    });
    if (res.ok === item.expectedOk) resolvedOk++;
  }
  const n = cases.length;
  return {
    totalCases: n,
    naivePassed: naiveOk,
    resolvedPassed: resolvedOk,
    naiveAccuracy: Number((naiveOk / n).toFixed(4)),
    resolvedAccuracy: Number((resolvedOk / n).toFixed(4))
  };
}
