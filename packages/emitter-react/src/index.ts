import {
  collapseToWrapperScene,
  componentStateModel,
  type ComponentStateModel,
  type SceneArtboard,
  type SceneClip,
  type SceneEasing,
  type SceneTrack
} from "@motion-mcp/scene-graph";
import {
  STANDARD_MOTION_EVENTS,
  STANDARD_MOTION_STATES,
  type AssetInfo,
  type FileChange,
  type GenerateAnimationOptions,
  type MotionPlanItem,
  type MotionPropertyType,
  type SvgNodeInfo,
  commentText,
  generatedComponentName,
  jsxAttribute,
  propertyAccess,
  propertyKey
} from "@motion-mcp/shared-types";

export interface ReactEmitterInput {
  planItem: MotionPlanItem;
  asset?: AssetInfo;
  options: GenerateAnimationOptions;
  /** SceneDoc artboard compiled from the page state-machine experience. */
  scene?: SceneArtboard;
  /** Overrides the name derived from the source file, e.g. to avoid a clash. */
  componentName?: string;
}

export function emitReactAnimation(input: ReactEmitterInput): FileChange[] {
  const componentName = input.componentName ?? generatedComponentName(input.asset?.path ?? input.planItem.file);
  const content = input.asset?.type === "svg" && input.asset.pathTree
    ? emitAnimatedSvgComponent(componentName, input)
    : emitMotionEnhancerComponent(componentName, input);
  return [
    {
      path: `.motion-mcp/generated/react/${componentName}.tsx`,
      mode: "create",
      content
    }
  ];
}

// ---------------------------------------------------------------------------
// Scene clips -> Framer Motion variants
// ---------------------------------------------------------------------------

type VariantLiteral = Record<string, unknown>;

const EASING_MAP: Record<SceneEasing, string> = {
  linear: "linear",
  easeIn: "easeIn",
  easeOut: "easeOut",
  easeInOut: "easeInOut",
  hold: "linear",
  spring: "easeOut"
};

/** Scene properties Framer Motion can animate on any element. */
const ELEMENT_VALUES: Record<string, string> = {
  translateX: "x",
  translateY: "y",
  translateZ: "z",
  x: "x",
  y: "y",
  scale: "scale",
  scaleX: "scaleX",
  scaleY: "scaleY",
  rotate: "rotate",
  rotateX: "rotateX",
  rotateY: "rotateY",
  rotateZ: "rotateZ",
  opacity: "opacity"
};

const SVG_VALUES: Record<string, string> = {
  ...ELEMENT_VALUES,
  pathLength: "pathLength",
  fill: "fill",
  stroke: "stroke",
  strokeWidth: "strokeWidth"
};

/**
 * Builds a variant from the tracks that touch one part. Every property keeps
 * its own timing: tracks of one clip rarely share key times, and Framer Motion
 * drops an animation whose `times` do not line up with its keyframes.
 */
function buildVariantLiteral(
  clip: SceneClip,
  partTokens: string[],
  values: Record<string, string>,
  plays: (targetPart: string) => boolean
): VariantLiteral {
  const variant: VariantLiteral = {};
  const transition: VariantLiteral = {};
  for (const track of clip.tracks) {
    const property = values[track.property];
    if (!property || !plays(track.targetPart)) continue;
    if (track.targetPart !== "*" && !tokensMatch(track.targetPart, partTokens)) continue;
    const keyframes = keyframesFor(track, clip);
    if (!keyframes) continue;
    variant[property] = keyframes.values.length === 1 ? keyframes.values[0] : keyframes.values;
    if (keyframes.transition) transition[property] = keyframes.transition;
    else delete transition[property];
  }
  return Object.keys(transition).length > 0 ? { ...variant, transition } : variant;
}

