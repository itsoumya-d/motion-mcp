import { promises as fs } from "node:fs";
import path from "node:path";
import { analyzeSvgAnatomy } from "@motion-mcp/anatomy-engine";
import {
  collapseToWrapperScene,
  compileAmbientLifeScene,
  compileExperienceToScene,
  focusStateMachine,
  gestureScore,
  machineClips,
  type SceneArtboard,
  type SceneDoc,
  type SceneKeyframe,
  type SceneStateMachine
} from "@motion-mcp/scene-graph";
import { flattenSvgNodes, parseSvgTree } from "@motion-mcp/svg-parser";
import type {
  AssetIndexResult,
  AssetInfo,
  CodebaseScanResult,
  MotionPlanItem,
  MotionPlanResult,
  PageStateMachineExperience,
  StateMachineExperienceResult
} from "@motion-mcp/shared-types";
import { nowIso } from "@motion-mcp/shared-types";
import { loadOptionalJson, readAssetSource } from "./internals.js";

export interface LoadedScene {
  doc: SceneDoc;
  /** File-name stem for reports and exports. */
  base: string;
  /**
   * "artwork": the SVG itself is rendered. "placeholder": the target is a code
   * component, which cannot be rendered headlessly, so a plain card stands in
   * for it and only the motion is real.
   */
  surface: "artwork" | "placeholder";
  /** State worth looking at first, when the machine's initial state holds still. */
  defaultState?: string;
  /** Where the scene came from, for receipts that must not overclaim. */
  note?: string;
}

/**
 * Shared scene resolution: indexed asset → compiled experience SceneDoc
 * (with sourceSvg attached) so capture/preview/export/review share one path.
 */
export async function loadSceneForAsset(root: string, componentId: string): Promise<LoadedScene> {
  const assets = await loadOptionalJson<AssetIndexResult>(root, "assets.json");
  const asset = assets?.assets.find((candidate) => candidate.id === componentId);
  if (!asset || asset.type !== "svg") {
    throw new Error(`No indexed SVG asset found for ${componentId}. Run scan_assets or generate an asset first.`);
  }
  const svgSource = await readAssetSource(root, asset.path);

  const own = await loadOwnScene(root, asset);
  if (own) {
    for (const artboard of own.artboards) attachSource(artboard, svgSource);
    return { doc: own, base: stem(asset.path), surface: "artwork" };
  }

  const artboard = await sceneForPlanItem(root, planItemForAsset(asset), componentId);
  if (!artboard) {
    const researched = await loadOptionalJson<StateMachineExperienceResult>(root, "state-machine-experience.json");
    if (researched?.pages.length) {
      return {
        ...(await buildAmbientFallbackDoc(root, componentId)),
        note: "No researched page scene animates this artwork's parts, so its ambient scene is used."
      };
    }
    throw new Error(`No compiled scene for ${componentId}. Run research_state_machine_experience first so states exist to export.`);
  }
  attachSource(artboard, svgSource);
  return { doc: docFor(asset.id, asset.path, artboard), base: stem(asset.path), surface: "artwork" };
}

/**
 * The researched scene a plan item's generated code implements, already
 * focused on the one state machine that suits it. Undefined when research has
 * not run or no machine would move this target; callers then use a template.
 */
export async function sceneForPlanItem(
  root: string,
  planItem: MotionPlanResult["plan"][number],
  componentId: string
): Promise<SceneArtboard | undefined> {
  const assets = await loadOptionalJson<AssetIndexResult>(root, "assets.json");
  const asset = assets?.assets.find((candidate) => candidate.id === (planItem.assetId ?? componentId));
  if (asset?.type === "svg") {
    const own = await loadOwnScene(root, asset);
    if (own) return own.artboards[0];
  }

  const experience = await loadOptionalJson<StateMachineExperienceResult>(root, "state-machine-experience.json");
  const pages = experience?.pages ?? [];
  if (pages.length === 0) return undefined;
  return asset?.type === "svg" ? sceneForArtwork(pages, asset) : sceneForComponent(pages, planItem);
}

