/**
 * Records docs/media/repair-loop.gif, the animation at the top of the README.
 *
 *   pnpm build && pnpm demo:gif
 *
 * Nothing in it is typed in by hand: the scene comes from
 * examples/checkout-button, the findings, fixes and scores from the critic's
 * repair loop, the curves from the reference sampler, and the pixels from the
 * capture package that also backs the capture_gif tool.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { decodePng, encodeGif, type GifFrameInput } from "../packages/capture/src/index.ts";
import { runRepairLoop } from "../packages/critic/src/index.ts";
import { ScenePlayer, applyFrame } from "../packages/player/src/index.ts";
import { sampleSceneTrack, type SceneDoc } from "../packages/scene-graph/src/index.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs", "media", "repair-loop.gif");

const WIDTH = 960;
const HEIGHT = 500;
const STEP_MS = 60;

const INK = "#e9ebf0";
const QUIET = "#8b93a5";
const RULE = "#2a3040";
const AMBER = "#f5b83d";
const COLORS = { fail: "#ff7b72", warn: "#f0a94b", pass: "#58c98b" } as const;
const MARKS = { fail: "fail", warn: "warn", pass: "ok" } as const;

const before = JSON.parse(
  await readFile(path.join(ROOT, "examples", "checkout-button", "broken-scene.json"), "utf8")
) as SceneDoc;
const repair = await runRepairLoop(before);
const after = repair.finalDoc;
const first = repair.attempts[0]!.report;
const last = repair.finalReport;
const findings = first.checks.filter((check) => check.severity !== "pass");

const artboard = before.artboards[0]!;
const state = artboard.stateMachines[0]!.states[0]!;
const clipId = state.clipId!;
const loopMs = artboard.clips[clipId]!.durationMs;

/** Seconds of story, in whole loops so the picture never jumps where it repeats. */
const BROKEN_MS = loopMs * 3;
const FIXING_MS = loopMs;
const TOTAL_MS = BROKEN_MS + FIXING_MS + loopMs * 4;

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const text = (x: number, y: number, content: string, options: { size?: number; fill?: string; weight?: number; mono?: boolean; anchor?: string } = {}): string =>
  `<text x="${x}" y="${y}" font-family="${options.mono ? "DejaVu Sans Mono" : "Inter"}" font-size="${options.size ?? 17}" font-weight="${options.weight ?? 400}" fill="${options.fill ?? INK}" text-anchor="${options.anchor ?? "start"}">${escape(content)}</text>`;

/** Shortens a finding to what fits on a line, keeping its own words. */
function clamp(message: string, length: number): string {
  if (message.length <= length) return message;
  return `${message.slice(0, message.lastIndexOf(" ", length - 1))}…`;
}

function stage(doc: SceneDoc, t: number): string {
  const player = new ScenePlayer(doc, { artboardId: artboard.artboardId });
  const drawn = applyFrame(artboard.sourceSvg!, player.sampleAt(state.name, t));
  return drawn
    .replace(/<svg\b[^>]*>/, `<svg x="40" y="74" width="400" height="188" viewBox="0 0 320 150">`)
    .replace(`viewBox="0 0 320 150">`, `viewBox="0 15 320 150">`);
}

function lanes(doc: SceneDoc, t: number, color: string): string {
  const left = 170;
  const width = 270;
  return doc.artboards[0]!.clips[clipId]!.tracks.map((track, index) => {
    const y = 296 + index * 58;
    const samples = Array.from({ length: 91 }, (_, step) => Number(sampleSceneTrack(track, (step / 90) * loopMs)));
    const low = Math.min(...samples);
    const span = Math.max(...samples) - low || 1;
    const point = (step: number): string =>
      `${(left + (step / 90) * width).toFixed(1)} ${(y + 34 - ((samples[step]! - low) / span) * 30).toFixed(1)}`;
    const line = samples.map((_, step) => point(step)).join(" L");
    return [
      text(40, y + 15, track.targetPart, { size: 15 }),
      text(40, y + 34, track.property, { size: 13, fill: QUIET, mono: true }),
      `<path d="M${left} ${y + 40}h${width}" stroke="${RULE}"/>`,
      `<path d="M${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`
    ].join("");
  }).join("") + `<path d="M${(left + (t / loopMs) * width).toFixed(1)} 288v178" stroke="${INK}" stroke-width="1.5" opacity="0.7"/>`;
}

