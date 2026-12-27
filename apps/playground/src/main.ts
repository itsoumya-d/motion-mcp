import {
  BREAKS,
  breakScene,
  clipOf,
  critique,
  EASINGS,
  editKey,
  exampleScene,
  findingsOf,
  lanesOf,
  ledgerRows,
  levelOf,
  PASS_SCORE,
  repair,
  safePlaybackRate,
  SETUP,
  trackOf,
  type Finding,
  type MotionCritique,
  type RepairLoopResult,
  type SceneDoc,
  type SceneEasing
} from "./logic";
import { CodePanel } from "./code";
import { announce, byId, copyFrom, el } from "./dom";
import { Lanes, type KeyRef } from "./lanes";
import { Clock, Preview } from "./preview";

interface State {
  /** The scene every control edits: "After" once a repair has run. */
  doc: SceneDoc;
  report: MotionCritique;
  /** What the last repair started from, kept for comparison. */
  before: { doc: SceneDoc; score: number } | null;
  repaired: RepairLoopResult | null;
  editedSinceRepair: boolean;
  selected: KeyRef;
}

const PLAY_ICON = "M4 2.5v11l9-5.5z";
const PAUSE_ICON = "M4 2.5h3v11H4zM9 2.5h3v11H9z";

/** The key with the linear easing, so the inspector opens on something worth changing. */
const FIRST_SELECTION: KeyRef = { lane: 1, key: 1 };

const original = exampleScene();
const { durationMs } = clipOf(original);
const lanes = lanesOf(original);

let state: State = {
  doc: original,
  report: await critique(original),
  before: null,
  repaired: null,
  editedSinceRepair: false,
  selected: FIRST_SELECTION
};
/** Counts edits, so a slow critique cannot overwrite the result of a newer one. */
let revision = 0;

const scrub = byId<HTMLInputElement>("scrub");
const repairButton = byId<HTMLButtonElement>("repair");
const keyTime = byId<HTMLInputElement>("key-time");
const keyValue = byId<HTMLInputElement>("key-value");
const keyEasing = byId<HTMLSelectElement>("key-easing");

// ---------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------

const previewBefore = new Preview(byId("art-before"), original, "Pay button before the repair");
const previewAfter = new Preview(byId("art-after"), original, "Pay button, current motion");

const laneView = new Lanes(byId("lanes"), original, {
  onSelect(ref) {
    if (ref.lane === state.selected.lane && ref.key === state.selected.key) return;
    state = { ...state, selected: ref };
    renderCurves();
  },
  onEdit(ref, change) {
    void edit(ref, change);
  }
});

const clock = new Clock(
  durationMs,
  (timeMs) => {
    previewAfter.seek(timeMs);
    if (state.before) previewBefore.seek(timeMs);
    laneView.seek(timeMs);
    byId("clock").textContent = `${(timeMs / 1000).toFixed(2)} s`;
    scrub.value = String(timeMs);
  },
  (playing) => {
    byId("play-icon").setAttribute("d", playing ? PAUSE_ICON : PLAY_ICON);
    byId("play-label").textContent = playing ? "Pause" : "Play";
    scrub.setAttribute("aria-valuetext", playing ? "Playing" : `${scrub.value} milliseconds`);
  }
);

byId("play").addEventListener("click", () => (clock.playing ? clock.pause() : clock.play()));
byId<HTMLSelectElement>("speed").addEventListener("change", (event) => {
  clock.speed = Number((event.target as HTMLSelectElement).value);
});
scrub.max = String(durationMs);
scrub.addEventListener("input", () => {
  clock.pause();
  clock.seek(Number(scrub.value));
  scrub.setAttribute("aria-valuetext", `${scrub.value} milliseconds`);
});

// ---------------------------------------------------------------------------
// Changes to the scene
// ---------------------------------------------------------------------------