function keyframesFor(
  track: SceneTrack,
  clip: SceneClip
): { values: Array<number | string>; transition?: VariantLiteral } | null {
  const keys = track.keys
    .filter((key): key is typeof key & { value: number | string } => !Array.isArray(key.value))
    .sort((a, b) => a.t - b.t);
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return null;
  const spanMs = last.t - first.t;
  if (spanMs <= 0) return { values: [last.value] };

  const values: Array<number | string> = [first.value];
  const times = [0];
  const ease: string[] = [];
  for (const [index, key] of keys.slice(1).entries()) {
    const time = round((key.t - first.t) / spanMs, 4);
    if (key.easing === "hold") {
      // Framer Motion has no hold easing: repeat the old value up to the cut.
      values.push(keys[index]!.value);
      times.push(time);
      ease.push("linear");
    }
    values.push(key.value);
    times.push(time);
    ease.push(EASING_MAP[key.easing ?? "linear"] ?? "linear");
  }
  const restMs = clip.durationMs - spanMs;
  return {
    values,
    transition: {
      duration: round(spanMs / 1000, 3),
      ...(first.t > 0 ? { delay: round(first.t / 1000, 3) } : {}),
      ...(clip.loop ? { repeat: Infinity, ...(restMs > 0 ? { repeatDelay: round(restMs / 1000, 3) } : {}) } : {}),
      times,
      ease: new Set(ease).size === 1 ? ease[0] : ease
    }
  };
}

function tokensMatch(targetPart: string, partTokens: string[]): boolean {
  const needle = targetPart.toLowerCase();
  return partTokens.some((token) => token.toLowerCase().includes(needle) || needle.includes(token.toLowerCase()));
}

function round(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}

function variantsForPart(
  model: ComponentStateModel,
  partTokens: string[],
  values: Record<string, string>,
  plays: (targetPart: string) => boolean = () => true
): Record<string, VariantLiteral> {
  return Object.fromEntries(
    model.states.map((state) => {
      const clip = model.clips[state];
      return [state, clip ? buildVariantLiteral(clip, partTokens, values, plays) : { opacity: 1 }];
    })
  );
}

/** Reduced motion keeps what a state says (how visible it is) and drops how it moves. */
function reducedVariants(model: ComponentStateModel): Record<string, VariantLiteral> {
  return Object.fromEntries(
    model.states.map((state) => {
      const clip = model.clips[state];
      const levels = (clip?.tracks.find((track) => track.property === "opacity")?.keys ?? [])
        .map((key) => key.value)
        .filter((value): value is number => typeof value === "number");
      return [state, { opacity: levels.length === 0 ? 1 : clip!.loop ? Math.max(...levels) : levels[levels.length - 1] }];
    })
  );
}

/** JSON plus `Infinity`, which looping transitions need and JSON cannot say. */
function sourceLiteral(value: unknown): string {
  const marker = "__INFINITY__";
  return JSON.stringify(value, (_key, entry: unknown) => (entry === Infinity ? marker : entry), 2).replaceAll(
    JSON.stringify(marker),
    "Infinity"
  );
}

// ---------------------------------------------------------------------------
// Scene state machine -> host code
// ---------------------------------------------------------------------------

function unionOf(names: Iterable<string>): string {
  return [...names].map((name) => JSON.stringify(name)).join(" | ");
}

/** Types and tables a scene-driven component declares at module level. */
function sceneDeclarations(model: ComponentStateModel): string {
  return `const INITIAL_STATE: MotionState = ${JSON.stringify(model.initialState)};
${model.activeState
    ? ""
    : "/** The scene defines no active state, so `active` keeps the initial one. */\n"}const ACTIVE_STATE: MotionState = ${JSON.stringify(model.activeState ?? model.initialState)};

const SCENE_TRANSITIONS: Record<string, Partial<Record<string, MotionState>>> = ${sourceLiteral(model.transitions)};

const REDUCED_VARIANTS: Variants = ${sourceLiteral(reducedVariants(model))};`;
}

function eventUnion(model: ComponentStateModel | null): string {
  const sceneEvents = Object.values(model?.transitions ?? {}).flatMap((edges) => Object.keys(edges));
  return unionOf(new Set([...STANDARD_MOTION_EVENTS, ...sceneEvents]));
}

function sceneSendSource(model: ComponentStateModel, setter: string, controlledGuard = ""): string {
  const disabled = model.disabledState
    ? `\n      if (current === ${JSON.stringify(model.disabledState)}) return current;`
    : "";
  return `  const send = React.useCallback((event: MotionEvent) => {${controlledGuard}
    ${setter}((current) => {${disabled}
      const next = SCENE_TRANSITIONS[current]?.[event] ?? SCENE_TRANSITIONS["*"]?.[event];
      if (!next) return current;
      return next === INITIAL_STATE ? restingState : next;
    });
  }, [${controlledGuard ? "motionState, " : ""}restingState]);`;
}

