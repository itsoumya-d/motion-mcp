import assert from "node:assert/strict";
import test from "node:test";
import {
  benchmarkComponentLibraryResolver,
  ComponentLibraryValidationError,
  resolveConfigurableComponent,
  ThemeTokenResolutionError,
  type ComponentVariantSpec
} from "../packages/critic/src/index.ts";

const PALETTE = { fg: "#111111", bg: "#ffffff", thresholdFg: "#767676", belowFg: "#777777" };
const BASE_SPEC: ComponentVariantSpec = {
  id: "quote-checkout-card",
  requiredProps: ["ctaLabel"],
  defaultProps: { density: "comfortable" },
  responsiveColumns: { mobile: 1, tablet: 2, desktop: 3 },
  foregroundToken: "fg",
  backgroundToken: "bg",
  estimatedRenderMs: 11.5,
  maxRenderBudgetMs: 16.67,
  tierOverrides: { business: { ctaLabel: "Bind Coverage" }, consumer: { ctaLabel: "See Options" } }
};

test("Component Library: 1. normal multi-tier resolution passes with responsive columns and props", () => {
  const res = resolveConfigurableComponent(BASE_SPEC, {
    tier: "business",
    breakpoint: "desktop",
    resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? ""
  });
  assert.equal(res.ok, true);
  assert.equal(res.effectiveProps.ctaLabel, "Bind Coverage");
  assert.equal(res.activeColumns, 3);
  assert.ok(res.contrastRatio >= 4.5);
});

test("Component Library: 2. empty inputs reject blank id and missing required prop", () => {
  assert.throws(
    () =>
      resolveConfigurableComponent(
        { ...BASE_SPEC, id: "   " },
        { tier: "consumer", breakpoint: "mobile", resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? "" }
      ),
    ComponentLibraryValidationError
  );
  assert.throws(
    () =>
      resolveConfigurableComponent(BASE_SPEC, {
        tier: "partner",
        breakpoint: "mobile",
        resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? ""
      }),
    /Missing required prop 'ctaLabel'/
  );
});

test("Component Library: 3. malformed breakpoint order and non-hex tokens raise validation error", () => {
  assert.throws(
    () =>
      resolveConfigurableComponent(
        { ...BASE_SPEC, responsiveColumns: { mobile: 3, tablet: 2, desktop: 1 } },
        { tier: "business", breakpoint: "mobile", resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? "" }
      ),
    /Responsive breakpoint order broken/
  );
  assert.throws(
    () =>
      resolveConfigurableComponent(BASE_SPEC, {
        tier: "business",
        breakpoint: "mobile",
        resolveToken: () => "not-hex"
      }),
    /Invalid hex color token/
  );
});

test("Component Library: 4. boundary values test WCAG 4.5:1 contrast and 16.67ms frame budget", () => {
  const exactPass = resolveConfigurableComponent(
    { ...BASE_SPEC, foregroundToken: "thresholdFg", estimatedRenderMs: 16.67 },
    { tier: "business", breakpoint: "tablet", resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? "" }
  );
  assert.equal(exactPass.ok, true);

  const contrastFail = resolveConfigurableComponent(
    { ...BASE_SPEC, foregroundToken: "belowFg", estimatedRenderMs: 16.68 },
    { tier: "business", breakpoint: "tablet", resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? "" }
  );
  assert.equal(contrastFail.ok, false);
  assert.equal(contrastFail.violations.length, 2);
});

test("Component Library: 5. dependency failure surfaces ThemeTokenResolutionError cleanly", () => {
  assert.throws(
    () =>
      resolveConfigurableComponent(BASE_SPEC, {
        tier: "business",
        breakpoint: "desktop",
        resolveToken: () => {
          throw new Error("theme registry timeout");
        }
      }),
    ThemeTokenResolutionError
  );
});

test("Component Library: 6. responsive monotonicity invariant and 12-case benchmark", () => {
  const mobile = resolveConfigurableComponent(BASE_SPEC, {
    tier: "consumer",
    breakpoint: "mobile",
    resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? ""
  });
  const desktop = resolveConfigurableComponent(BASE_SPEC, {
    tier: "consumer",
    breakpoint: "desktop",
    resolveToken: (tok) => PALETTE[tok as keyof typeof PALETTE] ?? ""
  });
  assert.ok(mobile.activeColumns <= desktop.activeColumns);

  const bench = benchmarkComponentLibraryResolver();
  assert.equal(bench.totalCases, 12);
  assert.ok(bench.resolvedPassed > bench.naivePassed);
  assert.equal(bench.resolvedAccuracy, 1.0);
  console.log(`BENCH: naive=${bench.naivePassed}/${bench.totalCases} (${bench.naiveAccuracy}) -> resolved=${bench.resolvedPassed}/${bench.totalCases} (${bench.resolvedAccuracy})`);
});