/** Every change goes through here: new scene in, real critique out, page redrawn. */
async function show(change: Partial<State> & { doc: SceneDoc }, options: { settle?: boolean } = {}): Promise<void> {
  const ticket = ++revision;
  const report = await critique(change.doc);
  if (ticket !== revision) return;
  const next = { ...state, ...change, report };
  const { lane, key } = next.selected;
  next.selected = { lane, key: Math.min(key, trackOf(next.doc, lane).keys.length - 1) };
  state = next;
  render(Boolean(options.settle) && !reducedMotion.matches);
}

async function edit(ref: KeyRef, change: { t?: number; value?: number; easing?: SceneEasing }): Promise<void> {
  const doc = editKey(state.doc, ref.lane, ref.key, change);
  const [was, is] = [state.doc, doc].map((scene) => JSON.stringify(trackOf(scene, ref.lane).keys[ref.key]));
  if (was === is) return;
  // Applied at once: a drag sends its next move before the critique is back.
  state = { ...state, doc, selected: ref, editedSinceRepair: true };
  await show({ doc });
}

/** Keeps a control where it is on screen while the panel above it changes height. */
async function holding(control: HTMLElement, change: () => Promise<void>): Promise<void> {
  const top = control.getBoundingClientRect().top;
  await change();
  window.scrollBy(0, control.getBoundingClientRect().top - top);
}

repairButton.addEventListener("click", () => {
  if (repairButton.getAttribute("aria-disabled") === "true") return;
  void (async () => {
    const { doc, report } = state;
    const repaired = await repair(doc);
    await show(
      {
        doc: repaired.finalDoc,
        // Nothing to compare when the loop had no fix to apply.
        before: repaired.docChanged ? { doc, score: report.score } : null,
        repaired,
        editedSinceRepair: false
      },
      { settle: true }
    );
    showVersion("after");
  })();
});

const FRESH = { before: null, repaired: null, editedSinceRepair: false } as const;

byId("breaks").append(
  ...BREAKS.map((fault) => {
    const button = el("button", { type: "button" }, fault.label);
    button.addEventListener("click", () => {
      void holding(button, async () => show({ ...FRESH, doc: await breakScene(state.doc, fault.id) }, { settle: true }));
    });
    return button;
  })
);

const reset = byId("reset");
reset.addEventListener("click", () => {
  void holding(reset, () => show({ ...FRESH, doc: exampleScene(), selected: FIRST_SELECTION }, { settle: true }));
});

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const code = new CodePanel(original);
let findings: Finding[] = [];

function render(settle = false): void {
  findings = findingsOf(state.report, state.doc);
  clock.maxSpeed = Math.min(
    safePlaybackRate(state.doc),
    state.before ? safePlaybackRate(state.before.doc) : 1
  );
  byId("slowed").hidden = clock.maxSpeed === 1;
  renderScore();
  renderFindings();
  renderLedger();
  renderFigures();
  renderCurves(settle);
  code.setScene(state.doc);
  clock.seek(clock.timeMs);
  announceScore();
}

function renderScore(): void {
  const { score, summary } = state.report;
  const level = levelOf(state.report);
  byId("score-value").textContent = String(score);
  byId("score").dataset.level = level;
  const verdict = byId("verdict");
  verdict.textContent = summary;
  verdict.dataset.level = level;
  const done = score >= PASS_SCORE;
  repairButton.setAttribute("aria-disabled", String(done));
  repairButton.textContent = done ? "Nothing to repair" : "Repair";

  // 100 points as one strip: what is left, then what each finding took.
  let left = PASS_SCORE;
  const taken = findings.map((finding) => {
    const share = Math.min(left, finding.penalty);
    left -= share;
    const block = el("span", { class: `taken ${finding.severity}`, "data-finding": String(finding.number) });
    block.style.flexGrow = String(share);
    return block;
  });
  const kept = el("span", { class: "kept" });
  kept.style.flexGrow = String(score);
  byId("deductions").replaceChildren(...(score > 0 ? [kept] : []), ...taken);
}