/** A looping initial state has to start on mount; any other one is already at rest. */
function initialProp(model: ComponentStateModel | null): string {
  return model && model.clips[model.initialState]?.loop ? "" : "\n      initial={false}";
}

// ---------------------------------------------------------------------------
// Data-binding wiring (Rive-like View Model inputs, sourced from app state)
// ---------------------------------------------------------------------------

/**
 * Properties with error/loading/success semantics drive the matching
 * MotionEvent; other properties stay typed pass-through data for host code.
 */
function bindingEventFor(property: string): string | undefined {
  const normalized = property.replace(/[^a-z0-9]/gi, "");
  if (/^(has|is)?errors?$|error$|^(is|has)?fail(ed|ure|s)?$/i.test(normalized)) return "error";
  if (/^(is)?(loading|pending|busy|submitting)$/i.test(normalized)) return "activate";
  if (/^(is)?success(ful)?$|^succeeded$|^complet(e|ed|ion)$|^done$|^reward(ed)?$/i.test(normalized)) return "success";
  return undefined;
}

function dataType(type: MotionPropertyType | undefined): string {
  if (type === "number") return "number";
  if (type === "string" || type === "color" || type === "enum" || type === "image") return "string";
  return "boolean";
}

interface BindingSurface {
  propsField: string;
  docNote: string;
  effectSource: string;
  /** Whether the component body reads `data`. */
  drivesState: boolean;
}

/** Typed `data` prop plus the effect that turns it into MotionEvents. */
function emitBindingSurface(scene: SceneArtboard | undefined): BindingSurface {
  // One property may drive several parts; it is still one prop.
  const types = new Map((scene?.bindings ?? []).map((binding) => [binding.property, dataType(binding.type)]));
  const properties = [...types.keys()];
  if (properties.length === 0) return { propsField: "", docNote: "", effectSource: "", drivesState: false };

  const driven = properties.flatMap((property) => {
    const event = bindingEventFor(property);
    return event ? [{ property, event }] : [];
  });
  const propsField = `\n  data?: {\n${properties.map((property) => `    ${propertyKey(property)}?: ${types.get(property)};`).join("\n")}\n  };`;
  if (driven.length === 0) return { propsField, docNote: "", effectSource: "", drivesState: false };
  const dependencies = driven.map(({ property }) => `data?.${propertyAccess(property).replace(/^\./, "")}`).join(", ");
  return {
    propsField,
    docNote: `\n * Data bindings: ${commentText(driven.map(({ property, event }) => `${property} → ${event}`).join(", "))}.`,
    effectSource: `

  React.useEffect(() => {
    if (!data) return;
${driven.map(({ property, event }) => `    if (data${propertyAccess(property)}) { send(${JSON.stringify(event)}); return; }`).join("\n")}
    send("reset");
  }, [${dependencies}, send]);`,
    drivesState: true
  };
}

// ---------------------------------------------------------------------------
// SVG component emitter
// ---------------------------------------------------------------------------

/** Parts beyond this are drawn but not animated, to keep the variant table reviewable. */
const MAX_ANIMATED_SHAPES = 24;

