import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { REPO_ROOT } from "./helpers/emitter-fixtures.ts";
import { startMcpClient, type McpClient } from "./helpers/mcp-client.ts";
import { typecheckEmitted } from "./helpers/typecheck-emitted.ts";

/** A copy of an example app with no scripts, so apply never runs a package manager. */
async function withApp(example: string, run: (root: string, client: McpClient) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-e2e-"));
  const client = await startMcpClient(root, { MOTION_MCP_INITIAL_CREDITS: "5000" });
  try {
    await cp(path.join(REPO_ROOT, "examples", example), root, {
      recursive: true,
      filter: (source) => !source.includes("node_modules")
    });
    const manifest = path.join(root, "package.json");
    const parsed = JSON.parse(await readFile(manifest, "utf8")) as Record<string, unknown>;
    delete parsed.scripts;
    await writeFile(manifest, JSON.stringify(parsed), "utf8");
    await rm(path.join(root, "tsconfig.json"), { force: true });
    await run(root, client);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
}

/** Everything the user would call their project, plus generated code; not .motion-mcp bookkeeping. */
async function projectFiles(root: string): Promise<Record<string, string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .filter((file) => !file.startsWith(".motion-mcp/") || file.startsWith(".motion-mcp/generated/"))
    .sort();
  return Object.fromEntries(await Promise.all(files.map(async (file) => [file, await readFile(path.join(root, file), "utf8")])));
}

async function ok(client: McpClient, name: string, args?: Record<string, unknown>): Promise<any> {
  const { isError, data } = await client.call(name, args);
  assert.equal(isError, false, `${name}(${JSON.stringify(args)}) failed: ${isError ? data : ""}`);
  return data;
}

for (const { example, research } of [
  { example: "next-app", research: false },
  { example: "next-app", research: true },
  { example: "expo-app", research: false },
  { example: "expo-app", research: true }
]) {
  test(`scan → plan → generate → review → repair → preview → apply on ${example}${research ? " after research" : ""}`, () =>
    withApp(example, async (root, client) => {
      const before = await projectFiles(root);

      await ok(client, "scan_codebase");
      await ok(client, "scan_assets");
      if (research) await ok(client, "research_state_machine_experience");
      const { plan } = await ok(client, "plan_microinteractions", { brief: "make the main button feel great" });
      assert.ok(plan.length > 0);

      const diffs = [];
      for (const { componentId, file } of plan) {
        const diff = await ok(client, "generate_animation", { componentId });
        diffs.push(diff);

        const again = await ok(client, "generate_animation", { componentId });
        assert.equal(again.diffId, diff.diffId, "an identical call names the staged diff");
        assert.equal(again.alreadyStaged, true);
        assert.equal(again.creditsConsumed, 0);

        const review = await ok(client, "review_animation", { diffId: diff.diffId });
        assert.equal(review.ok, true, `${file}: ${review.summary} ${JSON.stringify(review.checks)}`);
        assert.equal(review.nextTool, "apply_motion_diff");
        const repair = await ok(client, "auto_repair", { diffId: diff.diffId });
        assert.equal(repair.ok, true);

        const preview = await ok(client, "preview_animation", { diffId: diff.diffId });
        assert.ok(preview.snapshotImageBase64.length > 100, `${file} has a snapshot`);
        if (!file.endsWith(".svg")) {
          assert.match(review.note, /placeholder/, "a placeholder render must say so");
          assert.match(preview.snapshotNote, /placeholder/);
        }
      }
      assert.deepEqual(await projectFiles(root), before, "nothing is written before apply");

      const staged = new Set(diffs.flatMap((diff) => diff.files.map((change: { path: string }) => change.path)));
      assert.equal(staged.size, plan.length, "every component gets its own file");
      for (const diff of diffs) {
        const applied = await ok(client, "apply_motion_diff", { diffId: diff.diffId });
        assert.equal(applied.success, true);
      }
      const after = await projectFiles(root);
      assert.deepEqual(Object.keys(after).filter((file) => !(file in before)).sort(), [...staged].sort());
      assert.deepEqual(typecheckEmitted(Object.fromEntries([...staged].map((file) => [file, after[file]!]))), []);

      // Generated code is not itself a motion opportunity.
      await ok(client, "scan_codebase");
      const replanned = await ok(client, "plan_microinteractions");
      assert.deepEqual(replanned.plan.map((item: { file: string }) => item.file).sort(), plan.map((item: { file: string }) => item.file).sort());
    }));
}

