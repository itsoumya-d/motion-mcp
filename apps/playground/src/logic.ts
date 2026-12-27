/**
 * Everything the playground knows, without the DOM: loading the example,
 * running the real critic, repair loop and emitters on it, and turning their
 * reports into rows and marks the page can draw. Tests import this module.
 */
import {
  autoFixScene,
  critiqueScene,
  DEFAULT_RUBRIC,
  runRepairLoop,
  type CritiqueCheck,
  type MotionCritique,
  type RepairLoopResult
} from "@motion-mcp/critic";
import { emitFlutterAnimation } from "@motion-mcp/emitter-flutter";
import { emitReactAnimation } from "@motion-mcp/emitter-react";
import { emitReactNativeAnimation } from "@motion-mcp/emitter-react-native";
import { emitUnityAnimation } from "@motion-mcp/emitter-unity";
import {
  sampleSceneTrack,
  type SceneArtboard,
  type SceneClip,
  type SceneDoc,
  type SceneEasing,
  type SceneKeyframe,
  type SceneTrack
} from "@motion-mcp/scene-graph";
import type { AssetInfo, FileChange, MotionPlanItem } from "@motion-mcp/shared-types";
import { parseSvgDocument } from "@motion-mcp/svg-parser";
import example from "../../../examples/checkout-button/broken-scene.json";

export type { MotionCritique, RepairLoopResult, SceneDoc, SceneEasing, SceneKeyframe };

// ---------------------------------------------------------------------------
// The scene
// ---------------------------------------------------------------------------

/** A fresh copy of examples/checkout-button/broken-scene.json. */
export function exampleScene(): SceneDoc {
  return structuredClone(example) as unknown as SceneDoc;
}

export function artboardOf(doc: SceneDoc): SceneArtboard {
  const artboard = doc.artboards[0];
  if (!artboard) throw new Error("The scene has no artboard.");
  return artboard;
}

export function sourceSvgOf(doc: SceneDoc): string {
  const source = (artboardOf(doc) as SceneArtboard & { sourceSvg?: string }).sourceSvg;
  if (!source) throw new Error("The scene has no artwork.");
  return source;
}

/** The clip the artboard starts in, which is the one the page plays. */
export function clipOf(doc: SceneDoc): SceneClip {
  const artboard = artboardOf(doc);
  const machine = artboard.stateMachines[0];
  const state = machine?.states.find((candidate) => candidate.stateId === machine.initialStateId);
  const clip = state?.clipId ? artboard.clips[state.clipId] : undefined;
  if (!clip) throw new Error("The scene's initial state has no clip.");
  return clip;
}

export function trackOf(doc: SceneDoc, lane: number): SceneTrack {
  const track = clipOf(doc).tracks[lane];
  if (!track) throw new Error(`The scene has no track ${lane}.`);
  return track;
}

function withTracks(doc: SceneDoc, change: (track: SceneTrack, lane: number) => SceneTrack): SceneDoc {
  const clip = clipOf(doc);
  return {
    ...doc,
    artboards: doc.artboards.map((artboard, index) =>
      index === 0
        ? { ...artboard, clips: { ...artboard.clips, [clip.clipId]: { ...clip, tracks: clip.tracks.map(change) } } }
        : artboard
    )
  };
}

// ---------------------------------------------------------------------------
// Critic and repair loop
// ---------------------------------------------------------------------------

/** Structural checks only: no native renderer and no vision judge in a page. */
const CRITIC_OPTIONS = { skipRender: true, judge: false, rubric: DEFAULT_RUBRIC } as const;

export const PASS_SCORE = DEFAULT_RUBRIC.scoring.passThreshold;

export function critique(doc: SceneDoc): Promise<MotionCritique> {
  return critiqueScene(doc, CRITIC_OPTIONS);
}

export function repair(doc: SceneDoc): Promise<RepairLoopResult> {
  return runRepairLoop(doc, CRITIC_OPTIONS);
}

export type Level = "pass" | "warn" | "fail";