function renderFindings(): void {
  const list = byId("findings");
  const stuck = state.repaired && !state.repaired.ok && !state.editedSinceRepair;
  list.hidden = findings.length === 0;
  list.replaceChildren(
    ...findings.map((finding) => {
      const button = el(
        "button",
        { type: "button", "data-finding": String(finding.number) },
        el("span", { class: `badge num ${finding.severity}`, "aria-hidden": "true" }, String(finding.number)),
        el(
          "span",
          { class: "finding-text" },
          el("span", {}, finding.message),
          stuck && el("span", { class: "finding-fix" }, finding.fix),
          el("span", { class: "finding-id" }, `${finding.id}, ${finding.severity === "fail" ? "blocking" : "warning"}`)
        ),
        el("span", { class: "penalty num" }, `\u2212${finding.penalty}`)
      );
      button.addEventListener("click", () => goTo(finding));
      for (const type of ["pointerenter", "focus"]) button.addEventListener(type, () => light(finding));
      for (const type of ["pointerleave", "blur"]) button.addEventListener(type, () => light(null));
      return el("li", {}, button);
    })
  );
}

/** Shows the same finding in the list, the strip and the curves. */
function light(finding: Finding | null): void {
  laneView.highlight(finding);
  for (const block of byId("deductions").querySelectorAll(".taken")) {
    block.classList.toggle("is-lit", block.getAttribute("data-finding") === String(finding?.number));
  }
}

function goTo(finding: Finding): void {
  if (finding.lane === null) return;
  const { keys } = trackOf(state.doc, finding.lane);
  const key = "key" in finding.spot ? finding.spot.key : finding.spot.kind === "seam" ? keys.length - 1 : 0;
  selectTab("curves");
  laneView.focusKey({ lane: finding.lane, key });
}

function renderLedger(): void {
  const host = byId("ledger");
  host.hidden = !state.repaired;
  if (!state.repaired) return;
  const rows = ledgerRows(state.repaired);
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const fixes = rows.reduce((sum, row) => sum + row.fixes.length, 0);
  const outcome = state.repaired.ok
    ? `Score ${first.score} before, ${last.score} after. ${count(fixes, "fix", "fixes")}.`
    : fixes > 0
      ? `Score ${first.score} before, ${last.score} after. What is left is not mechanical, so the loop hands it back to you or your agent.`
      : "Nothing here can be fixed mechanically, so the loop hands it back to you or your agent.";
  host.replaceChildren(
    el("h3", {}, state.editedSinceRepair ? "Repair log, before your edits" : "Repair log"),
    el("p", {}, outcome),
    el(
      "ol",
      {},
      ...rows.map((row) =>
        el(
          "li",
          {},
          row.fixes.length > 0 && el("ul", { "aria-label": "Fixes applied" }, ...row.fixes.map((fix) => el("li", {}, fix))),
          el(
            "p",
            { class: "attempt" },
            el("span", { class: "num attempt-score", "data-level": row.level }, String(row.score)),
            el("span", {}, `Attempt ${row.attempt}: ${row.summary}`)
          )
        )
      )
    )
  );
}

function renderFigures(): void {
  const { before, report, editedSinceRepair } = state;
  byId("figures").classList.toggle("is-pair", before !== null);
  byId("figure-before").hidden = before === null;
  byId("compare").hidden = before === null;
  byId("legend").hidden = before === null;
  byId("caption-before").textContent = before ? `Score ${before.score}` : "";
  byId("caption-after").textContent = `Score ${report.score}`;
  byId("label-after").textContent = before ? (editedSinceRepair ? "After, with your edits" : "After") : figureLabel();
  if (before) previewBefore.setScene(before.doc);
  else showVersion("after");
  previewAfter.setScene(state.doc);
}

function figureLabel(): string {
  return state.editedSinceRepair ? "Pay button, with your edits" : state.report.score >= PASS_SCORE ? "Pay button" : "Pay button, broken on purpose";
}

