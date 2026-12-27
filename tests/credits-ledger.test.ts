import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  commitCreditReservation,
  consumeCredits,
  getCreditBalance,
  purchaseCreditsUrl,
  refundCreditReservation,
  reserveCredits
} from "../packages/credits-ledger/src/index.ts";

test("credit reservations commit without double-debiting", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-mcp-ledger-"));
  try {
    const before = await getCreditBalance(root);
    const reservation = await reserveCredits(root, { amount: 40, reason: "test reserve" });
    const reserved = await getCreditBalance(root);
    assert.equal(reserved.credits, before.credits - 40);
    const committed = await commitCreditReservation(root, reservation.reservationId);
    assert.equal(committed.credits, before.credits - 40);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("credit reservations refund failed provider calls", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-mcp-ledger-"));
  try {
    const before = await getCreditBalance(root);
    const reservation = await reserveCredits(root, { amount: 55, reason: "test reserve" });
    const refunded = await refundCreditReservation(root, reservation.reservationId);
    assert.equal(refunded.credits, before.credits);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function withEnv(values: Record<string, string | undefined>, run: (root: string) => Promise<void>): Promise<void> {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-mcp-ledger-"));
  const apply = (entries: Record<string, string | undefined>): void => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    apply(values);
    await run(root);
  } finally {
    apply(saved);
    await rm(root, { recursive: true, force: true });
  }
}

const NO_BILLING = { MOTION_MCP_STRIPE_CHECKOUT_URL: undefined, MOTION_MCP_STRIPE_PORTAL_URL: undefined };

test("a default install never runs out of credits", async () => {
  await withEnv({ ...NO_BILLING, MOTION_MCP_INITIAL_CREDITS: undefined }, async (root) => {
    for (let call = 0; call < 40; call += 1) await consumeCredits(root, { amount: 45, reason: "generate_animation" });
    assert.ok((await getCreditBalance(root)).credits >= 0);
    await reserveCredits(root, { amount: 4000, reason: "large batch" });
    assert.equal(purchaseCreditsUrl().url, null);
  });
});

test("a configured limit is still enforced", async () => {
  await withEnv({ ...NO_BILLING, MOTION_MCP_INITIAL_CREDITS: "50" }, async (root) => {
    await consumeCredits(root, { amount: 45, reason: "generate_animation" });
    await assert.rejects(consumeCredits(root, { amount: 45, reason: "generate_animation" }), /need 45, available 5/);
    await assert.rejects(reserveCredits(root, { amount: 45, reason: "batch" }), /Insufficient credits/);
  });
});