export function levelOf(report: MotionCritique): Level {
  if (report.checks.some((check) => check.severity === "fail")) return "fail";
  return report.checks.some((check) => check.severity === "warn") ? "warn" : "pass";
}

export interface LedgerRow {
  attempt: number;
  score: number;
  level: Level;
  summary: string;
  /** Fixes applied since the previous attempt, in the critic's own words. */
  fixes: string[];
}

export function ledgerRows(result: RepairLoopResult): LedgerRow[] {
  return result.attempts.map(({ attempt, report, fixesApplied }, index) => ({
    attempt,
    score: report.score,
    level: levelOf(report),
    summary: report.summary,
    fixes: fixesApplied.slice(result.attempts[index - 1]?.fixesApplied.length ?? 0)
  }));
}

// ---------------------------------------------------------------------------
// Findings, and where on the curves each one sits
// ---------------------------------------------------------------------------

/** What a finding points at, in terms of the lane it is about. */
export type Spot =
  | { kind: "key"; key: number }
  /** The segment that arrives at `key`. */
  | { kind: "segment"; key: number }
  /** The jump from the last value back to the first. */
  | { kind: "seam" }
  | { kind: "lane" };

export interface Finding {
  /** 1-based, shared by the list and the marks on the curves. */
  number: number;
  id: string;
  severity: "fail" | "warn";
  message: string;
  fix: string;
  penalty: number;
  /** Index of the track it is about; null when it is about the whole clip. */
  lane: number | null;
  spot: Spot;
}

export function findingsOf(report: MotionCritique, doc: SceneDoc): Finding[] {
  const clip = clipOf(doc);
  const { failPenalty, warnPenalty } = DEFAULT_RUBRIC.scoring;
  return report.checks
    .filter((check): check is CritiqueCheck & { severity: "fail" | "warn" } => check.severity !== "pass")
    .map((check, index) => {
      const lane = clip.tracks.findIndex(
        (track) => check.evidence === `${clip.name}:${track.targetPart}.${track.property}`
      );
      return {
        number: index + 1,
        id: check.id,
        severity: check.severity,
        message: check.message,
        // The critic writes one fix per failed or warned check, in order.
        fix: report.fixes[index] ?? "",
        penalty: check.severity === "fail" ? failPenalty : warnPenalty,
        lane: lane === -1 ? null : lane,
        spot: lane === -1 ? { kind: "lane" } : spotOf(check, clip.tracks[lane]!)
      };
    });
}

function spotOf(check: CritiqueCheck, track: SceneTrack): Spot {
  const { keys } = track;
  if (check.id === "loop-seam") return { kind: "seam" };
  if (check.id === "keys-sorted") {
    const key = keys.findIndex((candidate, index) => index > 0 && candidate.t <= keys[index - 1]!.t);
    return key === -1 ? { kind: "lane" } : { kind: "key", key };
  }
  // The other checks name the key they mean as "t=600".
  const time = /\bt=(-?[\d.]+\d|\d)/.exec(check.message)?.[1];
  const key = time === undefined ? -1 : keys.findIndex((candidate) => candidate.t === Number(time));
  if (key === -1) return { kind: "lane" };
  return check.id === "easing-mechanical" ? { kind: "segment", key } : { kind: "key", key };
}

// ---------------------------------------------------------------------------
// Lanes and edits
// ---------------------------------------------------------------------------

export interface LaneSpec {
  label: string;
  /** Value range the lane shows and edits stay within. */
  min: number;
  max: number;
  step: number;
  bigStep: number;
  digits: number;
  unit: string;
  /** Resting value, drawn as a baseline. */
  rest?: number;
  /** Highest value the rubric allows, when the lane can go past it. */
  limit?: number;
  /** Screen coordinates: a smaller value is higher up. */
  upIsNegative?: boolean;
}

