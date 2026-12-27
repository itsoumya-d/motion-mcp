import {
  clipOf,
  lanesOf,
  sampleLane,
  trackOf,
  valueAt,
  type Finding,
  type LaneSpec,
  type SceneDoc,
  TIME_STEP_MS
} from "./logic";
import { el, svgEl } from "./dom";

/** Room at both ends of a plot, so a key at 0 ms still has a full touch target. */
const PAD_X = 26;
const PAD_Y = 20;
const SAMPLES = 300;
const SETTLE_MS = 420;
const MARK = 9;

export interface KeyRef {
  lane: number;
  key: number;
}

export interface LanesView {
  doc: SceneDoc;
  /** The scene before the last repair, drawn faintly behind. */
  before: SceneDoc | null;
  findings: Finding[];
  selected: KeyRef;
}

export interface LanesEvents {
  onEdit(ref: KeyRef, change: { t: number; value: number }): void;
  onSelect(ref: KeyRef): void;
}

export function formatValue(spec: LaneSpec, value: number): string {
  // A real minus sign, and never "-0".
  const text = value.toFixed(spec.digits).replace(/^-(0(?:\.0+)?)$/, "$1").replace("-", "\u2212");
  return spec.unit === "×" ? `${text}×` : spec.unit ? `${text} ${spec.unit}` : text;
}

/** One lane per track: the sampled curve, its keys, and the critic's marks on it. */
export class Lanes {
  private readonly lanes: Lane[];
  private animation = 0;

  constructor(host: HTMLElement, doc: SceneDoc, events: LanesEvents) {
    this.lanes = lanesOf(doc).map((spec, index) => new Lane(index, spec, clipOf(doc).durationMs, events));
    host.replaceChildren(...this.lanes.map((lane) => lane.root));
    const observer = new ResizeObserver(() => {
      for (const lane of this.lanes) lane.resize();
    });
    for (const lane of this.lanes) observer.observe(lane.plot);
  }

  /** `settle` slides the curves from where they were to where they now are. */
  render(view: LanesView, settle: boolean): void {
    cancelAnimationFrame(this.animation);
    for (const lane of this.lanes) lane.update(view, settle);
    if (!settle) return;
    const start = performance.now();
    const step = (now: number): void => {
      const progress = Math.min(1, (now - start) / SETTLE_MS);
      for (const lane of this.lanes) lane.settle(1 - (1 - progress) ** 3);
      if (progress < 1) this.animation = requestAnimationFrame(step);
    };
    this.animation = requestAnimationFrame(step);
  }

  seek(timeMs: number): void {
    for (const lane of this.lanes) lane.seek(timeMs);
  }

  focusKey({ lane, key }: KeyRef): void {
    this.lanes[lane]?.focusKey(key);
  }

  highlight(finding: Finding | null): void {
    for (const lane of this.lanes) lane.highlight(finding);
  }
}

class Lane {
  readonly root: HTMLElement;
  readonly plot: HTMLElement;
  private readonly svg = svgEl("svg", { "aria-hidden": "true" });
  private readonly curve = svgEl("path", { class: "curve" });
  private readonly overLimit = svgEl("path", { class: "curve over-limit" });
  private readonly readout: HTMLElement;
  private readonly playhead = el("div", { class: "playhead" });
  private readonly keys: HTMLElement[] = [];
  private view: LanesView | null = null;
  private samples: number[] = [];
  private from: number[] = [];
  private width = 0;
  private height = 0;
  private timeMs = 0;

  constructor(
    private readonly index: number,
    private readonly spec: LaneSpec,
    private readonly durationMs: number,
    private readonly events: LanesEvents
  ) {
    this.readout = el("span", { class: "num readout", "aria-hidden": "true" });
    this.plot = el("div", { class: "plot" });
    this.plot.append(this.svg, this.playhead);
    this.root = el(
      "div",
      { class: "lane lane-grid", role: "group", "aria-label": `${spec.label} keys` },
      el("div", { class: "lane-head" }, el("span", { class: "lane-name" }, spec.label), this.readout),
      this.plot
    );
  }