/** Artwork gets the layer that names its parts, wherever that layer was researched. */
function sceneForArtwork(pages: PageStateMachineExperience[], asset: AssetInfo): SceneArtboard | undefined {
  const names = namedParts(asset.pathTree ?? []).map((name) => name.toLowerCase());
  if (names.length === 0) return undefined;
  const animates = (part: string): boolean =>
    names.some((name) => name.includes(part.toLowerCase()) || part.toLowerCase().includes(name));

  let best: { scene: SceneArtboard; score: number } | undefined;
  for (const page of pages) {
    const compiled = compile(page);
    if (!compiled) continue;
    // Share of states that would visibly move this artwork.
    const score = (machine: SceneStateMachine): number => {
      const clips = machineClips(compiled, machine);
      const moving = clips.filter((clip) => clip.tracks.some((track) => animates(track.targetPart)));
      return clips.length === 0 ? 0 : moving.length / clips.length;
    };
    const scene = focusStateMachine(compiled, score);
    const value = scene.stateMachines[0] ? score(scene.stateMachines[0]) : 0;
    if (value > 0.5 && value > (best?.score ?? 0)) best = { scene, score: value };
  }
  return best?.scene;
}

/** A code component gets its page's most interactive layer, played on one wrapper element. */
function sceneForComponent(
  pages: PageStateMachineExperience[],
  planItem: MotionPlanItem & { screenId?: string }
): SceneArtboard | undefined {
  const sameName = pages.filter((page) => path.basename(page.file).toLowerCase() === path.basename(planItem.file).toLowerCase());
  const page =
    pages.find((candidate) => candidate.file === planItem.file) ??
    // `page.tsx` alone says nothing about which route it is.
    (sameName.length === 1 ? sameName[0] : undefined) ??
    pages.find((candidate) => candidate.screenId && candidate.screenId === planItem.screenId) ??
    pages.find((candidate) => candidate.codegen.readyForCodegen);
  const compiled = page && compile(page);
  if (!compiled) return undefined;
  const scene = focusStateMachine(compiled, gestureScore);
  // A page shell only has route states, which nothing sends to a wrapper.
  return scene.stateMachines[0] && gestureScore(scene.stateMachines[0]) > 0 ? collapseToWrapperScene(scene) : undefined;
}

function compile(page: PageStateMachineExperience): SceneArtboard | undefined {
  try {
    return compileExperienceToScene(page);
  } catch {
    return undefined;
  }
}

/**
 * Fallback scene when no researched one applies. An SVG gets ambient life over
 * its own named parts; a code component gets the interaction template that
 * generate_animation emits for it. Guarantees that review and repair work on
 * anything generate_animation accepts, right after it was staged.
 */
export async function buildAmbientFallbackDoc(root: string, componentId: string): Promise<LoadedScene> {
  const assets = await loadOptionalJson<AssetIndexResult>(root, "assets.json");
  const asset = assets?.assets.find((candidate) => candidate.id === componentId);
  if (!asset || asset.type !== "svg") {
    const planItem = await planItemForComponent(root, componentId, asset);
    if (planItem) return componentScene(root, planItem);
    throw new Error(
      `No indexed SVG asset, plan item, or scanned component found for ${componentId}. Run scan_codebase, scan_assets, or plan_microinteractions first.`
    );
  }
  const svgSource = await readAssetSource(root, asset.path);
  const anatomy = analyzeSvgAnatomy(svgSource);
  const artboard = compileAmbientLifeScene({
    artboardId: `ambient_${asset.id}`,
    name: `${asset.id}`,
    parts: namedParts(parseSvgTree(svgSource)),
    capabilities: anatomy.manifest.capabilities.map((capability) => capability.id),
    sourceFile: asset.path
  });
  attachSource(artboard, svgSource);
  return {
    doc: docFor(asset.id, asset.path, artboard),
    base: stem(asset.path),
    surface: "artwork",
    note: "No researched scene exists for this asset, so its ambient scene is used, not the template code in the staged diff."
  };
}

