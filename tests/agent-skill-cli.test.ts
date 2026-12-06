import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL_PATH = path.join(ROOT, "skills", "motion-mcp-cli", "SKILL.md");
const BROKEN_SCENE = path.join(ROOT, "examples", "verify-loop", "broken-scene.json");

test("skill structure: numbered pnpm steps exist in package.json and stop for approval", () => {
  const skill = readFileSync(SKILL_PATH, "utf8");
  assert.match(skill, /^---\nname: motion-mcp-cli\n/);

  const numbered = [...skill.matchAll(/^\d+\.\s/gm)];
  assert.ok(numbered.length >= 5, `expected >=5 numbered steps, found ${numbered.length}`);

  const scripts = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts as Record<string, string>;
  const commands = [...new Set([...skill.matchAll(/`pnpm ([a-z][a-z0-9:.-]*)/g)].map((m) => m[1]))];
  assert.ok(commands.length >= 5, `expected >=5 pnpm commands, found ${commands.join(", ")}`);
  for (const command of commands) {
    if (command === "install") continue; // pnpm builtin, also used verbatim in ci.yml
    assert.ok(scripts[command], `skill command "pnpm ${command}" has no package.json script`);
  }

  assert.match(skill, /stop for approval/i);
  assert.match(skill, /examples\/verify-loop\/broken-scene\.json/);
  assert.ok(existsSync(BROKEN_SCENE), "broken-scene fixture referenced by the skill is missing");
});

test("skill demo command runs end to end in memory", () => {
  const result = spawnSync("pnpm", ["demo:patch-review"], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Motion MCP: local patch-review demo/);
  assert.match(result.stdout, /BEFORE/);
});

test("skill critic command runs on a fixture copy and leaves the repo fixture untouched", () => {
  const before = readFileSync(BROKEN_SCENE);
  const tmp = mkdtempSync(path.join(tmpdir(), "motion-mcp-skill-"));
  const sceneCopy = path.join(tmp, "scene.json");
  const reportPath = path.join(tmp, "report.json");
  copyFileSync(BROKEN_SCENE, sceneCopy);

  const result = spawnSync("pnpm", ["critic", sceneCopy, "--skip-render", "--out", reportPath], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /attempt 1: score 34/);
  assert.match(result.stdout, /attempt 2: score 100/);
  assert.match(result.stdout, /PASS/);

  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { ok: boolean };
  assert.equal(report.ok, true);
  assert.ok(existsSync(path.join(tmp, "scene.repaired.json")), "repaired sibling should be written next to the copy");
  assert.deepEqual(readFileSync(BROKEN_SCENE), before, "repo fixture must not be mutated by the critic run");
});
