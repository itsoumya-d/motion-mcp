import type { MotionSequence3D, SmplxSkeleton, SmplxFrame, JointRotation } from "@motion-mcp/shared-types";
import { quaternionMultiply } from "@motion-mcp/kimodo-bridge";
import type { BvhData, BvhJoint } from "./types.js";

type Vector3 = [number, number, number];
type Quaternion = [number, number, number, number];

function parseHierarchy(lines: string[], lineIndex: { val: number }): BvhJoint | null {
  if (lineIndex.val >= lines.length) return null;

  let line = lines[lineIndex.val]!.trim();
  let name = "Root";

  if (line.startsWith("ROOT") || line.startsWith("JOINT")) {
    name = line.replace(/^(ROOT|JOINT)\s+/, "") || "Joint";
  } else if (line.startsWith("End Site")) {
    name = "EndSite";
  }

  lineIndex.val++;
  if (lines[lineIndex.val]?.trim() !== "{") {
    throw new Error("Expected {");
  }
  lineIndex.val++;

  let offset: [number, number, number] = [0, 0, 0];
  let channels: string[] = [];
  const children: BvhJoint[] = [];

  while (lineIndex.val < lines.length) {
    line = lines[lineIndex.val]!.trim();

    if (line.startsWith("OFFSET")) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      offset = [parts[0] || 0, parts[1] || 0, parts[2] || 0];
    } else if (line.startsWith("CHANNELS")) {
      channels = line.split(/\s+/).slice(2);
    } else if (line.startsWith("JOINT") || line.startsWith("End Site")) {
      const child = parseHierarchy(lines, lineIndex);
      if (child) children.push(child);
      continue;
    } else if (line === "}") {
      lineIndex.val++;
      break;
    }
    lineIndex.val++;
  }

  return { name, offset, channels, children };
}

export function parseBvh(content: string): BvhData {
  const lines = content.split(/\r?\n/);
  const lineIndex = { val: 0 };

  let hierarchy: BvhJoint | null = null;
  let frameCount = 0;
  let frameTime = 0;
  const frames: number[][] = [];

  while (lineIndex.val < lines.length) {
    const line = lines[lineIndex.val]!.trim();
    if (line === "HIERARCHY") {
      lineIndex.val++;
      hierarchy = parseHierarchy(lines, lineIndex);
    } else if (line === "MOTION") {
      lineIndex.val++;
      while (lineIndex.val < lines.length) {
        const motionLine = lines[lineIndex.val]!.trim();
        if (motionLine.startsWith("Frames:")) {
          frameCount = parseInt(motionLine.split(":")[1]!.trim(), 10);
        } else if (motionLine.startsWith("Frame Time:")) {
          frameTime = parseFloat(motionLine.split(":")[1]!.trim());
        } else if (motionLine.length > 0) {
          frames.push(motionLine.split(/\s+/).map(Number));
        }
        lineIndex.val++;
      }
    } else {
      lineIndex.val++;
    }
  }

  if (!hierarchy) throw new Error("No hierarchy found in BVH");

  return { hierarchy, frameCount, frameTime, frames };
}

export function bvhToMotionSequence(bvh: BvhData): MotionSequence3D {
  const fps = bvh.frameTime > 0 ? Math.round(1 / bvh.frameTime) : 30;
  const frameCount = bvh.frameCount;
  const durationMs = (frameCount / fps) * 1000;

  // Depth-first is also the order in which a motion row lists the channels.
  const joints: Array<{ joint: BvhJoint; parentIndex: number }> = [];
  const visit = (joint: BvhJoint, parentIndex: number): void => {
    if (joint.name === "EndSite" && joint.channels.length === 0) return;
    const index = joints.push({ joint, parentIndex }) - 1;
    for (const child of joint.children) visit(child, index);
  };
  visit(bvh.hierarchy, -1);

  const skeleton: SmplxSkeleton = {
    joints: joints.map(({ joint, parentIndex }, index) => ({
      name: joint.name as SmplxSkeleton["joints"][number]["name"],
      index,
      parentIndex
    }))
  };

  const frames: SmplxFrame[] = [];
  for (let i = 0; i < frameCount; i++) {
    const row = bvh.frames[i] ?? [];
    let column = 0;
    let rootTranslation: Vector3 = [0, 0, 0];
    const jointRotations = joints.map(({ joint, parentIndex }, jointIndex): JointRotation => {
      const position: Vector3 = [0, 0, 0];
      let quaternion: Quaternion = [0, 0, 0, 1];
      for (const channel of joint.channels) {
        const value = row[column++] ?? 0;
        const axis = "XYZ".indexOf(channel.charAt(0).toUpperCase());
        if (axis < 0) continue;
        if (/position$/i.test(channel)) position[axis] = value;
        // Rotations compose in the order the file lists them.
        else if (/rotation$/i.test(channel)) quaternion = quaternionMultiply(quaternion, axisRotation(axis, value));
      }
      if (parentIndex < 0) rootTranslation = position;
      return { jointIndex, jointName: joint.name as JointRotation["jointName"], quaternion };
    });
    frames.push({ frameIndex: i, rootTranslation, jointRotations });
  }

  return {
    sequenceId: `bvh_${Date.now()}`,
    prompt: "Imported BVH motion",
    fps,
    frameCount,
    durationMs,
    skeleton,
    frames
  };
}

