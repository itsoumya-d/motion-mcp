import type { SceneArtboard, SceneClip, SceneStateMachine, SceneTrack } from "./types.js";

/**
 * What a generated component can implement of a SceneArtboard: one state
 * machine, its clips keyed by code-safe state names, and a transition table
 * that always leads back to rest. Shared by every framework emitter, so the
 * same scene cannot mean different states in different targets.
 */
export interface ComponentStateModel {
  machineName: string;
  /** Normalized, de-duplicated state names in scene order. */
  states: string[];
  initialState: string;
  /** State the host's `active` prop maps to, when the scene has one. */
  activeState?: string;
  hoverState?: string;
  pressedState?: string;
  successState?: string;
  errorState?: string;
  disabledState?: string;
  /** state (or "*") -> event -> next state. A state's own edge beats "*". */
  transitions: Record<string, Record<string, string>>;
  clips: Record<string, SceneClip>;
}

export interface ComponentStateModelOptions {
  /** False for touch-only targets, where no pointerLeave ever ends a hover. */
  hover?: boolean;
}

/** Scene vocabulary for the gestures that runtimes report as pressIn/pressOut. */
const EVENT_ALIASES: Record<string, string> = { press: "pressIn", release: "pressOut" };

const GESTURE_EVENTS = new Set(["pointerEnter", "pointerLeave", "pressIn", "pressOut"]);

const ANY_STATE = "*";

/** Code-safe state key: lower-case alphanumerics only. */
export function normalizeStateName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "idle";
}

export function componentStateModel(
  scene: SceneArtboard | undefined,
  options: ComponentStateModelOptions = {}
): ComponentStateModel | null {
  const machine = scene?.stateMachines[0];
  if (!scene || !machine || machine.states.length === 0) return null;

  const idToName = new Map(machine.states.map((state) => [state.stateId, normalizeStateName(state.name)]));
  const states = [...new Set(idToName.values())];
  const initialState = idToName.get(machine.initialStateId) ?? states[0]!;

  const clips: Record<string, SceneClip> = {};
  for (const state of machine.states) {
    const name = idToName.get(state.stateId)!;
    const clip = state.clipId ? scene.clips[state.clipId] : undefined;
    if (clip && !clips[name]) clips[name] = { ...clip, loop: clip.loop || Boolean(state.loop) };
  }

  const transitions: Record<string, Record<string, string>> = {};
  const connect = (from: string, event: string, to: string): void => {
    transitions[from] ??= {};
    transitions[from][event] ??= to;
  };
  for (const transition of machine.transitions) {
    if (!transition.event) continue;
    const from = transition.fromStateId === ANY_STATE ? ANY_STATE : idToName.get(transition.fromStateId);
    const to = idToName.get(transition.toStateId);
    if (!from || !to) continue;
    connect(from, EVENT_ALIASES[transition.event] ?? transition.event, to);
  }

  const find = (exact: string, pattern: RegExp): string | undefined =>
    states.includes(exact) ? exact : states.find((state) => pattern.test(state));
  const model: ComponentStateModel = {
    machineName: machine.name,
    states,
    initialState,
    activeState: find("active", /^(active|selected|liked)/),
    hoverState: find("hover", /^(hover|focused)/),
    pressedState: find("pressed", /^press/),
    successState: find("success", /^success/),
    errorState: find("error", /^error/),
    disabledState: find("disabled", /^disabled/),
    transitions,
    clips
  };
  closeTransitionGaps(model, options.hover ?? true);
  return model;
}

/**
 * Researched machines describe the interesting edges and leave the way back
 * implicit. A component needs it spelled out: without these fallbacks a press
 * or an error strands the UI in that state for good. Edges the scene defines
 * are never replaced.
 */