test("patchIntoSource stages a reviewable edit and refuses to overwrite newer work", () =>
  withApp("next-app", async (root, client) => {
    await ok(client, "scan_codebase");
    await ok(client, "scan_assets");
    const { plan } = await ok(client, "plan_microinteractions");
    const page = plan.find((item: { file: string }) => item.file === "app/page.tsx");
    const logo = plan.find((item: { file: string }) => item.file.endsWith(".svg"));
    const source = path.join(root, "app/page.tsx");
    const original = await readFile(source, "utf8");
    const options = { patchIntoSource: true, usageAnchor: `<button type="button">Start today</button>`, intensity: "hero" };

    const diff = await ok(client, "generate_animation", { componentId: page.componentId, options });
    assert.deepEqual(diff.files.map((file: { path: string }) => file.path), [".motion-mcp/generated/react/MotionPage.tsx", "app/page.tsx"]);
    const hunk = diff.unifiedDiff.slice(diff.unifiedDiff.indexOf("--- a/app/page.tsx"));
    const added = hunk.split("\n").filter((line: string) => /^\+(?!\+\+)/.test(line));
    assert.deepEqual(added.map((line: string) => line.slice(1).trim().replace(/\s+/g, " ")), [
      `import { MotionPage } from "../.motion-mcp/generated/react/MotionPage";`,
      "<MotionPage />"
    ]);
    assert.doesNotMatch(hunk, /^-(?!--)/m, "the patch removes nothing");
    assert.ok(diff.notes.some((note: string) => /options\.intensity did not change/.test(note)));
    assert.equal(await readFile(source, "utf8"), original);

    await writeFile(source, `${original}// edited meanwhile\n`, "utf8");
    const stale = await client.call("apply_motion_diff", { diffId: diff.diffId });
    assert.equal(stale.isError, true);
    assert.match(stale.data, /changed after this diff was staged/);
    assert.deepEqual(Object.keys(await projectFiles(root)).filter((file) => file.startsWith(".motion-mcp")), []);

    await writeFile(source, original, "utf8");
    await ok(client, "apply_motion_diff", { diffId: diff.diffId });
    assert.match(await readFile(source, "utf8"), /<button type="button">Start today<\/button>\n\s+<MotionPage\s+\/>/);

    // An SVG has no import section to patch; the artwork must stay artwork.
    const svg = await ok(client, "generate_animation", { componentId: logo.componentId, options: { patchIntoSource: true } });
    assert.equal(svg.files.length, 1);
    assert.match(svg.notes.join(" "), /not a component source file/);
  }));