function panel(at: number): string {
  const x = 500;
  const repaired = at >= BROKEN_MS + FIXING_MS;
  const fixing = at >= BROKEN_MS;
  const call = fixing ? "auto_repair" : "review_animation";
  const report = repaired ? last : first;
  const score = repaired ? COLORS.pass : COLORS.fail;
  const out = [
    text(x, 50, call, { size: 17, mono: true, fill: AMBER }),
    text(x, 124, String(report.score), { size: 64, weight: 600, fill: score }),
    text(x + (report.score >= 100 ? 132 : 94), 124, "/ 100", { size: 20, fill: QUIET }),
    `<path d="M${x} 150h420" stroke="${RULE}"/>`
  ];
  if (!fixing) {
    const shown = findings.slice(0, Math.floor((at - 300) / 360) + 1);
    shown.forEach((check, index) => {
      const y = 186 + index * 56;
      out.push(text(x, y, MARKS[check.severity], { size: 15, mono: true, fill: COLORS[check.severity] }));
      out.push(text(x + 56, y, check.id, { size: 16, weight: 600 }));
      out.push(text(x + 56, y + 22, clamp(check.message.replace(/ on attention:/, " on "), 50), { size: 14.5, fill: QUIET }));
    });
  } else {
    const shown = repaired ? repair.appliedFixes : repair.appliedFixes.slice(0, Math.floor((at - BROKEN_MS) / 200) + 1);
    shown.forEach((fix, index) => {
      const y = 186 + index * 34;
      out.push(text(x, y, "fix", { size: 15, mono: true, fill: COLORS.pass }));
      out.push(text(x + 56, y, clamp(fix.replace(" on attention:", " on "), 56), { size: 15 }));
    });
    if (repaired) {
      out.push(text(x, 392, last.summary, { size: 17, weight: 600, fill: COLORS.pass }));
      out.push(text(x, 424, "Staged as a diff. Your code changes when you approve it.", { size: 15, fill: QUIET }));
    }
  }
  return out.join("");
}

function render(at: number): Uint8Array {
  const t = at % loopMs;
  const repaired = at >= BROKEN_MS + FIXING_MS;
  const doc = repaired ? after : before;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
<rect width="${WIDTH}" height="${HEIGHT}" fill="#11141c"/>
<path d="M470 28v444" stroke="${RULE}"/>
${text(40, 50, repaired ? "After repair" : "Before repair", { size: 17, weight: 600 })}
${stage(doc, t)}
${lanes(doc, t, repaired ? COLORS.pass : COLORS.fail)}
${panel(at)}
</svg>`;
  return new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: "Inter" } }).render().asPng();
}

const frames: GifFrameInput[] = [];
for (let at = 0; at < TOTAL_MS; at += STEP_MS) {
  const { rgba, width, height } = decodePng(new Uint8Array(render(at)));
  frames.push({ rgba, width, height, delayMs: STEP_MS });
}
const gif = encodeGif(frames);
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, gif);
if (process.argv.includes("--still")) {
  await writeFile(path.join(path.dirname(OUT), "still.png"), render(Number(process.argv.at(-1)) || BROKEN_MS - STEP_MS));
}
console.log(`${path.relative(ROOT, OUT)}: ${frames.length} frames, ${(gif.length / 1024 / 1024).toFixed(2)} MB, score ${first.score} to ${last.score}`);