/** A SceneDoc staged under .motion-mcp/, such as generate_motion_from_prompt or apply_temperament write. */
export async function loadStagedScene(root: string, scenePath: string): Promise<LoadedScene> {
  const base = path.join(root, ".motion-mcp");
  const file = path.resolve(root, scenePath);
  if (!file.startsWith(`${base}${path.sep}`)) {
    throw new Error(`scenePath must be a staged SceneDoc under .motion-mcp/, not ${scenePath}.`);
  }
  let doc: SceneDoc;
  try {
    doc = JSON.parse(await fs.readFile(file, "utf8")) as SceneDoc;
  } catch {
    throw new Error(`No readable SceneDoc at ${scenePath}.`);
  }
  if (!doc.artboards?.[0]) throw new Error(`${scenePath} is not a SceneDoc: it has no artboards.`);
  const drawn = Boolean((doc.artboards[0] as { sourceSvg?: string }).sourceSvg);
  if (!drawn) attachSource(doc.artboards[0], PLACEHOLDER_SVG);
  return {
    doc,
    base: stem(file),
    surface: drawn ? "artwork" : "placeholder",
    note: drawn ? undefined : `${scenePath} has no artwork: the motion was checked on a placeholder card.`
  };
}

/** Researched scene, then fallback: the one lookup for tools that must not dead-end. */
export async function resolveScene(root: string, componentId: string): Promise<LoadedScene> {
  try {
    return await loadSceneForAsset(root, componentId);
  } catch {
    return buildAmbientFallbackDoc(root, componentId);
  }
}

// ---------------------------------------------------------------------------
// Code components
// ---------------------------------------------------------------------------

async function componentScene(root: string, planItem: MotionPlanItem): Promise<LoadedScene> {
  const researched = await sceneForPlanItem(root, planItem, planItem.componentId);
  const artboard = researched ?? interactionTemplateScene(planItem);
  attachSource(artboard, PLACEHOLDER_SVG);
  const machine = artboard.stateMachines[0]!;
  const moves = (state: SceneStateMachine["states"][number]): boolean =>
    (artboard.clips[state.clipId ?? ""]?.tracks ?? []).some((track) => track.keys.length > 1);
  const initial = machine.states.find((state) => state.stateId === machine.initialStateId);
  return {
    doc: docFor(planItem.componentId, planItem.file, artboard),
    base: `${planItem.file.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`,
    surface: "placeholder",
    defaultState: initial && !moves(initial) ? machine.states.find(moves)?.name : undefined,
    note: `${planItem.file} is code, not artwork: the motion was checked on a placeholder card, not on your rendered component.`
  };
}

async function planItemForComponent(
  root: string,
  componentId: string,
  asset: AssetInfo | undefined
): Promise<MotionPlanItem | undefined> {
  const plan = await loadOptionalJson<MotionPlanResult>(root, "plan.json");
  const planned = plan?.plan.find((item) => item.componentId === componentId);
  if (planned) return planned;
  // Images, Lottie, and Rive files get a wrapper too, without needing a plan.
  if (asset) return planItemForAsset(asset);
  const scan = await loadOptionalJson<CodebaseScanResult>(root, "scan.json");
  const component = scan?.componentFiles.find((candidate) => candidate.id === componentId);
  return component && { ...planItemForAsset({ id: component.id, path: component.path }), assetId: undefined };
}