const LANE_SPECS: Record<string, LaneSpec> = {
  "button.scale": { label: "Button scale", min: 0.9, max: 1.16, step: 0.01, bigStep: 0.05, digits: 2, unit: "×", rest: 1 },
  "button.translateY": {
    label: "Button Y position",
    min: -14,
    max: 6,
    step: 1,
    bigStep: 4,
    digits: 0,
    unit: "px",
    rest: 0,
    upIsNegative: true
  },
  "glow.opacity": { label: "Glow opacity", min: 0, max: 1.8, step: 0.05, bigStep: 0.2, digits: 2, unit: "", limit: 1 }
};

/** One lane per track, in track order. */
export function lanesOf(doc: SceneDoc): LaneSpec[] {
  return clipOf(doc).tracks.map((track) => {
    const spec = LANE_SPECS[`${track.targetPart}.${track.property}`];
    if (!spec) throw new Error(`No lane is defined for ${track.targetPart}.${track.property}.`);
    return spec;
  });
}

export const EASINGS: ReadonlyArray<{ value: SceneEasing; label: string }> = [
  { value: "linear", label: "Linear" },
  { value: "easeIn", label: "Ease in" },
  { value: "easeOut", label: "Ease out" },
  { value: "easeInOut", label: "Ease in and out" },
  { value: "spring", label: "Spring" },
  { value: "hold", label: "Hold" }
];

export const TIME_STEP_MS = 10;

function snap(value: number, step: number, min: number, max: number): number {
  const snapped = Math.round(value / step) * step;
  return Number(Math.min(max, Math.max(min, snapped)).toFixed(4));
}

/**
 * Moves one key. Keys keep their place in the array, as they would in a file
 * someone edits by hand, so dragging one past its neighbour really does leave
 * the track out of order.
 */
export function editKey(
  doc: SceneDoc,
  lane: number,
  key: number,
  change: { t?: number; value?: number; easing?: SceneEasing }
): SceneDoc {
  const spec = lanesOf(doc)[lane];
  const { durationMs } = clipOf(doc);
  if (!spec) return doc;
  return withTracks(doc, (track, index) =>
    index !== lane
      ? track
      : {
          ...track,
          keys: track.keys.map((current, position) => {
            if (position !== key) return current;
            const next: SceneKeyframe = { ...current };
            if (change.t !== undefined && Number.isFinite(change.t)) next.t = snap(change.t, TIME_STEP_MS, 0, durationMs);
            if (change.value !== undefined && Number.isFinite(change.value)) {
              next.value = snap(change.value, spec.step, spec.min, spec.max);
            }
            if (change.easing !== undefined) next.easing = change.easing;
            return next;
          })
        }
  );
}

// ---------------------------------------------------------------------------
// Sampling
// ---------------------------------------------------------------------------

export function valueAt(doc: SceneDoc, lane: number, timeMs: number): number {
  return Number(sampleSceneTrack(trackOf(doc, lane), timeMs));
}

/** `count + 1` evenly spaced samples across the clip. */
export function sampleLane(doc: SceneDoc, lane: number, count: number): number[] {
  const { durationMs } = clipOf(doc);
  return Array.from({ length: count + 1 }, (_, index) => valueAt(doc, lane, (index / count) * durationMs));
}

export interface PartStyle {
  transform?: string;
  opacity?: string;
}

