import type { SvgNodeInfo } from "@motion-mcp/shared-types";
import { IDENTITY, nodeBounds, parseSvgDocument, type Matrix } from "@motion-mcp/svg-parser";
import type { Frame } from "./player.js";

/**
 * Applies a sampled frame to a static SVG source and serializes the result.
 *
 * Matching follows the same convention as emitters: "*" targets a single root
 * wrapper group; named parts match by nodeId / id / semanticLabel / roleGuess
 * tokens. Transform properties compose into one prepended transform attribute,
 * and turn and scale around the centre of the part, like the animated-SVG and
 * Lottie exports.
 */
export function applyFrame(sourceSvg: string, frame: Frame): string {
  const parsed = parseSvgDocument(sourceSvg);
  if (parsed.roots.length === 0) return sourceSvg;
  const root = parsed.roots[0]!;
  applyFrameToTree(root, frame);
  return serializeNodes(parsed.roots);
}

export function applyFrameToTree(root: SvgNodeInfo, frame: Frame): void {
  // Measure first: once a parent moves, its children's boxes are stale.
  const pending: Array<() => void> = [];
  const visit = (node: SvgNodeInfo, parent: Matrix, taken: string[]): void => {
    const tokens = partTokens(node);
    // A part inside a part that already plays this track must not play it twice.
    const parts = Object.keys(frame).filter((part) => part !== "*" && !taken.includes(part) && tokensMatch(part, tokens));
    if (parts.length > 0) {
      const props = Object.assign({}, ...parts.map((part) => frame[part])) as FrameProps;
      const pivot = centreIn(node, parent);
      pending.push(() => applyProps(node, props, pivot));
    }
    const own = (node.resolvedTransform as Matrix | undefined) ?? IDENTITY;
    for (const child of node.children) visit(child, own, [...taken, ...parts]);
  };
  visit(root, IDENTITY, []);

  const wildcard = frame["*"];
  if (wildcard && Object.keys(wildcard).length > 0) {
    const wrapper: SvgNodeInfo = { nodeId: "motion-root", tag: "g", roleGuess: "group", attrs: {}, children: root.children };
    applyProps(wrapper, wildcard, centreIn(root, IDENTITY));
    root.children = [wrapper];
  }
  for (const apply of pending) apply();
}

type FrameProps = Record<string, number | string | number[]>;

/** Centre of what a node draws, in the coordinates its `transform` attribute lives in. */
function centreIn(node: SvgNodeInfo, parent: Matrix): [number, number] {
  const box = nodeBounds(node);
  if (!box) return [0, 0];
  const x = (box.minX + box.maxX) / 2 - parent[4];
  const y = (box.minY + box.maxY) / 2 - parent[5];
  const determinant = parent[0] * parent[3] - parent[1] * parent[2];
  if (determinant === 0) return [0, 0];
  return [(parent[3] * x - parent[2] * y) / determinant, (parent[0] * y - parent[1] * x) / determinant];
}

function applyProps(node: SvgNodeInfo, props: FrameProps, [px, py]: [number, number]): void {
  const attrs = { ...node.attrs };
  const tx = toNum(props.translateX ?? props.x) ?? 0;
  const ty = toNum(props.translateY ?? props.y) ?? 0;
  const scale = toNum(props.scale);
  const sx = toNum(props.scaleX);
  const sy = toNum(props.scaleY);
  const rotate = toNum(props.rotate);

  const turns: string[] = [];
  if (rotate) turns.push(`rotate(${round(rotate)})`);
  if (scale !== undefined || sx !== undefined || sy !== undefined) {
    const sxv = round(sx ?? scale ?? 1);
    const syv = round(sy ?? scale ?? sx ?? 1);
    if (!(sxv === 1 && syv === 1)) turns.push(`scale(${sxv} ${syv})`);
  }
  const pivoted = turns.length > 0 && (px !== 0 || py !== 0);
  const parts: string[] = [];
  if (tx !== 0 || ty !== 0) parts.push(`translate(${round(tx)} ${round(ty)})`);
  if (pivoted) parts.push(`translate(${round(px)} ${round(py)})`);
  parts.push(...turns);
  if (pivoted) parts.push(`translate(${round(-px)} ${round(-py)})`);

  if (parts.length > 0) {
    const motion = parts.join(" ");
    attrs.transform = attrs.transform ? `${motion} ${attrs.transform}` : motion;
  }

  const opacityProp = toNum(props.opacity as number | undefined);
  if (opacityProp !== undefined) {
    const existing = Number.parseFloat(attrs.opacity ?? "1");
    const base = Number.isFinite(existing) ? existing : 1;
    attrs.opacity = String(round(base * opacityProp));
  }

  for (const paint of ["fill", "stroke"] as const) {
    const value = props[paint];
    if (typeof value === "string") attrs[paint] = value;
  }
  const strokeWidth = toNum(props.strokeWidth as number | undefined);
  if (strokeWidth !== undefined) attrs["stroke-width"] = String(round(strokeWidth));

  node.attrs = attrs;
}

export function partTokens(node: SvgNodeInfo): string[] {
  return [node.nodeId, node.id ?? "", node.semanticLabel ?? "", node.roleGuess]
    .filter(Boolean)
    .map((token) => token.toLowerCase());
}

export function tokensMatch(targetPart: string, tokens: string[]): boolean {
  const needle = targetPart.toLowerCase();
  return tokens.some((token) => token.includes(needle) || needle.includes(token));
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

const RAW_TEXT_TAGS = new Set(["style", "script"]);
const TEXT_TAGS = new Set(["text", "tspan", "title", "desc"]);

export function serializeNodes(nodes: SvgNodeInfo[]): string {
  return nodes.map(serializeNode).join("");
}

export function serializeNode(node: SvgNodeInfo): string {
  const tag = node.tag;
  const attrs = Object.entries(node.attrs)
    .map(([key, value]) => `${key}="${escapeAttr(String(value))}"`)
    .join(" ");
  const open = `<${tag}${attrs ? ` ${attrs}` : ""}`;

  if (RAW_TEXT_TAGS.has(tag)) {
    return `${open}>${node.textContent ?? ""}</${tag}>`;
  }
  if (node.textContent !== undefined && node.textContent.length > 0) {
    return `${open}>${escapeText(node.textContent)}</${tag}>`;
  }
  if (node.children.length === 0) {
    return `${open}/>`;
  }
  const inner = node.children.map(serializeNode).join("");
  return `${open}>${inner}</${tag}>`;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function toNum(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}