test("bound app state reaches the generated component with and without research", () =>
  withApp("next-app", async (_root, client) => {
    await ok(client, "scan_codebase");
    await ok(client, "scan_assets");
    const { plan } = await ok(client, "plan_microinteractions");
    for (const research of [false, true]) {
      if (research) await ok(client, "research_state_machine_experience");
      for (const { componentId, file } of plan) {
        await ok(client, "bind_motion_to_state", { componentId, property: "hasError" });
        const diff = await ok(client, "generate_animation", { componentId });
        const code = diff.files[0].content as string;
        assert.equal(code.match(/hasError\?: boolean;/g)?.length, 1, `${file}: one prop`);
        assert.match(code, /if \(data\.hasError\) \{ send\("error"\); return; \}/);
        assert.match(code, /"\*": \{[^}]*"error": "error/, `${file}: the event has somewhere to go`);
        assert.deepEqual(typecheckEmitted({ [diff.files[0].path]: code }), []);
      }
    }
  }));

test("tools that need artwork say so instead of exporting a placeholder", () =>
  withApp("next-app", async (_root, client) => {
    await ok(client, "scan_codebase");
    const { plan } = await ok(client, "plan_microinteractions");
    const page = plan.find((item: { file: string }) => item.file === "app/page.tsx");
    for (const tool of ["export_asset", "verify_cross_runtime"]) {
      const refused = await client.call(tool, { componentId: page.componentId });
      assert.equal(refused.isError, true);
      assert.match(refused.data, /code component, so there is no artwork to export/);
    }
    const unknown = await client.call("review_animation", { componentId: "component_nope" });
    assert.match(unknown.data, /Run scan_codebase, scan_assets, or plan_microinteractions first/);
  }));

test("a staged asset can be animated and reviewed before it is applied", () =>
  withApp("next-app", async (root, client) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g id="badge"><circle id="ring" cx="12" cy="12" r="10" fill="#5B7CFA"/><path id="tick" d="M7 12l3 3 7-7" stroke="#fff" fill="none"/></g></svg>`;
    const ingested = await ok(client, "ingest_svg_asset", { svg });
    assert.equal((await ok(client, "ingest_svg_asset", { svg })).diffId, ingested.diffId, "same SVG, same staged asset");
    const diff = await ok(client, ingested.nextTool, { componentId: ingested.asset.id });
    const review = await ok(client, "review_animation", { diffId: diff.diffId });
    assert.equal(review.ok, true);
    assert.equal(Object.keys(await projectFiles(root)).some((file) => file.startsWith(".motion-mcp")), false);
  }));

test("an imported Figma scene is what later tools play", () =>
  withApp("next-app", async (_root, client) => {
    const rect = (x: number) => ({ id: "box", name: "Box", kind: "rect", x, y: 10, width: 40, height: 30, fill: "#7C3AED" });
    const snapshot = {
      version: 1,
      source: "figma-plugin",
      file: "Card",
      frames: [
        { id: "a", name: "Default", width: 120, height: 60, elements: [rect(5)] },
        { id: "b", name: "Hover", width: 120, height: 60, elements: [rect(60)] }
      ],
      connections: [{ fromFrameId: "a", toFrameId: "b", trigger: "ON_HOVER", animationType: "SMART_ANIMATE", durationMs: 240, easing: "GENTLE" }]
    };
    const imported = await ok(client, "import_figma_scene", { snapshot, name: "card" });
    assert.equal((await ok(client, "import_figma_scene", { snapshot, name: "card" })).diffId, imported.diffId);
    const capture = await ok(client, "capture_gif", { componentId: imported.assetId });
    assert.ok(capture.frames > 0);
    const diff = await ok(client, "generate_animation", { componentId: imported.assetId });
    assert.match(diff.files[0].content, /<motion\.rect /, "the artwork itself is generated, not an empty wrapper");
    assert.match(diff.files[0].content, /type MotionState = "default" \| "hover"/);
    assert.deepEqual(typecheckEmitted({ [diff.files[0].path]: diff.files[0].content }), []);
  }));

test("staged scenes can be reviewed and repaired by path", () =>
  withApp("next-app", async (_root, client) => {
    const generated = await ok(client, "generate_motion_from_prompt", {
      prompt: "nervous fast shake loop",
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle id="dot" cx="12" cy="12" r="8" fill="#000"/></svg>`
    });
    const review = await ok(client, generated.nextTool, { scenePath: generated.stagedScenePath });
    assert.match(review.stateReviewed, /shake/);
    assert.equal((await ok(client, "auto_repair", { scenePath: generated.stagedScenePath })).ok, review.score === 100);
    const outside = await client.call("review_animation", { scenePath: "package.json" });
    assert.match(outside.data, /must be a staged SceneDoc under \.motion-mcp/);
  }));

test("diffs without one reviewable component say what to do instead", () =>
  withApp("next-app", async (_root, client) => {
    await ok(client, "scan_assets");
    const sweep = await ok(client, "animate_app_life");
    assert.equal((await ok(client, "animate_app_life")).diffId, sweep.diffId);
    const review = await client.call("review_animation", { diffId: sweep.diffId });
    assert.match(review.data, new RegExp(`once per componentId: ${sweep.components[0].componentId}`));
    assert.equal((await ok(client, "review_animation", { componentId: sweep.components[0].componentId })).ok, true);

    const rigged = await ok(client, "apply_3d_motion_to_asset", { assetPath: "public/models/hero.glb", framework: "r3f" });
    const unity = await ok(client, "apply_3d_motion_to_asset", { assetPath: "public/models/hero.glb", framework: "unity" });
    assert.notEqual(rigged.diffId, unity.diffId, "one framework must not replace the other's staged diff");
    assert.match((await client.call("review_animation", { diffId: rigged.diffId })).data, /no headless renderer/);
  }));

test("import_fbx_animation never claims an import it did not do", () =>
  withApp("next-app", async (root, client) => {
    assert.equal((await client.call("import_fbx_animation", { filePath: "missing.fbx" })).isError, true);
    await writeFile(path.join(root, "clip.fbx"), "; FBX 7.4.0 project file\n", "utf8");
    const receipt = await ok(client, "import_fbx_animation", { filePath: "clip.fbx" });
    assert.equal(receipt.ok, false);
    assert.equal(receipt.status, "unsupported");
    assert.equal(receipt.container, "ASCII FBX");
  }));

test("generate_animation names the packages the project still needs", () =>
  withApp("next-app", async (root, client) => {
    const animate = async (): Promise<{ notes?: string[] }> => {
      await ok(client, "scan_codebase");
      const { plan } = await ok(client, "plan_microinteractions");
      return ok(client, "generate_animation", { componentId: plan[0].componentId });
    };
    assert.equal((await animate()).notes, undefined);
    await writeFile(path.join(root, "package.json"), JSON.stringify({ dependencies: { next: "15", react: "19" } }), "utf8");
    assert.match((await animate()).notes!.join(" "), /does not list framer-motion/);
  }));
