import { promises as fs } from "node:fs";
import path from "node:path";
import { emitFlutterAnimation } from "@motion-mcp/emitter-flutter";
import { emitReactAnimation } from "@motion-mcp/emitter-react";
import { emitReactNativeAnimation } from "@motion-mcp/emitter-react-native";
import { emitUnityAnimation } from "@motion-mcp/emitter-unity";
import type {
  AssetIndexResult,
  AssetInfo,
  CodebaseScanResult,
  FileChange,
  FrameworkKind,
  GeneratedMotionDiff,
  MotionPlanResult
} from "@motion-mcp/shared-types";
import { nowIso, stableId } from "@motion-mcp/shared-types";

export async function readDiff(root: string, diffId: string): Promise<GeneratedMotionDiff> {
  const file = path.join(root, ".motion-mcp", "diffs", `${diffId}.json`);
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as GeneratedMotionDiff;
  } catch {
    throw new Error(`Diff ${diffId} was not found. Run generate_animation first.`);
  }
}

/**
 * Id of a diff, seeded only from what it would change. The same request on an
 * unchanged project therefore names the diff that is already staged.
 */
export function diffIdFor(diff: Pick<GeneratedMotionDiff, "componentId" | "framework" | "files">): string {
  // A staged SceneDoc records when it was made; that is metadata, not content.
  const files = diff.files.map(({ path: file, mode, content }) => [
    file,
    mode,
    file.endsWith(".json") ? content.replace(/"(createdAt|sceneId)": "[^"]*"/g, "") : content
  ]);
  return stableId("diff", JSON.stringify([diff.componentId, diff.framework, files]));
}

/** The already staged diff with exactly this content, if there is one. */
export async function findStagedDiff(
  root: string,
  diff: Pick<GeneratedMotionDiff, "componentId" | "framework" | "files">
): Promise<GeneratedMotionDiff | undefined> {
  const staged = await readDiff(root, diffIdFor(diff)).catch(() => undefined);
  // stableId is a short hash, so compare content before trusting it.
  return staged && JSON.stringify(staged.files) === JSON.stringify(diff.files) ? staged : undefined;
}

/**
 * Component a diff's review tools should look at. Some diffs have no single
 * 2D component; the error then says what to call instead.
 */
export async function componentIdForDiff(root: string, diffId: string): Promise<string> {
  const diff = await readDiff(root, diffId);
  if (diff.componentIds?.length) {
    throw new Error(
      `Diff ${diffId} stages ${diff.componentIds.length} components. Call this tool once per componentId: ${diff.componentIds.join(", ")}.`
    );
  }
  if (diffId.startsWith("diff_3d_")) {
    throw new Error(
      `Diff ${diffId} holds 3D skeletal motion, which has no headless renderer here. Read its files with preview_animation and check the motion in your app after apply_motion_diff.`
    );
  }
  return diff.componentId;
}

/** Text of an asset file, or of the staged diff that would create it. */
export async function readAssetSource(root: string, assetPath: string): Promise<string> {
  try {
    return await fs.readFile(path.join(root, assetPath), "utf8");
  } catch {
    const dir = path.join(root, ".motion-mcp", "diffs");
    const staged = (await fs.readdir(dir).catch(() => [])).filter((file) => file.endsWith(".json")).sort();
    for (const file of staged) {
      const diff = await readDiff(root, file.slice(0, -".json".length)).catch(() => undefined);
      const change = diff?.files.find((candidate) => candidate.path === assetPath);
      if (change) return change.content;
    }
    throw new Error(`Asset file missing on disk: ${assetPath}`);
  }
}