  resize(): void {
    const { clientWidth, clientHeight } = this.plot;
    if (clientWidth === this.width && clientHeight === this.height) return;
    this.width = clientWidth;
    this.height = clientHeight;
    this.draw();
    this.seek(this.timeMs);
  }

  update(view: LanesView, settle: boolean): void {
    this.from = settle && this.samples.length > 0 ? this.samples : [];
    this.view = view;
    this.samples = sampleLane(view.doc, this.index, SAMPLES);
    this.root.classList.toggle("is-settling", settle);
    if (this.width === 0) this.resize();
    else this.draw();
    if (settle) this.settle(0);
  }

  settle(progress: number): void {
    if (this.from.length === 0) return;
    const { samples, from } = this;
    this.drawCurve(samples.map((value, index) => from[index]! + (value - from[index]!) * progress));
    if (progress >= 1) {
      this.from = [];
      this.root.classList.remove("is-settling");
    }
  }

  seek(timeMs: number): void {
    this.timeMs = timeMs;
    if (!this.view) return;
    this.playhead.style.transform = `translateX(${this.x(timeMs)}px)`;
    this.readout.textContent = formatValue(this.spec, valueAt(this.view.doc, this.index, timeMs));
  }

  focusKey(key: number): void {
    this.keys[key]?.focus({ preventScroll: true });
    this.root.scrollIntoView({ block: "nearest", behavior: "auto" });
  }

  highlight(finding: Finding | null): void {
    for (const mark of this.svg.querySelectorAll("[data-finding]")) {
      mark.classList.toggle("is-lit", mark.getAttribute("data-finding") === String(finding?.number));
    }
  }

  private x(timeMs: number): number {
    return PAD_X + (timeMs / this.durationMs) * (this.width - 2 * PAD_X);
  }

  private y(value: number): number {
    const { min, max, upIsNegative } = this.spec;
    const share = (value - min) / (max - min);
    return PAD_Y + (upIsNegative ? share : 1 - share) * (this.height - 2 * PAD_Y);
  }

  private timeAt(x: number): number {
    return ((x - PAD_X) / (this.width - 2 * PAD_X)) * this.durationMs;
  }

  private valueAtY(y: number): number {
    const { min, max, upIsNegative } = this.spec;
    const share = (y - PAD_Y) / (this.height - 2 * PAD_Y);
    return min + (upIsNegative ? share : 1 - share) * (max - min);
  }

  private pathOf(samples: number[]): string {
    const points = samples.map(
      (value, index) => `${this.x((index / (samples.length - 1)) * this.durationMs).toFixed(1)} ${this.y(value).toFixed(1)}`
    );
    return `M${points.join("L")}`;
  }

  private drawCurve(samples: number[]): void {
    const path = this.pathOf(samples);
    this.curve.setAttribute("d", path);
    this.overLimit.setAttribute("d", path);
  }

  private draw(): void {
    const { view, spec, width, height } = this;
    if (!view || width === 0) return;
    this.svg.setAttribute("width", String(width));
    this.svg.setAttribute("height", String(height));
    const track = trackOf(view.doc, this.index);
    const findings = view.findings.filter((finding) => finding.lane === this.index);
    const unsorted = findings.some((finding) => finding.id === "keys-sorted" && finding.severity === "fail");
    const layers: SVGElement[] = [];

    for (let time = 0; time <= this.durationMs; time += 200) {
      layers.push(svgEl("line", { class: "grid", x1: this.x(time), x2: this.x(time), y1: 0, y2: height }));
    }
    if (spec.rest !== undefined) {
      layers.push(svgEl("line", { class: "rest", x1: 0, x2: width, y1: this.y(spec.rest), y2: this.y(spec.rest) }));
    }
    if (spec.limit !== undefined) layers.push(...this.limitZone(spec.limit));
    if (view.before) {
      layers.push(svgEl("path", { class: "ghost", d: this.pathOf(sampleLane(view.before, this.index, SAMPLES)) }));
    }
    if (unsorted) {
      // The order the file lists the keys in, which is the order players read.
      const order = track.keys.map((key) => `${this.x(key.t).toFixed(1)} ${this.y(Number(key.value)).toFixed(1)}`);
      layers.push(svgEl("path", { class: "file-order", d: `M${order.join("L")}` }));
    }
    for (const finding of findings) {
      if (finding.spot.kind === "segment") layers.push(this.segment(finding.spot.key));
    }
    if (this.from.length === 0) this.drawCurve(this.samples);
    layers.push(this.curve);
    if (spec.limit !== undefined) layers.push(this.overLimit);

    for (const [index, key] of track.keys.entries()) {
      const value = Number(key.value);
      const below = this.labelBelow(value);
      layers.push(
        svgEl(
          "text",
          {
            class: "key-label num",
            x: this.x(key.t),
            y: this.y(value) + (below ? 22 : -13),
            "text-anchor": key.t < 60 ? "start" : key.t > this.durationMs - 60 ? "end" : "middle",
            ...(key.t < 60 ? { dx: -8 } : key.t > this.durationMs - 60 ? { dx: 8 } : {})
          },
          unsorted ? `${ordinal(index)}: ${formatValue(spec, value)}` : formatValue(spec, value)
        )
      );
    }
    for (const finding of findings) layers.push(...this.mark(finding));
    this.svg.replaceChildren(...layers);
    this.placeKeys();
  }

