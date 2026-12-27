import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { emitReactAnimation } from "../packages/emitter-react/src/index.ts";
import { toUnifiedDiff } from "../packages/mcp-server/src/internals.ts";
import { interactionTemplateScene, loadSceneForAsset, resolveScene } from "../packages/mcp-server/src/scene-source.ts";
import { sampleSceneTrack, validateSceneDoc } from "../packages/scene-graph/src/index.ts";
import { ensureImport, syntaxErrors } from "../packages/ast-patcher/src/index.ts";
import { LOGO_SVG, planItemFor } from "./helpers/emitter-fixtures.ts";

/** Renders the generated wrapper once with stand-ins for React and framer-motion, and returns its motion props. */
function renderWrapper(source: string, name: string): Record<string, any> {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  });
  const modules: Record<string, unknown> = {
    react: {
      useState: (initial: unknown) => [initial, () => {}],
      useCallback: (callback: unknown) => callback,
      useEffect: () => {}
    },
    "react/jsx-runtime": { jsx: (_type: unknown, props: unknown) => props },
    "framer-motion": { motion: {}, useReducedMotion: () => false }
  };
  const module = { exports: {} as Record<string, any> };
  new Function("module", "exports", "require", outputText)(module, module.exports, (id: string) => modules[id]);
  return module.exports[name]({ children: null });
}

test("the reviewed interaction template is the one generate_animation emits", () => {
  const planItem = planItemFor("app/page.tsx");
  const [file] = emitReactAnimation({ planItem, options: {} });
  const { variants } = renderWrapper(file!.content, "MotionPage");
  const scene = interactionTemplateScene(planItem);
  const doc = { formatVersion: 1 as const, sceneId: "s", name: "s", createdAt: "", artboards: [scene] };
  assert.deepEqual(validateSceneDoc(doc), { ok: true, errors: [] });

  const properties: Record<string, string> = { translateX: "x", translateY: "y", scale: "scale", opacity: "opacity" };
  assert.deepEqual(Object.values(scene.clips).map((clip) => clip.name).sort(), Object.keys(variants).sort());
  for (const clip of Object.values(scene.clips)) {
    const { filter: _shadow, ...emitted } = variants[clip.name] as Record<string, unknown>;
    assert.deepEqual(clip.tracks.map((track) => properties[track.property]).sort(), Object.keys(emitted).sort(), clip.name);
    for (const track of clip.tracks) {
      const target = emitted[properties[track.property]!];
      if (Array.isArray(target)) assert.deepEqual(track.keys.map((key) => key.value), target, `${clip.name}.${track.property}`);
      else assert.equal(sampleSceneTrack(track, clip.durationMs), target, `${clip.name}.${track.property}`);
    }
  }
});

test("artwork that no researched layer names falls back to its own ambient scene", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-scene-source-"));
  try {
    await mkdir(path.join(root, ".motion-mcp"), { recursive: true });
    await writeFile(path.join(root, "logo.svg"), LOGO_SVG, "utf8");
    const { scanAssets } = await import("../packages/asset-indexer/src/index.ts");
    const { assets } = await scanAssets(root);
    const id = assets[0]!.id;
    await assert.rejects(() => loadSceneForAsset(root, id), /research_state_machine_experience first/);
    await writeFile(
      path.join(root, ".motion-mcp", "state-machine-experience.json"),
      JSON.stringify({
        pages: [
          {
            pageId: "p",
            file: "app/page.tsx",
            name: "P",
            restraintRules: [],
            bindings: [],
            listeners: [],
            transitions: [],
            codegen: { readyForCodegen: true },
            layers: [
              {
                layerId: "l",
                name: "Pricing",
                order: 0,
                ownedParts: ["pricing-card"],
                initialStateId: "s",
                states: [{ stateId: "s", name: "Idle", kind: "single", controlledParts: ["pricing-card"] }]
              }
            ]
          }
        ]
      }),
      "utf8"
    );
    const scene = await loadSceneForAsset(root, id);
    assert.match(scene.note!, /ambient scene/);
    const parts = new Set(Object.values(scene.doc.artboards[0]!.clips).flatMap((clip) => clip.tracks.map((track) => track.targetPart)));
    assert.ok(parts.has("outer-orbit"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("components are reviewed on a placeholder that is labelled as one", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-scene-source-"));
  try {
    await mkdir(path.join(root, ".motion-mcp"), { recursive: true });
    await writeFile(path.join(root, ".motion-mcp", "plan.json"), JSON.stringify({ plan: [planItemFor("components/Hero.tsx")] }), "utf8");
    const scene = await resolveScene(root, "component_fixture");
    assert.equal(scene.surface, "placeholder");
    assert.equal(scene.defaultState, "hover", "the resting state holds still, so look at the first one that moves");
    assert.match(scene.note!, /components\/Hero\.tsx is code, not artwork/);
    await assert.rejects(() => resolveScene(root, "component_unknown"), /No indexed SVG asset, plan item, or scanned component/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("unified diffs show edits as edits", () => {
  const previousContent = ["a", "b", "c", "d", "e", "f", "g", "h"].join("\n") + "\n";
  const content = ["a", "b", "import x", "c", "d", "<X />", "e", "f", "g", "h"].join("\n") + "\n";
  assert.equal(
    toUnifiedDiff([{ path: "app/page.tsx", mode: "replace", content, previousContent }]),
    [
      "--- a/app/page.tsx",
      "+++ b/app/page.tsx",
      "@@ -1,7 +1,9 @@",
      " a",
      " b",
      "+import x",
      " c",
      " d",
      "+<X />",
      " e",
      " f",
      " g"
    ].join("\n")
  );
  assert.equal(toUnifiedDiff([{ path: "x.ts", mode: "create", content: "one\ntwo\n" }]), "--- /dev/null\n+++ b/x.ts\n@@ -0,0 +1,2 @@\n+one\n+two");
});

test("an added import keeps directives first and quotes the path", () => {
  const patched = ensureImport(`"use client";\n\nexport default function Page() { return null; }\n`, "../x", ["X"]);
  assert.ok(patched.content.startsWith(`"use client";\nimport { X } from "../x";\n`), patched.content);
  assert.deepEqual(syntaxErrors(patched.content), []);
  const bare = ensureImport("export const a = 1;\n", "../x", ["X"]);
  assert.equal(bare.content, `import { X } from "../x";\nexport const a = 1;\n`);
});