export async function writeDiff(root: string, diff: GeneratedMotionDiff): Promise<void> {
  const dir = path.join(root, ".motion-mcp", "diffs");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${diff.diffId}.json`), `${JSON.stringify(diff, null, 2)}\n`, "utf8");
}

export async function loadOptionalJson<T>(root: string, filename: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(path.join(root, ".motion-mcp", filename), "utf8")) as T;
  } catch {
    return undefined;
  }
}

/** Reviewable patch text: whole new files, and hunks for changes to existing ones. */
export function toUnifiedDiff(files: FileChange[]): string {
  return files
    .map((file) => {
      const lines = file.content.replace(/\r?\n$/, "").split(/\r?\n/);
      if (file.mode === "replace" && file.previousContent !== undefined) {
        const before = file.previousContent.replace(/\r?\n$/, "").split(/\r?\n/);
        return `--- a/${file.path}\n+++ b/${file.path}\n${changedHunk(before, lines)}`;
      }
      return `--- /dev/null\n+++ b/${file.path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}`;
    })
    .join("\n");
}

/** One hunk spanning the first to the last changed line, with three lines of context. */
function changedHunk(before: string[], after: string[]): string {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let tail = 0;
  while (
    tail < before.length - start &&
    tail < after.length - start &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail += 1;
  }
  const from = Math.max(0, start - 3);
  const context = Math.min(3, tail);
  // Lines the change leaves alone stay context, even between two edits.
  const body = diffLines(before.slice(start, before.length - tail), after.slice(start, after.length - tail));
  const oldCount = before.length - tail - from + context;
  const newCount = after.length - tail - from + context;
  return [
    `@@ -${from + 1},${oldCount} +${from + 1},${newCount} @@`,
    ...before.slice(from, start).map((line) => ` ${line}`),
    ...body,
    ...after.slice(after.length - tail, after.length - tail + context).map((line) => ` ${line}`)
  ].join("\n");
}

/** Patches only insert lines, so a greedy walk finds the kept ones. */
function diffLines(before: string[], after: string[]): string[] {
  const out: string[] = [];
  let index = 0;
  for (const line of after) {
    if (index < before.length && before[index] === line) {
      out.push(` ${line}`);
      index += 1;
    } else {
      out.push(`+${line}`);
    }
  }
  if (index < before.length) {
    return [...before.map((line) => `-${line}`), ...after.map((line) => `+${line}`)];
  }
  return out;
}

/** Inserts or replaces one asset entry in the project's assets.json index. */
export async function upsertIndexedAsset(root: string, asset: AssetInfo): Promise<void> {
  const existing = await loadOptionalJson<AssetIndexResult>(root, "assets.json");
  const assets = existing?.assets.filter((candidate) => candidate.id !== asset.id) ?? [];
  assets.push(asset);
  const result: AssetIndexResult = {
    rootPath: root,
    assets,
    indexPath: path.join(root, ".motion-mcp", "assets.json"),
    scannedAt: nowIso(),
    warnings: existing?.warnings ?? []
  };
  await fs.mkdir(path.join(root, ".motion-mcp"), { recursive: true });
  await fs.writeFile(path.join(root, ".motion-mcp", "assets.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

/**
 * Every project file a component could be generated for. Names are made unique
 * against this list, not against what happens to be staged, so the order in
 * which components are generated does not change them.
 */
export async function motionTargetFiles(root: string): Promise<string[]> {
  const [assets, plan, scan] = await Promise.all([
    loadOptionalJson<AssetIndexResult>(root, "assets.json"),
    loadOptionalJson<MotionPlanResult>(root, "plan.json"),
    loadOptionalJson<CodebaseScanResult>(root, "scan.json")
  ]);
  const files = [
    ...(assets?.assets ?? []).map((asset) => asset.path),
    ...(plan?.plan ?? []).map((item) => item.file),
    ...(scan?.componentFiles ?? []).map((component) => component.path)
  ];
  return [...new Set(files)].filter((file) => !file.startsWith(".motion-mcp/generated/"));
}

export function emitForFramework(
  framework: FrameworkKind,
  input: Parameters<typeof emitReactAnimation>[0]
): FileChange[] {
  if (framework === "next" || framework === "react" || framework === "unknown") {
    return emitReactAnimation(input);
  }
  if (framework === "react-native" || framework === "expo") {
    return emitReactNativeAnimation(input);
  }
  if (framework === "flutter") {
    return emitFlutterAnimation(input);
  }
  if (framework === "unity") {
    return emitUnityAnimation(input);
  }
  return emitReactAnimation(input);
}
