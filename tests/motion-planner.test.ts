import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { scanAssets } from "../packages/asset-indexer/src/index.ts";
import { scanCodebase } from "../packages/codebase-scanner/src/index.ts";
import { planMicrointeractions } from "../packages/motion-planner/src/index.ts";
import type { MotionPlanResult } from "../packages/shared-types/src/index.ts";

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { next: "15", react: "19" } }),
  "next-env.d.ts": `/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n`,
  "app/page.tsx": `export default function Page() { return <main><Hero /></main>; }`,
  "components/CheckoutButton.tsx": `export function CheckoutButton() { return <button>Pay</button>; }`,
  "components/StreakCounter.tsx": `export function StreakCounter() { return <span>17</span>; }`,
  "components/CheckoutButton.test.tsx": `const Fixture = () => <button />;`,
  "lib/constants.ts": `export const API_URL = "https://example.com";`,
  "public/logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path id="brand-mark" d="M0 0L1 1"/></svg>`,
  ".motion-mcp/generated/react/MotionPage.tsx": `export function MotionPage() { return <button />; }`
};

async function withApp(run: (plan: (input?: { brief?: string; focusArea?: string }) => Promise<MotionPlanResult>) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-planner-"));
  try {
    for (const [file, content] of Object.entries(FILES)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content, "utf8");
    }
    await scanCodebase(root);
    await scanAssets(root);
    await run((input = {}) => planMicrointeractions({ rootPath: root, ...input }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const order = (result: MotionPlanResult): string[] => result.plan.map((item) => item.file);

test("only files that can carry motion are planned", () =>
  withApp(async (plan) => {
    assert.deepEqual(order(await plan()).sort(), [
      "app/page.tsx",
      "components/CheckoutButton.tsx",
      "components/StreakCounter.tsx",
      "public/logo.svg"
    ]);
  }));

test("the brief decides what ranks first", () =>
  withApp(async (plan) => {
    assert.equal(order(await plan({ brief: "Make the checkout feel great" }))[0], "components/CheckoutButton.tsx");
    assert.equal(order(await plan({ brief: "celebrate daily streaks" }))[0], "components/StreakCounter.tsx");
    assert.equal(order(await plan({ brief: "bring our branding to life" }))[0], "public/logo.svg");
    // A related word is enough: nothing in the app is called "payment".
    const payment = await plan({ brief: "payment" });
    assert.equal(payment.plan[0]!.file, "components/CheckoutButton.tsx");
    assert.match(payment.plan[0]!.whyItMatters, /Matches your request: payment\./);
  }));

test("focusArea outweighs the brief", () =>
  withApp(async (plan) => {
    const result = await plan({ brief: "checkout", focusArea: "streak" });
    assert.deepEqual(order(result).slice(0, 2), ["components/StreakCounter.tsx", "components/CheckoutButton.tsx"]);
  }));

test("a request that changes nothing says so", () =>
  withApp(async (plan) => {
    const baseline = await plan();
    assert.equal(baseline.notes, undefined);
    const unmatched = await plan({ brief: "zebra carousel" });
    assert.deepEqual(unmatched.plan, baseline.plan);
    assert.match(unmatched.notes![0]!, /nothing in the scanned files or assets matches zebra, carousel/);
    const vague = await plan({ brief: "make it feel premium" });
    assert.deepEqual(vague.plan, baseline.plan);
    assert.match(vague.notes![0]!, /names no surface/);
  }));

test("the same request on the same project is the same plan", () =>
  withApp(async (plan) => {
    const first = await plan({ brief: "checkout" });
    assert.equal((await plan({ brief: "checkout" })).planId, first.planId);
    assert.notEqual((await plan({ brief: "streak" })).planId, first.planId);
  }));
