import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import {
  BREAKS,
  breakScene,
  carriesKeyframes,
  clipOf,
  critique,
  editKey,
  emitCode,
  exampleScene,
  findingsOf,
  lanesOf,
  ledgerRows,
  MAX_FLASHES_PER_SECOND,
  partStylesAt,
  repair,
  safePlaybackRate,
  sampleLane,
  SETUP,
  TARGETS,
  trackOf,
  type SceneDoc
} from "../apps/playground/src/logic.ts";

// The playground's logic module and its production bundle. No browser: layout,
// painting and pointer input are not covered here.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP = path.join(ROOT, "apps", "playground");
const [SCALE, POSITION, GLOW] = [0, 1, 2];

const ids = async (doc: SceneDoc): Promise<string[]> => findingsOf(await critique(doc), doc).map((finding) => finding.id);

test("the example loads broken and scores 26, and the deductions add up", async () => {
  const doc = exampleScene();
  const file = JSON.parse(readFileSync(path.join(ROOT, "examples", "checkout-button", "broken-scene.json"), "utf8"));
  assert.deepEqual(doc, file, "the page must show the scene the repo ships");

  const report = await critique(doc);
  assert.equal(report.score, 26);
  const findings = findingsOf(report, doc);
  assert.deepEqual(
    findings.map(({ id, severity, lane }) => [id, severity, lane]),
    [
      ["keys-sorted", "fail", SCALE],
      ["loop-seam", "warn", SCALE],
      ["loop-seam", "warn", POSITION],
      ["value-bounds", "fail", GLOW],
      ["easing-mechanical", "warn", POSITION]
    ]
  );
  assert.equal(100 - findings.reduce((sum, finding) => sum + finding.penalty, 0), 26);
  assert.ok(findings.every((finding) => finding.fix.length > 0));
});

test("each finding points at the place on the curve it is about", async () => {
  const doc = exampleScene();
  const spots = findingsOf(await critique(doc), doc).map((finding) => finding.spot);
  assert.deepEqual(spots, [
    { kind: "key", key: 1 },
    { kind: "seam" },
    { kind: "seam" },
    { kind: "key", key: 1 },
    { kind: "segment", key: 1 }
  ]);
});

test("the repair loop takes the example to 100 and logs every fix", async () => {
  const doc = exampleScene();
  const result = await repair(doc);
  assert.equal(result.ok, true);
  assert.deepEqual(doc, exampleScene(), "the scene handed in must stay as it was, for the before view");

  const rows = ledgerRows(result);
  assert.deepEqual(rows.map(({ score, level }) => [score, level]), [[26, "fail"], [100, "pass"]]);
  assert.deepEqual(rows[0]!.fixes, []);
  assert.deepEqual(rows[1]!.fixes, result.appliedFixes);
  assert.equal(rows[1]!.fixes.length, 5);
  assert.deepEqual(await ids(result.finalDoc), []);
});

for (const fault of BREAKS) {
  test(`"${fault.label}" lowers a clean score with ${fault.finding}`, async () => {
    const { finalDoc: clean } = await repair(exampleScene());
    assert.equal((await critique(clean)).score, 100);

    const broken = await breakScene(clean, fault.id);
    assert.ok((await critique(broken)).score < 100);
    assert.ok((await ids(broken)).includes(fault.finding));
    // One mistake at a time, whatever was wrong before.
    assert.deepEqual(await breakScene(exampleScene(), fault.id), broken);
    assert.equal((await repair(broken)).finalReport.score, 100);
  });

  test(`"${fault.label}" still works on keys piled onto one spot`, async () => {
    let doc = exampleScene();
    for (const lane of lanesOf(doc).keys()) {
      for (const key of trackOf(doc, lane).keys.keys()) doc = editKey(doc, lane, key, { t: 0, value: 0 });
    }
    assert.ok((await ids(await breakScene(doc, fault.id))).includes(fault.finding));
  });
}

test("every edit is scored by the real critic", async () => {
  const { finalDoc: clean } = await repair(exampleScene());

  const tooBright = editKey(clean, GLOW, 1, { value: 1.4 });
  assert.equal((await critique(tooBright)).score, 75);
  assert.equal((await critique(editKey(tooBright, GLOW, 1, { value: 0.9 }))).score, 100);

  // Keys keep their array order, so dragging one past its neighbour breaks the track.
  assert.ok((await ids(editKey(clean, SCALE, 1, { t: 1200 }))).includes("keys-sorted"));
  assert.ok((await ids(editKey(editKey(clean, SCALE, 2, { t: 300 }), SCALE, 1, { t: 700 }))).includes("keys-sorted"));
  assert.deepEqual(await ids(editKey(clean, POSITION, 1, { easing: "linear" })), ["easing-mechanical"]);
  assert.deepEqual(await ids(editKey(clean, POSITION, 2, { value: -4 })), ["loop-seam"]);
});