/**
 * Nominal rest offsets from the parent joint, in metres (Y up, T-pose). A
 * MotionSequence3D carries rotations but no rest pose, and BVH requires one.
 */
const REST_OFFSETS: Record<string, Vector3> = {
  pelvis: [0, 0, 0],
  left_hip: [0.09, -0.08, 0],
  right_hip: [-0.09, -0.08, 0],
  spine1: [0, 0.11, 0],
  left_knee: [0, -0.4, 0],
  right_knee: [0, -0.4, 0],
  spine2: [0, 0.13, 0],
  left_ankle: [0, -0.42, 0],
  right_ankle: [0, -0.42, 0],
  spine3: [0, 0.06, 0],
  left_foot: [0, -0.06, 0.12],
  right_foot: [0, -0.06, 0.12],
  neck: [0, 0.21, 0],
  left_shoulder: [0.17, 0.13, 0],
  right_shoulder: [-0.17, 0.13, 0],
  head: [0, 0.09, 0.02],
  left_elbow: [0.26, 0, 0],
  right_elbow: [-0.26, 0, 0],
  left_wrist: [0.25, 0, 0],
  right_wrist: [-0.25, 0, 0],
  left_hand: [0.08, 0, 0],
  right_hand: [-0.08, 0, 0]
};

/** Serializes the full skeleton with one ZXY rotation per joint and the root's position. */
export function motionSequenceToBvh(motion: MotionSequence3D): string {
  const fps = motion.fps || 30;
  const { joints } = motion.skeleton;
  const childrenOf = (index: number) => joints.filter((joint) => joint.parentIndex === index);
  const order: typeof joints = [];
  const lines: string[] = ["HIERARCHY"];
  const write = (joint: (typeof joints)[number], depth: number): void => {
    order.push(joint);
    const pad = "  ".repeat(depth);
    const isRoot = depth === 0;
    const offset = REST_OFFSETS[joint.name] ?? (isRoot ? [0, 0, 0] : [0, 0.1, 0]);
    lines.push(
      `${pad}${isRoot ? "ROOT" : "JOINT"} ${joint.name}`,
      `${pad}{`,
      `${pad}  OFFSET ${offset.map((value) => value.toFixed(4)).join(" ")}`,
      `${pad}  CHANNELS ${isRoot ? "6 Xposition Yposition Zposition" : "3"} Zrotation Xrotation Yrotation`
    );
    const children = childrenOf(joint.index);
    for (const child of children) write(child, depth + 1);
    if (children.length === 0) {
      lines.push(`${pad}  End Site`, `${pad}  {`, `${pad}    OFFSET 0.0000 0.0500 0.0000`, `${pad}  }`);
    }
    lines.push(`${pad}}`);
  };
  const root = joints.find((joint) => joint.parentIndex < 0);
  if (!root) throw new Error("The motion has no root joint, so it cannot be written as BVH.");
  write(root, 0);

  lines.push("MOTION", `Frames: ${motion.frameCount}`, `Frame Time: ${(1 / fps).toFixed(6)}`);
  for (const frame of motion.frames) {
    const rotations = new Map(frame.jointRotations.map((rotation) => [rotation.jointName as string, rotation.quaternion]));
    const values = [
      ...frame.rootTranslation,
      ...order.flatMap((joint) => toZxyDegrees(rotations.get(joint.name) ?? [0, 0, 0, 1]))
    ];
    lines.push(values.map((value) => value.toFixed(4)).join(" "));
  }
  return `${lines.join("\n")}\n`;
}

function axisRotation(axis: number, degrees: number): Quaternion {
  const half = (degrees * Math.PI) / 360;
  const quaternion: Quaternion = [0, 0, 0, Math.cos(half)];
  quaternion[axis] = Math.sin(half);
  return quaternion;
}

/** Angles of the decomposition R = Rz · Rx · Ry, in the order BVH lists them. */
function toZxyDegrees([x, y, z, w]: readonly [number, number, number, number]): Vector3 {
  const sinX = Math.max(-1, Math.min(1, 2 * (y * z + w * x)));
  const degrees = (radians: number): number => (radians * 180) / Math.PI;
  if (Math.abs(sinX) > 0.99999) {
    // Gimbal lock: Y and Z turn about the same axis, so give it all to Z.
    return [degrees(Math.atan2(2 * (x * y + w * z), 1 - 2 * (y * y + z * z))), degrees(Math.asin(sinX)), 0];
  }
  return [
    degrees(Math.atan2(2 * (w * z - x * y), 1 - 2 * (x * x + z * z))),
    degrees(Math.asin(sinX)),
    degrees(Math.atan2(2 * (w * y - x * z), 1 - 2 * (x * x + y * y)))
  ];
}
