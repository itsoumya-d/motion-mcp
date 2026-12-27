import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { emitReactAnimation } from "../packages/emitter-react/src/index.ts";
import { emitReactNativeAnimation } from "../packages/emitter-react-native/src/index.ts";
import {
  collapseToWrapperScene,
  compileAmbientLifeScene,
  componentStateModel,
  focusStateMachine,
  gestureScore,
  sampleSceneTrack,
  validateSceneDoc
} from "../packages/scene-graph/src/index.ts";
import type { SceneArtboard } from "../packages/scene-graph/src/index.ts";
import { generatedComponentName } from "../packages/shared-types/src/index.ts";
import { EDITOR_SVG, LOGO_SVG, planItemFor, researchedScene, svgAsset } from "./helpers/emitter-fixtures.ts";

interface PropertyTransition {
  duration: number;
  delay?: number;
  repeat?: number;
  repeatDelay?: number;
  times: number[];
  ease: string | string[];
}
type Variant = Record<string, unknown> & { transition?: Record<string, PropertyTransition> };

/** Runs the generated module's top level and returns the tables it declares. */
function tablesOf(source: string): Record<string, any> {
  const names = ["CONTAINER_VARIANTS", "PART_VARIANTS", "REDUCED_VARIANTS", "SCENE_TRANSITIONS"].filter((name) =>
    source.includes(`const ${name}`)
  );
  const { outputText } = ts.transpileModule(`${source}\nexport { ${names.join(", ")} };`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  });
  const module = { exports: {} as Record<string, any> };
  new Function("module", "exports", "require", outputText)(module, module.exports, () => ({}));
  return module.exports;
}

function follow(table: Record<string, Record<string, string>>, from: string, ...events: string[]): string {
  return events.reduce((state, event) => table[state]?.[event] ?? table["*"]?.[event] ?? state, from);
}

function wrapperFor(scene: SceneArtboard): string {
  return emitReactAnimation({ planItem: planItemFor("app/page.tsx"), options: {}, scene })[0]!.content;
}

const interactivePage = async (): Promise<SceneArtboard> =>
  focusStateMachine(await researchedScene("next-app", "app/page.tsx"), gestureScore);

test("each animated property keeps its own key times", () => {
  const scene = compileAmbientLifeScene({ artboardId: "a", name: "a", parts: ["*"] });
  const clip = scene.clips["clip-state-hover"]!;
  clip.tracks = [
    { targetPart: "*", property: "scale", keys: [{ t: 0, value: 1 }, { t: 300, value: 1.1, easing: "easeOut" }] },
    {
      targetPart: "*",
      property: "opacity",
      keys: [{ t: 100, value: 0 }, { t: 150, value: 0.5 }, { t: 300, value: 1, easing: "easeIn" }]
    }
  ];
  const hover = tablesOf(wrapperFor(scene)).CONTAINER_VARIANTS.hoverlift as Variant;
  assert.deepEqual(hover.scale, [1, 1.1]);
  assert.deepEqual(hover.transition!.scale, { duration: 0.3, times: [0, 1], ease: "easeOut" });
  assert.deepEqual(hover.opacity, [0, 0.5, 1]);
  assert.deepEqual(hover.transition!.opacity, {
    duration: 0.2,
    delay: 0.1,
    times: [0, 0.25, 1],
    ease: ["linear", "easeIn"]
  });
});