test("edits snap to the grid and stay inside the clip and the lane", () => {
  const doc = exampleScene();
  const { durationMs } = clipOf(doc);
  const key = (change: { t?: number; value?: number }) => trackOf(editKey(doc, SCALE, 0, change), SCALE).keys[0]!;
  assert.equal(key({ t: 123.4 }).t, 120);
  assert.equal(key({ t: -50 }).t, 0);
  assert.equal(key({ t: 99999 }).t, durationMs);
  assert.equal(key({ value: 1.0449 }).value, 1.04);
  assert.equal(key({ value: 9 }).value, lanesOf(doc)[SCALE]!.max);
  assert.deepEqual(key({ t: Number.NaN, value: Number.NaN }), trackOf(doc, SCALE).keys[0]);
});

test("the preview shows the faults, not a cleaned-up version", async () => {
  const doc = exampleScene();
  const { finalDoc: clean } = await repair(doc);
  assert.deepEqual(partStylesAt(clean, 0), {
    button: { transform: "translate(0px, 0px) scale(1)" },
    glow: { opacity: "0.2" }
  });
  assert.equal(partStylesAt(doc, 0).button!.transform, "translate(0px, 0px) scale(1.12)");
  assert.equal(partStylesAt(doc, 600).glow!.opacity, "1.6");
  assert.equal(sampleLane(clean, GLOW, 10).length, 11);
});

test("playback slows down before anything flashes more than three times a second", () => {
  const doc = exampleScene();
  assert.equal(safePlaybackRate(doc), 1);

  const strobe = exampleScene();
  trackOf(strobe, GLOW).keys = Array.from({ length: 21 }, (_, index) => ({ t: index * 60, value: index % 2 }));
  const flashesPerSecond = 10 / (clipOf(strobe).durationMs / 1000);
  const rate = safePlaybackRate(strobe);
  assert.ok(rate < 1);
  assert.ok(flashesPerSecond * rate <= MAX_FLASHES_PER_SECOND + 1e-9);
});

test("all four emitters write code for the broken and the repaired scene", async () => {
  const doc = exampleScene();
  const { finalDoc: clean } = await repair(doc);
  const extensions = { react: ".tsx", "react-native": ".tsx", flutter: ".dart", unity: ".cs" };
  for (const { id } of TARGETS) {
    for (const scene of [doc, clean]) {
      const files = emitCode(scene, id);
      assert.ok(files.length > 0, id);
      for (const file of files) {
        assert.ok(file.content.length > 500, `${id}: ${file.name} is nearly empty`);
        assert.ok(file.name.endsWith(extensions[id]), file.name);
        assert.match(file.content, /Generated by motion-mcp/);
      }
    }
    // The note above the code says whether edits reach it, so it has to be true.
    const edited = editKey(clean, POSITION, 1, { value: -4 });
    const changed = JSON.stringify(emitCode(clean, id)) !== JSON.stringify(emitCode(edited, id));
    assert.equal(carriesKeyframes(id), changed, id);
  }
});

test("the React files hold each part's own keyframes", async () => {
  const [button, glow, ...rest] = emitCode((await repair(exampleScene())).finalDoc, "react");
  assert.equal(rest.length, 0);
  assert.equal(button!.name, "MotionPayButton.tsx");
  assert.equal(glow!.name, "MotionPayButtonGlow.tsx");
  const compact = (text: string): string => text.replace(/\s+/g, "");
  assert.ok(compact(button!.content).includes('"scale":[1,1.12,1],"y":[0,-10,0]'));
  assert.ok(compact(glow!.content).includes('"opacity":[0.2,1,0.2]'));
  assert.ok(!compact(button!.content).includes('"opacity":[0.2'), "the button must not fade with its glow");
});

test("the setup lines name the published server package", () => {
  const name = JSON.parse(readFileSync(path.join(ROOT, "packages", "mcp-server", "package.json"), "utf8")).name;
  for (const { id, code } of SETUP) assert.ok(code.includes(name), id);
  const config = JSON.parse(SETUP.find(({ id }) => id === "json")!.code);
  assert.deepEqual(config, { mcpServers: { "motion-mcp": { command: "npx", args: ["-y", name] } } });
});