const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="140" viewBox="0 0 240 140"><g id="surface"><rect x="30" y="30" width="180" height="80" rx="14" fill="#5B7CFA"/><rect x="50" y="52" width="96" height="10" rx="5" fill="#FFFFFF"/><rect x="50" y="76" width="64" height="10" rx="5" fill="#C9D4FF"/></g></svg>`;

/**
 * The wrapper template emitter-react writes when there is no researched scene,
 * as a scene. tests/scene-source.test.ts keeps the two in step.
 */
export function interactionTemplateScene(planItem: MotionPlanItem): SceneArtboard {
  const to = (value: number, from: number): SceneKeyframe[] => [
    { t: 0, value: from },
    { t: 240, value, easing: "spring" }
  ];
  const states: Record<string, Record<string, SceneKeyframe[]>> = {
    idle: { scale: [{ t: 0, value: 1 }], translateY: [{ t: 0, value: 0 }] },
    hover: { scale: to(1.018, 1), translateY: to(-2, 0) },
    pressed: { scale: to(0.985, 1), translateY: [{ t: 0, value: 0 }] },
    active: { scale: to(1.015, 1), translateY: to(-2, 0) },
    success: { scale: evenly([1, 1.04, 1]), translateY: evenly([0, -3, 0]) },
    error: { translateX: evenly([0, -3, 3, -1, 0]) },
    disabled: { opacity: [{ t: 0, value: 0.5 }] }
  };
  const edges: Array<[from: string, event: string, to: string]> = [
    ["idle", "pointerEnter", "hover"],
    ["hover", "pointerLeave", "idle"],
    ["*", "pressIn", "pressed"],
    ["pressed", "pressOut", "hover"],
    ["*", "activate", "active"],
    ["*", "success", "success"],
    ["*", "error", "error"],
    ["*", "reset", "idle"]
  ];
  const names = Object.keys(states);
  return {
    artboardId: `template_${planItem.componentId}`,
    name: `${planItem.file} interaction template`,
    sourceFile: planItem.file,
    layers: [{ layerId: "wrapper", name: "Wrapper", order: 0, targetParts: ["*"], initialStateId: "idle" }],
    clips: Object.fromEntries(
      names.map((name) => [
        `clip-${name}`,
        {
          clipId: `clip-${name}`,
          name,
          durationMs: Math.max(240, ...Object.values(states[name]!).flatMap((keys) => keys.map((key) => key.t))),
          loop: false,
          tracks: Object.entries(states[name]!).map(([property, keys]) => ({ targetPart: "*", property, keys }))
        }
      ])
    ),
    stateMachines: [
      {
        stateMachineId: "wrapper",
        name: "Interaction template",
        initialStateId: "idle",
        layerId: "wrapper",
        states: names.map((name) => ({
          stateId: name,
          name,
          kind: name === "idle" ? ("entry" as const) : ("single" as const),
          clipId: `clip-${name}`,
          controlledParts: ["*"]
        })),
        transitions: edges.map(([from, event, target]) => ({
          transitionId: `${from}-${event}`,
          fromStateId: from,
          toStateId: target,
          event,
          durationMs: 180,
          interpolation: "spring" as const,
          conditions: [],
          actions: []
        }))
      }
    ],
    bindings: [],
    listeners: [],
    audioEvents: [],
    semantics: { reducedMotionSafe: true }
  };
}

function evenly(values: number[]): SceneKeyframe[] {
  return values.map((value, index) => ({ t: Math.round((index * 320) / (values.length - 1)), value, easing: "easeInOut" }));
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** The SceneDoc an importer stored next to the asset beats anything inferred. */
async function loadOwnScene(root: string, asset: AssetInfo): Promise<SceneDoc | undefined> {
  if (!asset.scenePath) return undefined;
  try {
    return JSON.parse(await fs.readFile(path.join(root, asset.scenePath), "utf8")) as SceneDoc;
  } catch {
    return undefined;
  }
}

function namedParts(roots: NonNullable<AssetInfo["pathTree"]>): string[] {
  return roots
    .flatMap(flattenSvgNodes)
    .filter((node) => Boolean(node.id || node.attrs["data-name"] || node.className))
    .map((node) => node.id ?? node.attrs["data-name"] ?? node.nodeId);
}

function attachSource(artboard: SceneArtboard, svg: string): void {
  const target = artboard as { sourceSvg?: string };
  target.sourceSvg ??= svg;
}

function docFor(id: string, name: string, artboard: SceneArtboard): SceneDoc {
  return { formatVersion: 1, sceneId: `scene_${id}`, name, createdAt: nowIso(), artboards: [artboard] };
}

function planItemForAsset(asset: Pick<AssetInfo, "id" | "path">): MotionPlanItem {
  return {
    componentId: asset.id,
    assetId: asset.id,
    file: asset.path,
    framework: "next",
    runtime: ["framer-motion"],
    interactionIdea: `Export motion for ${asset.path}`,
    whyItMatters: "",
    suggestedTrigger: "hover",
    premiumScore: 0,
    estimatedCredits: 0,
    complexity: "low"
  };
}

function stem(file: string): string {
  return path.basename(file, path.extname(file));
}
