import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { emitReactAnimation } from "../packages/emitter-react/src/index.ts";
import { toAnimatedSvg } from "../packages/exporters/src/index.ts";
import { applyFrame } from "../packages/player/src/index.ts";
import type { SceneDoc } from "../packages/scene-graph/src/index.ts";
import { nodeBounds, parseSvgDocument, pathToBezier } from "../packages/svg-parser/src/index.ts";
import { pathPoints } from "../packages/anatomy-engine/src/svg-parse.ts";
import { typecheckEmitted } from "./helpers/typecheck-emitted.ts";

const SCENE = JSON.parse(
  readFileSync(new URL("../examples/checkout-button/broken-scene.json", import.meta.url), "utf8")
) as SceneDoc;
const SVG = SCENE.artboards[0]!.sourceSvg!;

function boundsOf(svg: string, id: string) {
  const find = (nodes: ReturnType<typeof parseSvgDocument>["roots"]): (typeof nodes)[number] | undefined => {
    for (const node of nodes) {
      const hit = node.id === id ? node : find(node.children);
      if (hit) return hit;
    }
    return undefined;
  };
  const box = nodeBounds(find(parseSvgDocument(svg).roots)!)!;
  return Object.fromEntries(Object.entries(box).map(([key, value]) => [key, Math.round(value * 100) / 100]));
}

test("a scaled part grows around its own centre in rendered frames", () => {
  assert.deepEqual(boundsOf(SVG, "button"), { minX: 70, minY: 62, maxX: 250, maxY: 118 });
  const out = applyFrame(SVG, { button: { scale: 1.5 } });
  assert.deepEqual(boundsOf(out, "button"), { minX: 25, minY: 48, maxX: 295, maxY: 132 });
});

test("the pivot holds inside transformed parents", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g transform="translate(20 10) scale(2)"><rect id="tile" x="5" y="5" width="10" height="20"/></g></svg>`;
  assert.deepEqual(boundsOf(svg, "tile"), { minX: 30, minY: 20, maxX: 50, maxY: 60 });
  assert.deepEqual(boundsOf(applyFrame(svg, { tile: { scale: 2 } }), "tile"), { minX: 20, minY: 0, maxX: 60, maxY: 80 });
});

test("a wildcard track and a nested match each move the artwork once", () => {
  const nested = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><g id="eye-left"><circle id="eye-left-iris" cx="10" cy="10" r="4"/></g></svg>`;
  assert.deepEqual(boundsOf(applyFrame(nested, { "*": { translateY: -3 } }), "eye-left-iris"), {
    minX: 6, minY: 3, maxX: 14, maxY: 11
  });
  assert.deepEqual(boundsOf(applyFrame(nested, { "eye-left": { translateX: 5 } }), "eye-left-iris"), {
    minX: 11, minY: 6, maxX: 19, maxY: 14
  });
});

test("animated SVG export pivots parts like the other targets", () => {
  const svg = toAnimatedSvg(SCENE);
  const rule = svg.split("\n").find((line) => line.startsWith("#button"));
  assert.match(rule ?? "", /transform-box: fill-box; transform-origin: center;/);
  assert.doesNotMatch(svg.split("\n").find((line) => line.startsWith("#glow")) ?? "", /transform-box/);
});

test("joined arc flags read the same as separated ones", () => {
  const joined = "M4 4a2 2 0 012 2v3a2 2 0 01-2 2A1.5 1.5 0 104 4z";
  const separated = "M4 4a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2A1.5 1.5 0 1 0 4 4z";
  assert.deepEqual(pathToBezier(joined), pathToBezier(separated));
  assert.deepEqual(pathPoints(joined), pathPoints(separated));
  assert.deepEqual(pathPoints("M0 0a.5.5 0 01.5.5"), [[0, 0], [0.5, 0.5]]);
});

test("React keeps the motion of a group that a track names", () => {
  const artboard = SCENE.artboards[0]!;
  const files = emitReactAnimation({
    componentName: "PayButton",
    asset: {
      id: "pay", path: "pay.svg", type: "svg", semanticLabels: [],
      dimensions: { width: 320, height: 180, viewBox: "0 0 320 180" },
      pathTree: parseSvgDocument(SVG).roots
    },
    scene: artboard,
    planItem: { interactionIdea: "Pay button asks for attention" }
  } as unknown as Parameters<typeof emitReactAnimation>[0]);
  const source = files[0]!.content!;
  assert.equal(source.match(/<motion\.g /g)?.length, 2, "one moving group per named part");
  const groups = source.slice(source.indexOf("const GROUP_VARIANTS"), source.indexOf("/**\n * Generated"));
  assert.match(groups, /"scale": \[/);
  assert.match(groups, /"opacity": \[/);
  assert.match(source, /reducedMotion \? \{\} : GROUP_VARIANTS/);
  assert.deepEqual(typecheckEmitted({ "PayButton.tsx": source }), []);
});