  /** Values sit under their key and marks over it, unless the key is at the bottom. */
  private labelBelow(value: number): boolean {
    return this.y(value) + 26 < this.height;
  }

  private limitZone(limit: number): SVGElement[] {
    const bottom = this.y(limit);
    const id = `hatch-${this.index}`;
    const pattern = svgEl("pattern", { id, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
    pattern.append(svgEl("line", { class: "hatch", x1: 0, x2: 0, y1: 0, y2: 6 }));
    const clip = svgEl("clipPath", { id: `over-${this.index}` });
    // Stops short of the line, so a curve that only touches the limit stays clean.
    clip.append(svgEl("rect", { x: 0, y: 0, width: this.width, height: bottom - 2 }));
    const defs = svgEl("defs");
    defs.append(pattern, clip);
    this.overLimit.setAttribute("clip-path", `url(#over-${this.index})`);
    return [
      defs,
      svgEl("rect", { x: 0, y: 0, width: this.width, height: bottom, fill: `url(#${id})` }),
      svgEl("line", { class: "limit", x1: 0, x2: this.width, y1: bottom, y2: bottom }),
      svgEl("text", { class: "limit-label", x: 10, y: 18 }, `Out of range above ${limit}`)
    ];
  }

  private segment(key: number): SVGElement {
    const { keys } = trackOf(this.view!.doc, this.index);
    const start = keys[key - 1]!;
    const end = keys[key]!;
    return svgEl("line", {
      class: "flagged-segment",
      x1: this.x(start.t),
      y1: this.y(Number(start.value)),
      x2: this.x(end.t),
      y2: this.y(Number(end.value))
    });
  }

  /** The finding's number, drawn on the curve where the problem is. */
  private mark(finding: Finding): SVGElement[] {
    const { keys } = trackOf(this.view!.doc, this.index);
    const { spot } = finding;
    const shapes: SVGElement[] = [];
    let x = PAD_X;
    let y = 12;
    if (spot.kind === "key") {
      const key = keys[spot.key]!;
      const value = Number(key.value);
      x = this.x(key.t);
      y = this.y(value) + (this.labelBelow(value) ? -21 : 22);
    } else if (spot.kind === "segment") {
      const start = keys[spot.key - 1]!;
      const end = keys[spot.key]!;
      x = (this.x(start.t) + this.x(end.t)) / 2;
      y = (this.y(Number(start.value)) + this.y(Number(end.value))) / 2 - 18;
    } else if (spot.kind === "seam") {
      const first = this.y(Number(keys[0]!.value));
      const last = this.y(Number(keys[keys.length - 1]!.value));
      const edge = this.width - 10;
      shapes.push(svgEl("path", { class: "seam", d: `M${edge - 6} ${last}H${edge}V${first}H${edge - 6}` }));
      x = edge;
      y = Math.min(first, last) - 14;
    }
    x = Math.min(this.width - MARK - 1, Math.max(MARK + 1, x));
    y = Math.min(this.height - MARK - 1, Math.max(MARK + 1, y));
    const badge = svgEl("g", { class: `mark ${finding.severity}`, transform: `translate(${x} ${y})` });
    badge.append(
      finding.severity === "fail"
        ? svgEl("rect", { x: -MARK, y: -MARK, width: 2 * MARK, height: 2 * MARK, rx: 2 })
        : svgEl("circle", { r: MARK }),
      svgEl("text", { y: 4, "text-anchor": "middle" }, String(finding.number))
    );
    const group = svgEl("g", { class: `finding ${finding.severity}`, "data-finding": finding.number });
    group.append(...shapes, badge);
    return [group];
  }

  private placeKeys(): void {
    const { doc, selected } = this.view!;
    const { keys } = trackOf(doc, this.index);
    while (this.keys.length > keys.length) this.keys.pop()!.remove();
    while (this.keys.length < keys.length) {
      const handle = this.createKey(this.keys.length);
      this.keys.push(handle);
      this.plot.append(handle);
    }
    for (const [index, key] of keys.entries()) {
      const handle = this.keys[index]!;
      const value = Number(key.value);
      handle.style.transform = `translate(${this.x(key.t)}px, ${this.y(value)}px)`;
      handle.setAttribute("aria-label", `${this.spec.label}, key ${index + 1} of ${keys.length}`);
      handle.setAttribute("aria-valuenow", String(value));
      handle.setAttribute("aria-valuetext", `${formatValue(this.spec, value)} at ${key.t} milliseconds`);
      handle.classList.toggle("is-selected", selected.lane === this.index && selected.key === index);
    }
  }

  private createKey(index: number): HTMLElement {
    const { spec, events } = this;
    const ref: KeyRef = { lane: this.index, key: index };
    const handle = el("div", {
      class: "key",
      role: "slider",
      tabindex: "0",
      "aria-roledescription": "keyframe",
      "aria-orientation": "vertical",
      "aria-valuemin": String(spec.min),
      "aria-valuemax": String(spec.max),
      "aria-describedby": "key-hint"
    });
    const current = (): { t: number; value: number } => {
      const key = trackOf(this.view!.doc, this.index).keys[index]!;
      return { t: key.t, value: Number(key.value) };
    };

    handle.addEventListener("focus", () => events.onSelect(ref));
    handle.addEventListener("keydown", (event) => {
      const up = spec.upIsNegative ? -1 : 1;
      const time = event.shiftKey ? 100 : TIME_STEP_MS;
      const step = event.shiftKey ? spec.bigStep : spec.step;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-time, 0],
        ArrowRight: [time, 0],
        ArrowUp: [0, up * step],
        ArrowDown: [0, -up * step]
      };
      const move = moves[event.key];
      if (!move || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const { t, value } = current();
      events.onEdit(ref, { t: t + move[0], value: value + move[1] });
    });

    let drag: { id: number; dx: number; dy: number; start: { t: number; value: number } } | null = null;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || drag) return;
      const box = this.plot.getBoundingClientRect();
      const start = current();
      drag = {
        id: event.pointerId,
        dx: event.clientX - box.left - this.x(start.t),
        dy: event.clientY - box.top - this.y(start.value),
        start
      };
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("is-dragging");
      handle.focus({ preventScroll: true });
      event.preventDefault();
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const box = this.plot.getBoundingClientRect();
      events.onEdit(ref, {
        t: this.timeAt(event.clientX - box.left - drag.dx),
        value: this.valueAtY(event.clientY - box.top - drag.dy)
      });
    });
    const release = (event: PointerEvent): void => {
      if (!drag || event.pointerId !== drag.id) return;
      drag = null;
      handle.classList.remove("is-dragging");
    };
    handle.addEventListener("pointerup", release);
    handle.addEventListener("pointercancel", release);
    handle.addEventListener("lostpointercapture", release);
    handle.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !drag) return;
      events.onEdit(ref, drag.start);
      handle.releasePointerCapture(drag.id);
    });
    return handle;
  }
}

function ordinal(index: number): string {
  return ["1st", "2nd", "3rd"][index] ?? `${index + 1}th`;
}