/** Only matters on narrow screens; wide ones show both. */
function showVersion(version: "before" | "after"): void {
  byId("figures").dataset.show = version;
  byId("show-before").setAttribute("aria-pressed", String(version === "before"));
  byId("show-after").setAttribute("aria-pressed", String(version === "after"));
}
byId("show-before").addEventListener("click", () => showVersion("before"));
byId("show-after").addEventListener("click", () => showVersion("after"));

function renderCurves(settle = false): void {
  laneView.render({ doc: state.doc, before: state.before?.doc ?? null, findings, selected: state.selected }, settle);
  renderInspector();
}

function renderInspector(): void {
  const { lane, key } = state.selected;
  const spec = lanes[lane]!;
  const { keys } = trackOf(state.doc, lane);
  const current = keys[key]!;
  byId("inspector-title").textContent = `${spec.label}, key ${key + 1} of ${keys.length}`;
  keyTime.max = String(durationMs);
  keyTime.value = String(current.t);
  keyValue.min = String(spec.min);
  keyValue.max = String(spec.max);
  keyValue.step = String(spec.step);
  keyValue.value = String(current.value);
  byId("key-unit").textContent = spec.unit;
  // Easing describes the way into a key, and nothing leads into the first.
  keyEasing.disabled = key === 0;
  keyEasing.value = current.easing ?? "linear";
}

keyEasing.append(...EASINGS.map(({ value, label }) => el("option", { value }, label)));
keyTime.addEventListener("change", () => commit({ t: keyTime.valueAsNumber }));
keyValue.addEventListener("change", () => commit({ value: keyValue.valueAsNumber }));
keyEasing.addEventListener("change", () => commit({ easing: keyEasing.value as SceneEasing }));

function commit(change: Parameters<typeof edit>[1]): void {
  // Redrawn even when nothing changed, so a rejected number does not linger.
  void edit(state.selected, change).then(renderInspector);
}

let announcement = 0;
/** Waits for a pause in the edits, so a drag is read out once. */
function announceScore(): void {
  const text = `Score ${state.report.score} of 100. ${state.report.summary}`;
  window.clearTimeout(announcement);
  announcement = window.setTimeout(() => announce(text), 500);
}

function count(amount: number, one: string, many: string): string {
  return `${amount} ${amount === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------
// Tabs, ruler, setup
// ---------------------------------------------------------------------------

type TabId = "curves" | "code";
const TABS: readonly TabId[] = ["curves", "code"];

function selectTab(selected: TabId, focus = false): void {
  for (const id of TABS) {
    const tab = byId(`tab-${id}`);
    tab.setAttribute("aria-selected", String(id === selected));
    tab.tabIndex = id === selected ? 0 : -1;
    byId(`panel-${id}`).hidden = id !== selected;
    if (focus && id === selected) tab.focus();
  }
  code.setVisible(selected === "code");
}
for (const [index, id] of TABS.entries()) {
  byId(`tab-${id}`).addEventListener("click", () => selectTab(id));
  byId(`tab-${id}`).addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step !== 0) selectTab(TABS[(index + step + TABS.length) % TABS.length]!, true);
  });
}

for (let time = 0; time <= durationMs; time += 200) {
  const tick = el("span", {}, `${time / 1000} s`);
  tick.style.setProperty("--at", String(time / durationMs));
  byId("ticks").append(tick);
}

for (const { label, code: line } of SETUP) {
  const text = el("code", {}, line);
  const copy = el("button", { type: "button", class: "copy" }, "Copy");
  copy.setAttribute("aria-label", `Copy the ${label} setup`);
  copy.addEventListener("click", () => void copyFrom(copy, line, text));
  byId("setup").append(el("div", {}, el("dt", {}, label), el("dd", {}, el("pre", { tabindex: "0" }, text), copy)));
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
render();
if (reducedMotion.matches) clock.pause();
else clock.play();
reducedMotion.addEventListener("change", () => {
  if (reducedMotion.matches) clock.pause();
});
