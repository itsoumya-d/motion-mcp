import { partStylesAt, sourceSvgOf, type SceneDoc } from "./logic";

/** The scene's own artwork, posed by its own tracks. */
export class Preview {
  private readonly parts = new Map<string, SVGElement>();
  private doc: SceneDoc;

  constructor(host: HTMLElement, doc: SceneDoc, label: string) {
    this.doc = doc;
    const parsed = new DOMParser().parseFromString(sourceSvgOf(doc), "image/svg+xml");
    const svg = document.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
    // Two previews share the page, so part names move from ids to an attribute.
    for (const part of svg.querySelectorAll<SVGElement>("[id]")) {
      this.parts.set(part.id, part);
      part.setAttribute("data-part", part.id);
      part.removeAttribute("id");
    }
    host.replaceChildren(svg);
  }

  setScene(doc: SceneDoc): void {
    this.doc = doc;
  }

  seek(timeMs: number): void {
    for (const [part, style] of Object.entries(partStylesAt(this.doc, timeMs))) {
      const element = this.parts.get(part);
      if (!element) continue;
      if (style.transform !== undefined) element.style.transform = style.transform;
      if (style.opacity !== undefined) element.style.opacity = style.opacity;
    }
  }
}

/** Loops a clock over the clip and tells the page where it is. */
export class Clock {
  playing = false;
  timeMs = 0;
  speed = 1;
  /** Ceiling set by the scene, so no edit can make the page flash too fast. */
  maxSpeed = 1;
  private frame = 0;
  private last: number | null = null;

  constructor(
    private readonly durationMs: number,
    private readonly onTick: (timeMs: number) => void,
    private readonly onState: (playing: boolean) => void
  ) {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.stop();
      else if (this.playing) this.start();
    });
  }

  play(): void {
    this.playing = true;
    this.start();
    this.onState(true);
  }

  pause(): void {
    this.playing = false;
    this.stop();
    this.onState(false);
  }

  seek(timeMs: number): void {
    this.timeMs = Math.min(this.durationMs, Math.max(0, timeMs));
    this.onTick(this.timeMs);
  }

  private start(): void {
    this.stop();
    if (document.hidden) return;
    const tick = (now: number): void => {
      const elapsed = this.last === null ? 0 : now - this.last;
      this.last = now;
      this.timeMs = (this.timeMs + elapsed * Math.min(this.speed, this.maxSpeed)) % this.durationMs;
      this.onTick(this.timeMs);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private stop(): void {
    cancelAnimationFrame(this.frame);
    this.last = null;
  }
}