/** Inline styles for each artwork part at one moment: translate, then scale about its centre. */
export function partStylesAt(doc: SceneDoc, timeMs: number): Record<string, PartStyle> {
  const values: Record<string, Record<string, number>> = {};
  for (const [lane, track] of clipOf(doc).tracks.entries()) {
    (values[track.targetPart] ??= {})[track.property] = valueAt(doc, lane, timeMs);
  }
  return Object.fromEntries(
    Object.entries(values).map(([part, value]) => {
      const style: PartStyle = {};
      if (value.translateY !== undefined || value.scale !== undefined) {
        style.transform = `translate(0px, ${round(value.translateY ?? 0)}px) scale(${round(value.scale ?? 1)})`;
      }
      if (value.opacity !== undefined) style.opacity = String(round(value.opacity));
      return [part, style];
    })
  );
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** WCAG 2.3.1: nothing may flash more than three times in a second. */
export const MAX_FLASHES_PER_SECOND = 3;

/**
 * Highest playback speed that keeps opacity at or under three flashes a
 * second. Three keys in 1.2 s cannot get there, but repairs can add keys.
 */
export function safePlaybackRate(doc: SceneDoc): number {
  const clip = clipOf(doc);
  let worst = 0;
  for (const [lane, track] of clip.tracks.entries()) {
    if (track.property !== "opacity") continue;
    const samples = sampleLane(doc, lane, 240).map((value) => Math.min(1, Math.max(0, value)));
    // Close the loop, so the jump back to the start counts too.
    const steps = [...samples, samples[0]!]
      .map((value, index, all) => (index === 0 ? 0 : value - all[index - 1]!))
      .filter((step) => Math.abs(step) > 1e-6);
    const turns = steps.filter((step, index) => step * steps[(index + 1) % steps.length]! < 0).length;
    worst = Math.max(worst, turns / 2 / (clip.durationMs / 1000));
  }
  return worst > MAX_FLASHES_PER_SECOND ? MAX_FLASHES_PER_SECOND / worst : 1;
}

// ---------------------------------------------------------------------------
// Break it like an agent would
// ---------------------------------------------------------------------------

export interface Break {
  id: "keys" | "opacity" | "loop" | "linear";
  label: string;
  /** The critic check this mistake trips. */
  finding: string;
  apply(doc: SceneDoc): SceneDoc;
}

export const BREAKS: readonly Break[] = [
  {
    id: "keys",
    label: "Keys out of order",
    finding: "keys-sorted",
    apply: (doc) =>
      withTracks(doc, (track) => {
        const [first, second, ...rest] = track.keys;
        return track.property === "scale" && first && second ? { ...track, keys: [second, first, ...rest] } : track;
      })
  },
  {
    id: "opacity",
    label: "Opacity above 1",
    finding: "value-bounds",
    apply: (doc) =>
      withTracks(doc, (track) => {
        if (track.property !== "opacity") return track;
        const peak = Math.max(...track.keys.map((key) => Number(key.value)));
        return { ...track, keys: track.keys.map((key) => (Number(key.value) === peak ? { ...key, value: 1.6 } : key)) };
      })
  },
  {
    id: "loop",
    label: "Loop that jumps",
    finding: "loop-seam",
    apply: (doc) =>
      withTracks(doc, (track) => {
        if (track.property !== "translateY") return track;
        const start = Number(track.keys[0]?.value ?? 0);
        const end = start > -10 ? start - 6 : start + 6;
        return {
          ...track,
          keys: track.keys.map((key, index) => (index === track.keys.length - 1 ? { ...key, value: end } : key))
        };
      })
  },
  {
    id: "linear",
    label: "Robotic linear easing",
    finding: "easing-mechanical",
    apply: (doc) =>
      withTracks(doc, (track) =>
        track.property === "opacity"
          ? track
          : { ...track, keys: track.keys.map((key, index) => (index === 0 ? key : { ...key, easing: "linear" })) }
      )
  }
];

/**
 * Makes exactly one mistake: the critic's own fixes first, then the fault, so
 * the score and the picture show that fault alone. Edits survive where they
 * can. When they would hide the fault (say, every key on one spot), the
 * repaired example is broken instead.
 */
export async function breakScene(doc: SceneDoc, id: Break["id"]): Promise<SceneDoc> {
  const fault = BREAKS.find((candidate) => candidate.id === id);
  if (!fault) throw new Error(`Unknown break ${id}.`);
  const trips = async (scene: SceneDoc): Promise<number> =>
    (await critique(scene)).checks.filter((check) => check.id === fault.finding && check.severity !== "pass").length;
  const fixed = autoFixScene(doc, { rubric: DEFAULT_RUBRIC }).doc;
  const broken = fault.apply(fixed);
  if ((await trips(broken)) > (await trips(fixed))) return broken;
  return fault.apply(autoFixScene(exampleScene(), { rubric: DEFAULT_RUBRIC }).doc);
}

// ---------------------------------------------------------------------------
// Code
// ---------------------------------------------------------------------------

export type TargetId = "react" | "react-native" | "flutter" | "unity";

export interface Target {
  id: TargetId;
  label: string;
  beta: boolean;
}

export const TARGETS: readonly Target[] = [
  { id: "react", label: "React", beta: false },
  { id: "react-native", label: "React Native", beta: false },
  { id: "flutter", label: "Flutter", beta: true },
  { id: "unity", label: "Unity", beta: true }
];

/** What the server's planner would hand the emitters for a component file. */
const PLAN_ITEM: MotionPlanItem = {
  componentId: "pay-button",
  file: "components/PayButton.tsx",
  framework: "react",
  runtime: ["framer-motion"],
  interactionIdea: "Draw attention to the pay button while it waits",
  whyItMatters: "It is the one action on the screen.",
  suggestedTrigger: "idle",
  premiumScore: 0,
  estimatedCredits: 0,
  complexity: "low"
};

function assetOf(doc: SceneDoc): AssetInfo {
  const source = sourceSvgOf(doc);
  const { roots, dimensions } = parseSvgDocument(source);
  return {
    id: "pay-button",
    path: "assets/pay-button.svg",
    type: "svg",
    dimensions,
    pathTree: roots,
    semanticLabels: [],
    sizeBytes: source.length
  };
}

/**
 * The React emitter wraps one element per component, so each artwork part gets
 * its own call with its own tracks. Handing it the whole scene would squeeze
 * the glow's fade and the button's bounce onto a single element.
 */
function emitReactParts(scene: SceneArtboard, clip: SceneClip): FileChange[] {
  const parts = [...new Set(clip.tracks.map((track) => track.targetPart))];
  return parts.flatMap((part, index) =>
    emitReactAnimation({
      planItem: PLAN_ITEM,
      options: { framework: "react" },
      componentName: index === 0 ? "MotionPayButton" : `MotionPayButton${part.charAt(0).toUpperCase()}${part.slice(1)}`,
      scene: {
        ...scene,
        clips: {
          ...scene.clips,
          [clip.clipId]: { ...clip, tracks: clip.tracks.filter((track) => track.targetPart === part) }
        }
      }
    })
  );
}

export interface CodeFile {
  /** Path the server would stage it at. */
  path: string;
  name: string;
  content: string;
}

export function emitCode(doc: SceneDoc, target: TargetId): CodeFile[] {
  const scene = artboardOf(doc);
  const input = { planItem: { ...PLAN_ITEM, framework: target }, options: { framework: target }, scene };
  const files =
    target === "react"
      ? emitReactParts(scene, clipOf(doc))
      : target === "react-native"
        ? emitReactNativeAnimation({ ...input, asset: assetOf(doc) })
        : target === "flutter"
          ? emitFlutterAnimation(input)
          : emitUnityAnimation(input);
  return files.map(({ path, content }) => ({ path, content, name: path.slice(path.lastIndexOf("/") + 1) }));
}

/**
 * Whether a target's code changes when the keyframes change. Measured by
 * emitting twice rather than claimed, so the page stays right when an emitter
 * learns to read keyframes.
 */
export function carriesKeyframes(target: TargetId): boolean {
  const before = exampleScene();
  const after = withTracks(before, (track) => ({
    ...track,
    keys: track.keys.map((key) => ({ ...key, value: Number(key.value) + 0.1 }))
  }));
  const text = (doc: SceneDoc): string => emitCode(doc, target).map((file) => file.content).join("\n");
  return text(before) !== text(after);
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export const REPO_URL = "https://github.com/itsoumya-d/motion-mcp";

export const SETUP: ReadonlyArray<{ id: string; label: string; code: string }> = [
  { id: "claude", label: "Claude Code", code: "claude mcp add motion-mcp -- npx -y @motion-mcp/server" },
  { id: "codex", label: "Codex", code: "codex mcp add motion-mcp -- npx -y @motion-mcp/server" },
  {
    id: "json",
    label: "Cursor and others",
    code: `{
  "mcpServers": {
    "motion-mcp": { "command": "npx", "args": ["-y", "@motion-mcp/server"] }
  }
}`
  }
];
