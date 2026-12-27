import type { SvgNodeInfo } from "@motion-mcp/shared-types";
import { pathToBezier } from "./path-bezier.js";
import { IDENTITY, applyMatrix, type Matrix } from "./transforms.js";

export interface SvgBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Box around everything a node draws, in the coordinates of the SVG root.
 * This is the shape's own geometry: strokes, filters and clips are not
 * counted, which is also how CSS `transform-box: fill-box` measures it.
 */
export function nodeBounds(node: SvgNodeInfo): SvgBounds | null {
  const points: Array<[number, number]> = [];
  collect(node, points);
  if (points.length === 0) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function collect(node: SvgNodeInfo, points: Array<[number, number]>): void {
  if (node.hidden) return;
  const matrix = (node.resolvedTransform as Matrix | undefined) ?? IDENTITY;
  for (const [x, y] of localPoints(node)) points.push(applyMatrix(matrix, x, y));
  for (const child of node.children) collect(child, points);
}

function localPoints(node: SvgNodeInfo): Array<[number, number]> {
  const num = (name: string): number => Number.parseFloat(node.attrs[name] ?? "") || 0;
  switch (node.tag) {
    case "rect":
    case "image":
      return corners(num("x"), num("y"), num("x") + num("width"), num("y") + num("height"));
    case "circle":
      return corners(num("cx") - num("r"), num("cy") - num("r"), num("cx") + num("r"), num("cy") + num("r"));
    case "ellipse":
      return corners(num("cx") - num("rx"), num("cy") - num("ry"), num("cx") + num("rx"), num("cy") + num("ry"));
    case "line":
      return [[num("x1"), num("y1")], [num("x2"), num("y2")]];
    case "polygon":
    case "polyline": {
      const values = (node.attrs.points ?? "").match(/[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g)?.map(Number) ?? [];
      return pairs(values);
    }
    case "path":
      return pathToBezier(node.attrs.d ?? "").flatMap(({ v, i, o }) =>
        v.flatMap((point, index) => {
          const next = v[index + 1];
          if (!next) return [point as [number, number]];
          const c1 = [point[0]! + o[index]![0]!, point[1]! + o[index]![1]!];
          const c2 = [next[0]! + i[index + 1]![0]!, next[1]! + i[index + 1]![1]!];
          return [point as [number, number], ...cubicExtremes(point, c1, c2, next)];
        })
      );
    default:
      return [];
  }
}

function corners(x1: number, y1: number, x2: number, y2: number): Array<[number, number]> {
  return [[x1, y1], [x2, y1], [x1, y2], [x2, y2]];
}

function pairs(values: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let index = 0; index + 1 < values.length; index += 2) out.push([values[index]!, values[index + 1]!]);
  return out;
}

/** Points where a cubic turns around on either axis. */
function cubicExtremes(p0: number[], p1: number[], p2: number[], p3: number[]): Array<[number, number]> {
  const at = (t: number, axis: number): number => {
    const u = 1 - t;
    return u * u * u * p0[axis]! + 3 * u * u * t * p1[axis]! + 3 * u * t * t * p2[axis]! + t * t * t * p3[axis]!;
  };
  return [0, 1].flatMap((axis) => {
    const a = -p0[axis]! + 3 * p1[axis]! - 3 * p2[axis]! + p3[axis]!;
    const b = 2 * (p0[axis]! - 2 * p1[axis]! + p2[axis]!);
    const c = p1[axis]! - p0[axis]!;
    return roots(a, b, c)
      .filter((t) => t > 0 && t < 1)
      .map((t): [number, number] => [at(t, 0), at(t, 1)]);
  });
}

function roots(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < 1e-9) return Math.abs(b) < 1e-9 ? [] : [-c / b];
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const root = Math.sqrt(discriminant);
  return [(-b + root) / (2 * a), (-b - root) / (2 * a)];
}