const SHAPE_ATTRIBUTES: Record<string, string[]> = {
  path: ["d"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2"],
  polygon: ["points"],
  polyline: ["points"]
};

/** Inheritable paint. Opacity and transforms belong to the group, see emitShape. */
const PAINT_ATTRIBUTES = [
  "clip-rule",
  "color",
  "fill",
  "fill-opacity",
  "fill-rule",
  "paint-order",
  "shape-rendering",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "vector-effect"
];

interface ShapeNode {
  kind: "shape";
  node: SvgNodeInfo;
  paint: Record<string, string>;
  /** Scene parts an enclosing group already plays, so this shape must not repeat them. */
  playedByGroup: string[];
}

/** An `<svg>` group the scene moves as one piece: its shapes share one pivot. */
interface GroupNode {
  kind: "group";
  node: SvgNodeInfo;
  parts: string[];
  children: DrawnNode[];
}

type DrawnNode = ShapeNode | GroupNode;

interface ShapeCollection {
  drawing: DrawnNode[];
  shapes: ShapeNode[];
  groups: GroupNode[];
  /** What the source has that this component does not draw, by reason. */
  omissions: string[];
}

/**
 * Flattens the tree into drawable shapes, resolving the paint each one
 * inherits. Groups survive only where the scene animates them by name.
 */
function collectShapes(roots: SvgNodeInfo[], sceneParts: string[] = []): ShapeCollection {
  const drawing: DrawnNode[] = [];
  const shapes: ShapeNode[] = [];
  const groups: GroupNode[] = [];
  const skipped = new Map<string, number>();
  let replacedPaints = 0;
  const visit = (node: SvgNodeInfo, inherited: Record<string, string>, into: DrawnNode[], played: string[]): void => {
    if (node.hidden) return;
    const paint = { ...inherited, ...paintOf(node) };
    if (SHAPE_ATTRIBUTES[node.tag]) {
      for (const [name, value] of Object.entries(paint)) {
        if (/^url\(/.test(value)) {
          paint[name] = "currentColor";
          replacedPaints += 1;
        }
      }
      const shape: ShapeNode = { kind: "shape", node, paint, playedByGroup: played };
      shapes.push(shape);
      into.push(shape);
    } else if (["text", "image", "foreignObject"].includes(node.tag)) {
      skipped.set(node.tag, (skipped.get(node.tag) ?? 0) + 1);
    }
    const parts = node.children.length > 0 && node.tag !== "svg"
      ? sceneParts.filter((part) => !played.includes(part) && tokensMatch(part, partTokensOf(node)))
      : [];
    if (parts.length === 0) {
      for (const child of node.children) visit(child, paint, into, played);
      return;
    }
    const group: GroupNode = { kind: "group", node, parts, children: [] };
    for (const child of node.children) visit(child, paint, group.children, [...played, ...parts]);
    if (group.children.length === 0) return;
    groups.push(group);
    into.push(group);
  };
  for (const root of roots) visit(root, {}, drawing, []);
  return {
    drawing,
    shapes,
    groups,
    omissions: [
      ...[...skipped].map(([tag, count]) => `${count} <${tag}> element${count === 1 ? "" : "s"} not drawn`),
      ...(replacedPaints > 0
        ? [`${replacedPaints} gradient or pattern paint${replacedPaints === 1 ? "" : "s"} drawn as currentColor`]
        : [])
    ]
  };
}

function partTokensOf(node: SvgNodeInfo): string[] {
  return [node.nodeId, node.id ?? "", node.semanticLabel ?? "", node.roleGuess].filter(Boolean);
}

function paintOf(node: SvgNodeInfo): Record<string, string> {
  const inline = Object.fromEntries(
    (node.attrs.style ?? "").split(";").flatMap((declaration) => {
      const separator = declaration.indexOf(":");
      return separator > 0
        ? [[declaration.slice(0, separator).trim().toLowerCase(), declaration.slice(separator + 1).trim()]]
        : [];
    })
  ) as Record<string, string>;
  // node.style is the parsed CSS cascade and only covers part of the list.
  const layers = { ...node.attrs, ...inline, ...node.style };
  return Object.fromEntries(
    PAINT_ATTRIBUTES.filter((name) => layers[name] && layers[name] !== "inherit").map((name) => [name, layers[name]!])
  );
}

function emitDrawing(drawing: DrawnNode[], shapes: ShapeNode[], groups: GroupNode[]): string {
  return drawing
    .map((item) => {
      if (item.kind === "shape") return emitShape(item, shapes.indexOf(item));
      const name = commentText(item.node.id ?? item.node.semanticLabel ?? item.node.roleGuess);
      return `      {/* ${name} */}
      <motion.g variants={groupVariants(${groups.indexOf(item)})}>
${emitDrawing(item.children, shapes, groups).replace(/^/gm, "  ")}
      </motion.g>`;
    })
    .join("\n");
}

function emitShape({ node, paint }: ShapeNode, index: number): string {
  const animated = index < MAX_ANIMATED_SHAPES;
  const attributes = [
    ...SHAPE_ATTRIBUTES[node.tag]!.filter((name) => node.attrs[name]).map((name) => jsxAttribute(name, node.attrs[name]!)),
    ...Object.entries(paint).map(([name, value]) => jsxAttribute(camelCase(name), value)),
    ...(animated ? [`variants={partVariants(${index})}`] : [])
  ].join(" ");
  const shape = `<${animated ? "motion." : ""}${node.tag} ${attributes} />`;
  // Motion owns transform and opacity on the shape itself, so the artwork's
  // own placement and translucency go on a group around it.
  const group = [
    ...(node.resolvedTransform ? [`transform="matrix(${node.resolvedTransform.map((n) => round(n, 5)).join(" ")})"`] : []),
    ...(node.opacity !== undefined && node.opacity < 1 ? [`opacity={${node.opacity}}`] : [])
  ];
  return `      {/* ${commentText(node.semanticLabel ?? node.roleGuess)} */}
      ${group.length > 0 ? `<g ${group.join(" ")}>${shape}</g>` : shape}`;
}

function camelCase(attribute: string): string {
  return attribute.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function svgSize(asset: AssetInfo | undefined): { viewBox: string; width: number; height: number } {
  const { width, height, viewBox } = asset?.dimensions ?? {};
  const box = (viewBox ?? "").split(/[\s,]+/).map(Number);
  const fromBox = box.length === 4 && box.every(Number.isFinite) ? { width: box[2]!, height: box[3]! } : undefined;
  const size = { width: width ?? fromBox?.width ?? 120, height: height ?? fromBox?.height ?? 120 };
  return { viewBox: fromBox ? viewBox! : width && height ? `0 0 ${width} ${height}` : "0 0 160 160", ...size };
}

const FALLBACK_SHAPE = `      <motion.path d="M80 18C114 18 142 46 142 80S114 142 80 142 18 114 18 80 46 18 80 18Z" fill="none" stroke="currentColor" strokeWidth={8} variants={partVariants(0)} />`;

function emitAnimatedSvgComponent(componentName: string, input: ReactEmitterInput): string {
  const { asset, scene } = input;
  const model = componentStateModel(scene);
  const sceneParts = [
    ...new Set(Object.values(model?.clips ?? {}).flatMap((clip) => (clip?.tracks ?? []).map((track) => track.targetPart)))
  ].filter((part) => part !== "*");
  const { drawing, shapes, groups, omissions } = collectShapes(asset?.pathTree ?? [], sceneParts);
  if (shapes.length > MAX_ANIMATED_SHAPES) {
    omissions.unshift(`shapes after the first ${MAX_ANIMATED_SHAPES} are drawn without animation`);
  }
  const { viewBox, width, height } = svgSize(asset);
  const partTables = model
    ? shapes
        .slice(0, MAX_ANIMATED_SHAPES)
        .map(({ node, playedByGroup }) =>
          variantsForPart(model, partTokensOf(node), SVG_VALUES, (part) => !playedByGroup.includes(part))
        )
    : [];

  const declarations = model
    ? `${sceneDeclarations(model)}

const PART_VARIANTS: Variants[] = ${sourceLiteral(
        partTables.length > 0 ? partTables : [variantsForPart(model, ["*"], SVG_VALUES)]
      )};
${groups.length === 0
    ? ""
    : `
const GROUP_VARIANTS: Variants[] = ${sourceLiteral(
          groups.map(({ node, parts }) =>
            variantsForPart(model, partTokensOf(node), SVG_VALUES, (part) => parts.includes(part))
          )
        )};
`}
`
    : "";
  const partVariants = model
    ? `  const partVariants = (index: number): Variants =>
    reducedMotion ? REDUCED_VARIANTS : PART_VARIANTS[index] ?? REDUCED_VARIANTS;${groups.length === 0
      ? ""
      : `
  const groupVariants = (index: number): Variants => (reducedMotion ? {} : GROUP_VARIANTS[index] ?? {});`}`
    : `  const partVariants = (index: number): Variants => ({
    idle: { opacity: 0.88, pathLength: 1, scale: 1, rotate: 0 },
    hover: reducedMotion ? { opacity: 1 } : { opacity: 1, pathLength: 1, scale: 1.012, transition: { ...transition, delay: index * 0.025 } },
    pressed: reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 0.965, transition: { duration: 0.08 } },
    active: reducedMotion ? { opacity: 1 } : { opacity: 1, pathLength: 1, scale: 1.035, transition: { ...transition, delay: index * 0.035 } },
    success: reducedMotion ? { opacity: 1 } : { opacity: 1, scale: [1, 1.08, 1], rotate: [0, 1.5, 0], transition: { duration: 0.62, delay: index * 0.025 } },
    error: reducedMotion ? { opacity: 1 } : { opacity: 1, x: [0, -2, 2, -1, 0], transition: { duration: 0.34 } },
    disabled: { opacity: 0.48, scale: 1 }
  });`;
  const send = model
    ? sceneSendSource(model, "setState")
    : `  const send = React.useCallback((event: MotionEvent) => {
    setState((current) => {
      if (current === "disabled") return current;
      switch (event) {
        case "pointerEnter": return current === "active" ? "active" : "hover";
        case "pointerLeave": return active ? "active" : "idle";
        case "pressIn": return "pressed";
        case "pressOut": return active ? "active" : "hover";
        case "activate": return "active";
        case "success": return "success";
        case "error": return "error";
        case "reset": return "idle";
        default: return current;
      }
    });
  }, [active]);`;

  const bindingNote = scene && scene.bindings.length > 0
    ? `\n * Bindings: ${commentText(scene.bindings.map((binding) => `${binding.property}->${binding.targetPart}`).join(", "))}`
    : "";
  const bindings = emitBindingSurface(scene);
  const runtimeNote = model
    ? `\n * Scene state machine: ${commentText(model.machineName)} (${model.states.join(", ")})`
    : "\n * Runtime: host-code state machine + Framer Motion SVG parts.";
  const omissionNote = omissions.length > 0 ? `\n * Differs from the source SVG: ${omissions.join("; ")}.` : "";

  return `"use client";

import * as React from "react";
import { motion, useReducedMotion, type Variants } from "framer-motion";

type MotionState = ${unionOf(model?.states ?? STANDARD_MOTION_STATES)};
type MotionEvent = ${eventUnion(model)};

const transition = { type: "spring", stiffness: 380, damping: 30 } as const;

${declarations}/**
 * Generated by motion-mcp.
 * Prompt: ${commentText(input.planItem.interactionIdea)}
 * Source asset: ${commentText(asset?.path ?? "unknown")}${bindingNote}${bindings.docNote}${runtimeNote}${omissionNote}
 */
export interface ${componentName}Props
  extends Omit<React.ComponentPropsWithoutRef<typeof motion.svg>, "animate" | "initial" | "transition" | "variants"> {
  active?: boolean;
  motionState?: MotionState;${bindings.propsField}
  onMotionStateChange?: (state: MotionState, event: MotionEvent) => void;
}

export function use${componentName}StateMachine(active = false, controlledState?: MotionState) {
  const restingState: MotionState = active ? ${model ? "ACTIVE_STATE : INITIAL_STATE" : `"active" : "idle"`};
  const [state, setState] = React.useState<MotionState>(controlledState ?? restingState);

  React.useEffect(() => {
    setState(controlledState ?? restingState);
  }, [controlledState, restingState]);

${send}

  return { state: controlledState ?? state, send };
}

export function ${componentName}({
  active = false,
  motionState,${bindings.propsField ? "\n  data," : ""}
  onMotionStateChange,
  ...props
}: ${componentName}Props) {
  const reducedMotion = useReducedMotion();
  const { state, send } = use${componentName}StateMachine(active, motionState);

  const emit = (event: MotionEvent) => {
    send(event);
    onMotionStateChange?.(state, event);
  };${bindings.effectSource}

${partVariants}

  return (
    <motion.svg
      ${jsxAttribute("viewBox", viewBox)}
      width={${width}}
      height={${height}}
      role="img"
      aria-label={${JSON.stringify(scene?.semantics?.label ?? input.planItem.interactionIdea.slice(0, 80))}}${initialProp(model)}
      animate={state}
      onPointerEnter={() => emit("pointerEnter")}
      onPointerLeave={() => emit("pointerLeave")}
      onPointerDown={() => emit("pressIn")}
      onPointerUp={() => emit("pressOut")}
      transition={reducedMotion ? { duration: 0 } : transition}
      style={reducedMotion ? { transform: "none" } : undefined}
      {...props}
    >
${shapes.length > 0 ? emitDrawing(drawing, shapes, groups) : FALLBACK_SHAPE}
    </motion.svg>
  );
}

export default ${componentName};
`;
}

// ---------------------------------------------------------------------------
// Wrapper emitter: motion around an existing component
// ---------------------------------------------------------------------------

function emitMotionEnhancerComponent(componentName: string, input: ReactEmitterInput): string {
  // The wrapper is one element, so it plays the scene's lead part.
  const scene = input.scene ? collapseToWrapperScene(input.scene) : undefined;
  const model = componentStateModel(scene);
  const bindings = emitBindingSurface(scene);

  const declarations = model
    ? `${sceneDeclarations(model)}

const CONTAINER_VARIANTS: Variants = ${sourceLiteral(variantsForPart(model, ["*"], ELEMENT_VALUES))};

`
    : "";
  const variants = model
    ? "reducedMotion ? REDUCED_VARIANTS : CONTAINER_VARIANTS"
    : `{
        idle: { scale: 1, y: 0, filter: "drop-shadow(0 0 0 rgba(91, 124, 250, 0))" },
        hover: reducedMotion ? {} : { scale: 1.018, y: -2, filter: "drop-shadow(0 10px 24px rgba(91, 124, 250, 0.18))" },
        pressed: reducedMotion ? {} : { scale: 0.985, y: 0 },
        active: reducedMotion ? {} : { scale: 1.015, y: -2, filter: "drop-shadow(0 10px 24px rgba(91, 124, 250, 0.24))" },
        success: reducedMotion ? {} : { scale: [1, 1.04, 1], y: [0, -3, 0] },
        error: reducedMotion ? {} : { x: [0, -3, 3, -1, 0] },
        disabled: { opacity: 0.5 }
      }`;
  const send = model
    ? sceneSendSource(model, "setLocalState", "\n    if (motionState) return;")
    : `  const send = React.useCallback((event: MotionEvent) => {
    if (motionState) return;
    if (event === "pointerEnter") setLocalState(active ? "active" : "hover");
    if (event === "pointerLeave") setLocalState(active ? "active" : "idle");
    if (event === "pressIn") setLocalState("pressed");
    if (event === "pressOut") setLocalState(active ? "active" : "hover");
    if (event === "activate") setLocalState("active");
    if (event === "success") setLocalState("success");
    if (event === "error") setLocalState("error");
    if (event === "reset") setLocalState("idle");
  }, [active, motionState]);`;

  return `"use client";

import * as React from "react";
import { motion, useReducedMotion${model ? ", type Variants" : ""} } from "framer-motion";

type MotionState = ${unionOf(model?.states ?? STANDARD_MOTION_STATES)};
type MotionEvent = ${eventUnion(model)};

${declarations}/**
 * Generated by motion-mcp.
 * Prompt: ${commentText(input.planItem.interactionIdea)}
 * Runtime: host-code state machine + Framer Motion wrapper.${model ? `\n * Scene state machine: ${commentText(model.machineName)}.` : ""}${bindings.docNote}
 */
export interface ${componentName}Props {
  children?: React.ReactNode;
  active?: boolean;
  motionState?: MotionState;${bindings.propsField}
  className?: string;
}

export function ${componentName}({ children, active = false, motionState, ${bindings.drivesState ? "data, " : ""}className }: ${componentName}Props) {
  const reducedMotion = useReducedMotion();
  const restingState: MotionState = active ? ${model ? "ACTIVE_STATE : INITIAL_STATE" : `"active" : "idle"`};
  const [localState, setLocalState] = React.useState<MotionState>(restingState);
  const state = motionState ?? localState;

  React.useEffect(() => {
    setLocalState(restingState);
  }, [restingState]);

${send}${bindings.effectSource}

  return (
    <motion.div
      className={className}${initialProp(model)}
      animate={state}
      variants={${variants}}
      onPointerEnter={() => send("pointerEnter")}
      onPointerLeave={() => send("pointerLeave")}
      onPointerDown={() => send("pressIn")}
      onPointerUp={() => send("pressOut")}
      transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 30 }}
    >
      {children}
    </motion.div>
  );
}

export default ${componentName};
`;
}