// ---------------------------------------------------------------------------
// Production bundle, built in memory
// ---------------------------------------------------------------------------

interface BuiltFile {
  fileName: string;
  code?: string;
  source?: string | Uint8Array;
}

const VITE = path.join(APP, "node_modules", "vite", "dist", "node", "index.js");
const skip = existsSync(VITE) ? false : "the playground's dependencies are not installed";

async function bundle(build: Record<string, unknown>): Promise<Map<string, string>> {
  const vite = await import(pathToFileURL(VITE).href);
  const result = await vite.build({ root: APP, logLevel: "silent", build: { ...build, write: false } });
  const { output } = (Array.isArray(result) ? result[0] : result) as { output: BuiltFile[] };
  return new Map(output.map((file) => [file.fileName, file.code ?? Buffer.from(file.source ?? "").toString("utf8")]));
}

test("the built page is self-contained", { skip }, async () => {
  const files = await bundle({});
  const html = files.get("index.html")!;
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src (?:'|&#39;)none(?:'|&#39;)/);
  // Served from a subfolder on GitHub Pages: no path may start at the root.
  const paths = [...html.matchAll(/(?:src|href)="([^"#][^"]*)"/g)].map((match) => match[1]!);
  assert.ok(paths.some((target) => target.endsWith(".js")) && paths.some((target) => target.endsWith(".css")));
  for (const target of paths) assert.match(target, /^(?:\.\/|https:\/\/github\.com\/itsoumya-d\/motion-mcp$)/);

  let scriptBytes = 0;
  for (const [name, text] of files) {
    assert.doesNotMatch(text, /["'`]node:/, `${name} still imports a Node module`);
    const addresses = [...text.matchAll(/https?:\/\/[^\s"'`\\)<>]+/g)].map((match) => match[0]);
    for (const address of addresses) {
      // The w3.org ones are XML namespace names, which are never fetched.
      assert.match(address, /^(?:https:\/\/github\.com\/itsoumya-d\/motion-mcp$|http:\/\/www\.w3\.org\/)/, name);
    }
    if (name.endsWith(".css")) assert.doesNotMatch(text, /url\(|@import/, `${name} loads something`);
    if (name.endsWith(".js")) {
      assert.doesNotMatch(text, /\b(?:fetch|sendBeacon|XMLHttpRequest|WebSocket|EventSource)\b/, `${name} can send a request`);
      scriptBytes += gzipSync(text).length;
    }
  }
  assert.ok(scriptBytes < 120_000, `${scriptBytes} bytes of gzipped script`);
});

test("the bundled logic never reaches a browser stub", { skip }, async () => {
  const files = await bundle({ lib: { entry: path.join(APP, "src", "logic.ts"), formats: ["es"], fileName: "logic" } });
  const script = [...files].find(([name]) => name.endsWith(".js"))![1];
  const built = (await import(`data:text/javascript;base64,${Buffer.from(script).toString("base64")}`)) as typeof import("../apps/playground/src/logic.ts");
  const doc = built.exampleScene();
  assert.equal((await built.critique(doc)).score, 26);
  const { finalDoc, finalReport } = await built.repair(doc);
  assert.equal(finalReport.score, 100);
  for (const { id } of built.TARGETS) assert.deepEqual(built.emitCode(finalDoc, id), emitCode(finalDoc, id), id);
});

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

test("text and state colours keep their contrast in both themes", () => {
  const css = readFileSync(path.join(APP, "src", "styles.css"), "utf8");
  const tokens = (block: string): Record<string, string> =>
    Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/g)].map((match) => [match[1]!, match[2]!]));
  const [light, dark] = [...css.matchAll(/:root \{([^}]*)\}/g)].slice(0, 2).map((match) => tokens(match[1]!));
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string): number => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high! + 0.05) / (low! + 0.05);
  };
  for (const [name, theme] of Object.entries({ light: light!, dark: { ...light!, ...dark! } })) {
    const check = (front: string, back: string, minimum: number): void => {
      const ratio = contrast(theme[front]!, theme[back]!);
      assert.ok(ratio >= minimum, `${name}: ${front} on ${back} is ${ratio.toFixed(2)}, needs ${minimum}`);
    };
    for (const front of ["ink", "muted", "fail", "warn", "pass", "playhead"]) {
      for (const back of ["panel", "plot"]) check(front, back, 4.5);
    }
    for (const front of ["ink", "muted"]) check(front, "bg", 4.5);
    check("on-level", "fail", 4.5);
    check("on-amber", "amber", 4.5);
    check("line-strong", "panel", 3);
    check("line-strong", "plot", 3);
  }
});