function closeTransitionGaps(model: ComponentStateModel, hover: boolean): void {
  const { transitions, initialState } = model;
  const targetsOf = (event: string): string[] => [
    ...new Set(Object.values(transitions).map((edges) => edges[event]).filter((to): to is string => Boolean(to)))
  ];
  const fallback = (from: string, event: string, to: string): void => {
    if (transitions[from]?.[event] ?? transitions[ANY_STATE]?.[event]) return;
    (transitions[from] ??= {})[event] = to;
  };

  // Some researched layers name their gesture states but draw no edges to them.
  if (model.hoverState && targetsOf("pointerEnter").length === 0) fallback(initialState, "pointerEnter", model.hoverState);
  if (model.pressedState && targetsOf("pressIn").length === 0) fallback(initialState, "pressIn", model.pressedState);
  const hovered = targetsOf("pointerEnter");
  const pressed = targetsOf("pressIn");
  for (const state of pressed) fallback(state, "pressOut", (hover ? hovered[0] : undefined) ?? initialState);
  // States a gesture put us in end with that gesture. States the app set
  // (error, success, loading) stay until the app resets them.
  const gestured = new Set([...hovered, ...pressed, ...targetsOf("pressOut")]);
  gestured.delete(initialState);
  for (const state of gestured) fallback(state, "pointerLeave", initialState);
  if (pressed[0]) {
    for (const state of [initialState, ...gestured]) {
      if (!pressed.includes(state)) fallback(state, "pressIn", pressed[0]);
    }
  }

  // Inputs the host drives from app state must land whatever is on screen.
  const loading = model.states.find((state) => /^(loading|sending|pending|reserving)/.test(state));
  const activated = model.activeState ?? loading;
  if (activated) fallback(ANY_STATE, "activate", activated);
  if (model.successState) fallback(ANY_STATE, "success", model.successState);
  if (model.errorState) fallback(ANY_STATE, "error", model.errorState);
  fallback(ANY_STATE, "reset", initialState);
}

// ---------------------------------------------------------------------------
// Choosing and shaping the machine a component implements
// ---------------------------------------------------------------------------

/**
 * Puts the best-scoring state machine first. Emitters, critic, capture, and
 * player all read `stateMachines[0]`, so this one choice keeps the code that
 * ships and the scene that gets reviewed the same. Ties keep scene order.
 */
export function focusStateMachine(
  scene: SceneArtboard,
  score: (machine: SceneStateMachine) => number
): SceneArtboard {
  let bestIndex = 0;
  let bestScore = -Infinity;
  for (const [index, machine] of scene.stateMachines.entries()) {
    const value = score(machine);
    if (value > bestScore) {
      bestIndex = index;
      bestScore = value;
    }
  }
  if (bestIndex === 0) return scene;
  const chosen = scene.stateMachines[bestIndex]!;
  return {
    ...scene,
    stateMachines: [chosen, ...scene.stateMachines.filter((machine) => machine !== chosen)]
  };
}

/** Clips of a machine's states, for judging how well it fits an artwork. */
export function machineClips(scene: SceneArtboard, machine: SceneStateMachine): SceneClip[] {
  return machine.states.flatMap((state) => {
    const clip = state.clipId ? scene.clips[state.clipId] : undefined;
    return clip ? [clip] : [];
  });
}

/** How much of a machine a pointer can drive: its hover and press edges. */
export function gestureScore(machine: SceneStateMachine): number {
  return machine.transitions.filter((transition) =>
    GESTURE_EVENTS.has(EVENT_ALIASES[transition.event ?? ""] ?? transition.event ?? "")
  ).length;
}

/**
 * Projects a multi-part scene onto the single element that wraps a host
 * component. Each property follows its lead part (or an existing "*" track)
 * with the per-part stagger removed. Idempotent.
 */
export function collapseToWrapperScene(scene: SceneArtboard): SceneArtboard {
  const clips = Object.fromEntries(
    Object.entries(scene.clips).map(([clipId, clip]) => [clipId, { ...clip, tracks: leadTracks(clip.tracks) }])
  );
  return { ...scene, clips };
}

function leadTracks(tracks: SceneTrack[]): SceneTrack[] {
  const byProperty = new Map<string, SceneTrack>();
  for (const track of tracks) {
    const current = byProperty.get(track.property);
    if (!current || (track.targetPart === ANY_STATE && current.targetPart !== ANY_STATE)) {
      byProperty.set(track.property, track);
    }
  }
  return [...byProperty.values()].map((track) => {
    const offset = track.targetPart === ANY_STATE ? 0 : track.keys[0]?.t ?? 0;
    return {
      ...track,
      targetPart: ANY_STATE,
      keys: offset === 0 ? track.keys : track.keys.map((key) => ({ ...key, t: key.t - offset }))
    };
  });
}
