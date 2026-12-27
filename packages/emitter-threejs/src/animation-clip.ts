import type { SceneArtboard, SceneTrack } from "@motion-mcp/scene-graph";

/** Scene properties that map onto one component of a three.js vector or Euler. */
const COMPONENT_BINDINGS: Record<string, { path: string; degrees?: boolean }> = {
  translateX: { path: "position[x]" },
  translateY: { path: "position[y]" },
  translateZ: { path: "position[z]" },
  x: { path: "position[x]" },
  y: { path: "position[y]" },
  rotate: { path: "rotation[z]", degrees: true },
  rotateX: { path: "rotation[x]", degrees: true },
  rotateY: { path: "rotation[y]", degrees: true },
  rotateZ: { path: "rotation[z]", degrees: true },
  scaleX: { path: "scale[x]" },
  scaleY: { path: "scale[y]" },
  scaleZ: { path: "scale[z]" },
  opacity: { path: "material.opacity" }
};

/** One `const <prefix>Clip<n> = new THREE.AnimationClip(...)` per scene clip. */
export function clipDeclarations(scene: SceneArtboard | undefined, prefix: string): { names: string[]; source: string } {
  const clips = Object.values(scene?.clips ?? {});
  const names = clips.map((_, index) => `${prefix}${index}`);
  const source = clips
    .map((clip, index) => {
      const tracks = clip.tracks.flatMap((track) => keyframeTrackSource(track, nodeNameFor(track.targetPart, scene)));
      const skipped = clip.tracks.length - tracks.length;
      const note = skipped > 0 ? `// ${skipped} track(s) have no three.js equivalent and were left out.\n` : "";
      return `${note}const ${names[index]} = new THREE.AnimationClip(${JSON.stringify(clip.name)}, ${seconds(clip.durationMs)}, [\n${tracks.map((track) => `  ${track}`).join(",\n")}\n]);`;
    })
    .join("\n\n");
  return { names, source };
}

function keyframeTrackSource(track: SceneTrack, node: string): string[] {
  const keys = [...track.keys].sort((a, b) => a.t - b.t);
  if (keys.length === 0) return [];
  const times = keys.map((key) => seconds(key.t)).join(", ");
  const create = (type: string, path: string, values: number[]): string[] => [
    `new THREE.${type}(${JSON.stringify(`${node}.${path}`)}, [${times}], [${values.map((value) => Number(value.toFixed(4))).join(", ")}])`
  ];
  if (track.property === "quaternion") {
    return create(
      "QuaternionKeyframeTrack",
      "quaternion",
      keys.flatMap((key) => (Array.isArray(key.value) && key.value.length === 4 ? key.value : [0, 0, 0, 1]))
    );
  }
  const values = keys.map((key) => key.value);
  if (!values.every((value): value is number => typeof value === "number")) return [];
  if (track.property === "scale") {
    return create("VectorKeyframeTrack", "scale", values.flatMap((value) => [value, value, value]));
  }
  const binding = COMPONENT_BINDINGS[track.property];
  if (!binding) return [];
  return create(
    "NumberKeyframeTrack",
    binding.path,
    binding.degrees ? values.map((value) => (value * Math.PI) / 180) : values
  );
}

/**
 * three.js binds tracks by node name, so internal bone ids have to become the
 * joint names a model carries. "*" is the animated root itself.
 */
function nodeNameFor(targetPart: string, scene: SceneArtboard | undefined): string {
  if (targetPart === "*") return "";
  const bone = scene?.rig?.bones.find((candidate) => candidate.boneId === targetPart);
  return (bone?.name ?? targetPart).replace(/\s/g, "_").replace(/[[\].:/]/g, "");
}

function seconds(ms: number): number {
  return Number((ms / 1000).toFixed(4));
}

/** Header line naming the joints a model needs, since a mismatch only shows as a still character. */
export function jointNote(scene: SceneArtboard | undefined): string {
  const joints = [
    ...new Set(
      Object.values(scene?.clips ?? {}).flatMap((clip) =>
        clip.tracks.filter((track) => track.property === "quaternion").map((track) => nodeNameFor(track.targetPart, scene))
      )
    )
  ];
  return joints.length > 0
    ? `\n * Tracks bind by joint name; the model needs: ${joints.join(", ")}. Use retarget_motion for other rigs.`
    : "";
}
