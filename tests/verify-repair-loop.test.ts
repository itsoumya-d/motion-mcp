import assert from "node:assert/strict";
import test from "node:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runRepairLoop, loadRubric, DEFAULT_RUBRIC } from "../packages/critic/src/index.ts";
import type { SceneDoc } from "../packages/scene-graph/src/index.ts";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const FIXTURE_PATH = path.join(REPO_ROOT, "examples", "verify-loop", "broken-scene.json");

async function loadFixture(): Promise<SceneDoc> {
  return JSON.parse(await fs.readFile(FIXTURE_PATH, "utf8")) as SceneDoc;
}

test("runRepairLoop records each attempt round in a jsonl ledger file", async () => {
  const broken = await loadFixture();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "motion-ledger-"));
  const ledgerPath = path.join(tmpDir, "audit.jsonl");

  const result = await runRepairLoop(broken, {
    maxAttempts: 3,
    judge: false,
    skipRender: true,
    ledgerPath
  });

  assert.ok(result.attempts.length >= 2, "should run multiple repair attempts");
  const ledgerContent = await fs.readFile(ledgerPath, "utf8");
  const lines = ledgerContent.trim().split("\n");
  assert.equal(lines.length, result.attempts.length, "ledger should have one line per attempt");

  for (const line of lines) {
    const entry = JSON.parse(line);
    assert.ok(typeof entry.attempt === "number");
    assert.ok(typeof entry.score === "number");
    assert.ok(typeof entry.ok === "boolean");
    assert.ok(Array.isArray(entry.fixesApplied));
  }

  await fs.rm(tmpDir, { recursive: true, force: true });
});

test("loadRubric automatically resolves root rubric.json", async () => {
  const rootRubric = await loadRubric(REPO_ROOT);
  assert.equal(rootRubric.version, 1);
  assert.equal(rootRubric.scoring.passThreshold, 100);
  assert.ok(rootRubric.checks["clip-exists"]?.enabled);
});

test("runRepairLoop with unfixable missing clip preserves non-mechanical fault and reports error", async () => {
  const broken = await loadFixture();
  // Force a non-mechanical failure: remove clips completely
  broken.artboards[0]!.clips = {};

  const result = await runRepairLoop(broken, {
    maxAttempts: 3,
    judge: false,
    skipRender: true
  });

  assert.equal(result.ok, false);
  assert.ok(result.finalReport.score < 100);
  assert.ok(
    result.finalReport.checks.some(
      (c) => c.id === "clip-exists" && c.severity === "fail"
    ),
    "non-mechanical missing clip must be reported, never guessed"
  );
});

test("runRepairLoop handles empty artboard gracefully without throwing unhandled rejection", async () => {
  const emptyDoc: SceneDoc = {
    version: 1,
    artboards: []
  };

  const result = await runRepairLoop(emptyDoc, {
    maxAttempts: 2,
    judge: false,
    skipRender: true
  });

  assert.equal(result.ok, false);
  assert.equal(result.docChanged, false);
});

test("runRepairLoop honors custom maxAttempts limit and halts at boundary", async () => {
  const broken = await loadFixture();
  const result = await runRepairLoop(broken, {
    maxAttempts: 1,
    judge: false,
    skipRender: true
  });

  assert.equal(result.attempts.length, 1);
});

test("runRepairLoop verifies rubric passThreshold condition strictly", async () => {
  const broken = await loadFixture();
  const strictRubric = structuredClone(DEFAULT_RUBRIC);
  strictRubric.scoring.passThreshold = 100;

  const result = await runRepairLoop(broken, {
    rubric: strictRubric,
    maxAttempts: 3,
    judge: false,
    skipRender: true
  });

  if (result.ok) {
    assert.equal(result.finalReport.score, 100);
  }
});
