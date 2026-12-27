import { readFileSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compileAmbientLifeScene, compileExperienceToScene } from "../../packages/scene-graph/src/index.ts";
import type { SceneArtboard } from "../../packages/scene-graph/src/index.ts";
import type {
  AssetInfo,
  FrameworkKind,
  GenerateAnimationOptions,
  MotionPlanItem
} from "../../packages/shared-types/src/index.ts";
import { researchStateMachineExperience } from "../../packages/state-machine-researcher/src/index.ts";
import { parseSvgDocument } from "../../packages/svg-parser/src/index.ts";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

export interface EmitterFixture {
  name: string;
  input: {
    planItem: MotionPlanItem;
    asset?: AssetInfo;
    options: GenerateAnimationOptions;
    scene?: SceneArtboard;
  };
}

export function planItemFor(file: string, framework: FrameworkKind = "next", interactionIdea = `Animate ${file}.`): MotionPlanItem {
  return {
    componentId: "component_fixture",
    file,
    framework,
    runtime: ["framer-motion"],
    interactionIdea,
    whyItMatters: "",
    suggestedTrigger: "hover",
    premiumScore: 80,
    estimatedCredits: 45,
    complexity: "low"
  };
}

export function svgAsset(file: string, source: string): AssetInfo {
  const parsed = parseSvgDocument(source);
  return {
    id: "asset_fixture",
    path: file,
    type: "svg",
    dimensions: parsed.dimensions,
    pathTree: parsed.roots,
    semanticLabels: [],
    sizeBytes: source.length
  };
}

export const LOGO_SVG = `<svg width="96" height="96" viewBox="0 0 96 96" fill="none" xmlns="http://www.w3.org/2000/svg">
  <g id="logo-mark">
    <circle id="outer-orbit" cx="48" cy="48" r="38" stroke="#5B7CFA" stroke-width="6"/>
    <path id="pulse-wave" d="M22 52H34L40 36L51 66L58 45H74" stroke="#FFCF6B" stroke-width="6" stroke-linecap="round"/>
  </g>
</svg>`;

/** What design tools really export: editor metadata, inline CSS, gradients, nested transforms, long paths. */
export const EDITOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
  viewBox="0 0 200 50" stroke-linejoin="round">
  <style>.accent { fill: #123456; }</style>
  <defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
  <g transform="translate(10 5) scale(2)" opacity="0.5">
    <path inkscape:label="Body" sodipodi:nodetypes="cc" style="fill:#ff0000;stroke-linecap:round;-inkscape-font-specification:'Arial'"
      d="M0 0
         L10 10
         L20 0" onclick="alert(1)" data-role="hero" aria-hidden="true"/>
    <rect class="accent" x="1" y="2" width="3" height="4" fill-rule="evenodd"/>
  </g>
  <circle cx="5" cy="5" r="4" fill="url(#g)"/>
  <text x="10" y="20">Hi "there" &amp; bye</text>
  ${Array.from({ length: 30 }, (_, index) => `<line x1="${index}" y1="0" x2="${index}" y2="5" stroke="#000"/>`).join("\n  ")}
</svg>`;

function binding(property: string, targetPart = "*") {
  return { property, targetPart, source: "app-state" as const, description: "" };
}

function brokenScene(): SceneArtboard {
  const file = path.join(REPO_ROOT, "examples", "verify-loop", "broken-scene.json");
  return (JSON.parse(readFileSync(file, "utf8")) as { artboards: SceneArtboard[] }).artboards[0]!;
}

/** State names no language accepts as identifiers, plus names that collapse into each other. */
function awkwardScene(): SceneArtboard {
  const names = ["Default", "2 Columns", "New", "In Progress", "in-progress", "ロゴ", "Values", "Index"];
  return {
    ...compileAmbientLifeScene({ artboardId: "awkward", name: "awkward", parts: ["*"] }),
    stateMachines: [
      {
        stateMachineId: "awkward",
        name: "Awkward */ \"machine\"",
        initialStateId: "s0",
        states: names.map((name, index) => ({
          stateId: `s${index}`,
          name,
          kind: "single" as const,
          clipId: "clip-state-idle",
          controlledParts: ["*"]
        })),
        transitions: names.slice(1).map((_, index) => ({
          transitionId: `t${index}`,
          fromStateId: `s${index}`,
          toStateId: `s${index + 1}`,
          event: "pressIn",
          durationMs: 100,
          interpolation: "linear" as const,
          conditions: [],
          actions: []
        }))
      }
    ]
  };
}

/** Real researcher output for a real example app, compiled the way generate_animation does it. */
export async function researchedScene(exampleApp: string, file: string): Promise<SceneArtboard> {
  const root = await mkdtemp(path.join(os.tmpdir(), "motion-fixture-"));
  try {
    await cp(path.join(REPO_ROOT, "examples", exampleApp), root, { recursive: true });
    const { pages } = await researchStateMachineExperience({ rootPath: root });
    return compileExperienceToScene(pages.find((page) => page.file === file)!);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export async function emitterFixtures(framework: FrameworkKind, app: string, file: string): Promise<EmitterFixture[]> {
  const researched = await researchedScene(app, file);
  const ambient = (parts: string[]): SceneArtboard =>
    compileAmbientLifeScene({
      artboardId: "ambient",
      name: "ambient",
      parts,
      capabilities: ["blink", "wobble", "sparkle"]
    });
  const bound: SceneArtboard = {
    ...ambient(["*"]),
    bindings: [
      binding("hasError"),
      binding("hasError", "outer-orbit"),
      binding("isLoading"),
      binding("cart.hasError"),
      binding("sync-status"),
      binding("count")
    ]
  };
  const hostilePrompt = "End */ the \"comment\" `${now}` \\ and\nstart </script> <b>again</b>";
  const fixture = (name: string, input: Partial<EmitterFixture["input"]>): EmitterFixture => ({
    name,
    input: { planItem: planItemFor(file, framework), options: {}, ...input }
  });
  const logo = svgAsset("public/logo.svg", LOGO_SVG);
  const editor = svgAsset("public/3d hero (final).svg", EDITOR_SVG);
  return [
    fixture("component without a scene", {}),
    fixture("component with a researched scene", { scene: researched }),
    fixture("component with an ambient scene", { scene: ambient(["body", "head"]) }),
    fixture("component whose only state is Broken", { scene: brokenScene() }),
    fixture("component with awkward state names", { scene: awkwardScene() }),
    fixture("component with duplicate and odd bindings", { scene: bound }),
    fixture("component with a hostile prompt", { planItem: planItemFor("app/[id]/404 page.tsx", framework, hostilePrompt) }),
    fixture("svg without a scene", { asset: logo }),
    fixture("svg with a researched scene", { asset: logo, scene: researched }),
    fixture("svg with an ambient scene", { asset: logo, scene: ambient(["outer-orbit", "pulse-wave"]) }),
    fixture("svg whose only state is Broken", { asset: logo, scene: brokenScene() }),
    fixture("svg with bindings", { asset: logo, scene: bound }),
    fixture("design-tool svg without a scene", { asset: editor }),
    fixture("design-tool svg with an ambient scene", { asset: editor, scene: ambient(["*"]) }),
    fixture("svg without shapes", { asset: svgAsset("empty.svg", `<svg xmlns="http://www.w3.org/2000/svg"/>`) })
  ];
}