test("keyframe timing is valid for every variant of a staggered scene", () => {
  const parts = Array.from({ length: 12 }, (_, index) => `part-${index}`);
  const scene = compileAmbientLifeScene({ artboardId: "a", name: "a", parts, capabilities: ["blink", "wobble", "sparkle"] });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9">${parts.map((id) => `<path id="${id}" d="M0 0L1 1"/>`).join("")}</svg>`;
  const [file] = emitReactAnimation({ planItem: planItemFor("a.svg"), asset: svgAsset("a.svg", svg), options: {}, scene });
  let checked = 0;
  for (const part of tablesOf(file!.content).PART_VARIANTS as Array<Record<string, Variant>>) {
    for (const variant of Object.values(part)) {
      for (const [property, timing] of Object.entries(variant.transition ?? {})) {
        const values = variant[property] as unknown[];
        assert.equal(timing.times.length, values.length, `${property}: one time per keyframe`);
        assert.equal(timing.times[0], 0);
        assert.equal(timing.times.at(-1), 1);
        assert.deepEqual(timing.times, [...timing.times].sort((a, b) => a - b));
        if (Array.isArray(timing.ease)) assert.equal(timing.ease.length, values.length - 1);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 50, `checked ${checked} property timings`);
});

test("a looping idle state repeats and starts on mount", () => {
  const scene = compileAmbientLifeScene({ artboardId: "a", name: "a", parts: ["*"] });
  const source = wrapperFor(scene);
  const idle = tablesOf(source).CONTAINER_VARIANTS.idlebreathe as Variant;
  assert.equal(idle.transition!.scale!.repeat, Infinity);
  assert.doesNotMatch(source, /initial=\{false\}/, "initial={false} would freeze the loop until the first state change");
});

test("reduced motion swaps in variants that only set visibility", () => {
  const source = wrapperFor(compileAmbientLifeScene({ artboardId: "a", name: "a", parts: ["*"] }));
  for (const variant of Object.values(tablesOf(source).REDUCED_VARIANTS as Record<string, Variant>)) {
    assert.deepEqual(Object.keys(variant), ["opacity"]);
  }
  assert.match(source, /variants=\{reducedMotion \? REDUCED_VARIANTS : CONTAINER_VARIANTS\}/);
});

test("a researched page scene moves its wrapper and never strands it", async () => {
  const scene = await interactivePage();
  const { CONTAINER_VARIANTS, SCENE_TRANSITIONS } = tablesOf(wrapperFor(scene));
  assert.ok((CONTAINER_VARIANTS.hover as Variant).y, "hover lifts the wrapper");
  assert.ok((CONTAINER_VARIANTS.pressed as Variant).scale, "press squashes the wrapper");

  assert.equal(follow(SCENE_TRANSITIONS, "idle", "pointerEnter"), "hover");
  assert.equal(follow(SCENE_TRANSITIONS, "idle", "pointerEnter", "pressIn"), "pressed");
  assert.equal(follow(SCENE_TRANSITIONS, "idle", "pointerEnter", "pressIn", "pressOut", "pointerLeave"), "idle");
  assert.equal(follow(SCENE_TRANSITIONS, "idle", "pressIn", "pointerLeave"), "idle");
  // Bound app state must land from anywhere and stay until the app clears it.
  assert.equal(follow(SCENE_TRANSITIONS, "idle", "error"), "error");
  assert.equal(follow(SCENE_TRANSITIONS, "hover", "error", "pointerLeave"), "error");
  assert.equal(follow(SCENE_TRANSITIONS, "error", "reset"), "idle");
  assert.equal(follow(SCENE_TRANSITIONS, "idle", "activate"), "loading");
});

test("ambient press and release drive the gestures runtimes report", () => {
  const scene = compileAmbientLifeScene({ artboardId: "a", name: "a", parts: ["*"] });
  const mouse = componentStateModel(scene)!.transitions;
  assert.equal(follow(mouse, "idlebreathe", "pressIn"), "presssquash");
  assert.equal(follow(mouse, "idlebreathe", "pointerEnter", "pressIn", "pressOut"), "idlebreathe");
});

test("on touch a press settles without ever seeing pointerLeave", async () => {
  const touch = componentStateModel(await interactivePage(), { hover: false })!;
  assert.equal(follow(touch.transitions, "idle", "pressIn", "pressOut"), "idle");
});

test("edges the scene defines win over any-state edges and fallbacks", () => {
  const scene = compileAmbientLifeScene({ artboardId: "a", name: "a", parts: ["*"], capabilities: ["wobble", "sparkle"] });
  const machine = scene.stateMachines[0]!;
  machine.transitions.push(
    { ...machine.transitions[0]!, transitionId: "x", fromStateId: "*", event: "pointerEnter", toStateId: "state-error" },
    { ...machine.transitions[0]!, transitionId: "y", fromStateId: "state-hover", event: "reset", toStateId: "state-press" }
  );
  const { transitions } = componentStateModel(scene)!;
  assert.equal(follow(transitions, "idlebreathe", "pointerEnter"), "hoverlift");
  assert.equal(follow(transitions, "successpop", "pointerEnter"), "errorshake");
  assert.equal(follow(transitions, "hoverlift", "reset"), "presssquash");
});

test("collapsing a scene to its wrapper is idempotent and drops stagger", async () => {
  const once = collapseToWrapperScene(await interactivePage());
  assert.deepEqual(collapseToWrapperScene(once), once);
  for (const clip of Object.values(once.clips)) {
    assert.ok(clip.tracks.length > 0, `${clip.name} still animates`);
    for (const track of clip.tracks) {
      assert.equal(track.targetPart, "*");
      assert.equal(track.keys[0]!.t, 0, `${clip.name}.${track.property} starts with the clip`);
    }
  }
});

test("svg output keeps inherited paint, group transforms, translucency, and every shape", () => {
  const [file] = emitReactAnimation({ planItem: planItemFor("x.svg"), asset: svgAsset("x.svg", EDITOR_SVG), options: {} });
  const code = file!.content;
  assert.match(code, /<g transform="matrix\(2 0 0 2 10 5\)" opacity=\{0\.5\}><motion\.path d="M0 0\s+L10 10\s+L20 0"/);
  assert.match(code, /<motion\.path [^>]*strokeLinejoin="round"[^>]*fill="#ff0000"[^>]*strokeLinecap="round"/);
  assert.match(code, /<motion\.rect [^>]*fill="#123456"/, "class styles are resolved");
  assert.equal(code.match(/<(motion\.)?line /g)?.length, 30, "shapes past the animation cap are still drawn");
  assert.match(code, /Differs from the source SVG: .*<text> element not drawn; 1 gradient or pattern paint drawn as currentColor/);
  assert.doesNotMatch(code, /style="|onclick|nodetypes/i);

  const [logo] = emitReactAnimation({ planItem: planItemFor("logo.svg"), asset: svgAsset("logo.svg", LOGO_SVG), options: {} });
  assert.match(logo!.content, /<motion\.circle [^>]*fill="none"/, "fill=none on the root still applies");
  assert.doesNotMatch(logo!.content, /Differs from the source SVG/);
});

test("react-native artwork is fully drawn at rest", () => {
  const nativeFor = (d: string): string => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 900"><path d="${d}"/></svg>`;
    return emitReactNativeAnimation({ planItem: planItemFor("a.svg", "expo"), asset: svgAsset("a.svg", svg), options: {} })[0]!.content;
  };
  const code = nativeFor("M0 0H300V400h-300z m10 10 l30 40");
  assert.match(code, /const draw = useSharedValue\(1\);/, "1 is fully drawn; 0 would hide the icon until it is pressed");
  assert.match(code, /const DASH = 1450;/, "one dash spans the whole path: 300+400+300+400, then 50");
  assert.match(nativeFor("M0 0C0 100 100 100 100 0"), /const DASH = 300;/, "curves are bounded by their control polygon");
  assert.match(code, /strokeDasharray=\{DASH\}/);
});

test("generated names stay unique when routes share a file name", () => {
  const files = ["app/page.tsx", "app/settings/page.tsx", "app/(shop)/cart/page.tsx", "components/Heart.tsx", "components/heart.svg"];
  assert.equal(generatedComponentName("app/page.tsx"), "MotionPage");
  const names = files.map((file) => generatedComponentName(file, files));
  assert.deepEqual(names, [
    "MotionAppPage",
    "MotionSettingsPage",
    "MotionCartPage",
    "MotionComponentsHeartTsx",
    "MotionComponentsHeartSvg"
  ]);
  assert.equal(generatedComponentName("ロゴ.svg"), "MotionGenerated");
});

test("sampleSceneTrack requires sorted keys, and validateSceneDoc is what enforces it", () => {
  // Deliberate: sorting here would make a broken scene preview fine and then
  // ship broken through the exporters. The critic reports it, auto_repair sorts.
  const scene = compileAmbientLifeScene({ artboardId: "a", name: "a", parts: ["*"] });
  const track = scene.clips["clip-state-idle"]!.tracks[0]!;
  assert.equal(sampleSceneTrack(track, 1700), 1.012);
  track.keys.reverse();
  const doc = { formatVersion: 1 as const, sceneId: "s", name: "s", createdAt: "", artboards: [scene] };
  assert.ok(validateSceneDoc(doc).errors.some((error) => error.includes("keys are not sorted")));
});
