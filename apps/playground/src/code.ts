import { carriesKeyframes, emitCode, TARGETS, type CodeFile, type SceneDoc, type TargetId } from "./logic";
import { byId, copyFrom, el } from "./dom";

const TOKENS =
  /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?f?)\b|\b(import|from|export|default|const|let|final|return|function|class|enum|interface|extends|implements|type|if|else|switch|case|break|void|private|public|sealed|override|new|using|super|this|null|true|false|late|required|static)\b/g;
const KINDS = ["comment", "string", "number", "keyword"] as const;

/** Four token kinds are enough to read a component by. */
function highlight(source: string): Node[] {
  const nodes: Node[] = [];
  let end = 0;
  for (const match of source.matchAll(TOKENS)) {
    const kind = KINDS[match.slice(1, 5).findIndex((group) => group !== undefined)];
    if (match.index > end) nodes.push(document.createTextNode(source.slice(end, match.index)));
    nodes.push(el("span", { class: `t-${kind}` }, match[0]));
    end = match.index + match[0].length;
  }
  nodes.push(document.createTextNode(source.slice(end)));
  return nodes;
}

/** The Code tab: one framework at a time, straight from its emitter. */
export class CodePanel {
  private target: TargetId = "react";
  private fileIndex = 0;
  private files: CodeFile[] = [];
  private doc: SceneDoc;
  private visible = false;
  private stale = true;
  private readonly carries = new Map<TargetId, boolean>();
  private readonly text = byId("code-text");
  private readonly buttons = new Map<TargetId, HTMLButtonElement>();

  constructor(doc: SceneDoc) {
    this.doc = doc;
    for (const target of TARGETS) {
      const button = el("button", { type: "button" }, target.label, target.beta && el("span", { class: "beta" }, "beta"));
      button.addEventListener("click", () => {
        this.target = target.id;
        this.fileIndex = 0;
        this.render();
        byId("code").scrollTop = 0;
      });
      this.buttons.set(target.id, button);
    }
    byId("targets").append(...this.buttons.values());
    const copy = byId<HTMLButtonElement>("copy-code");
    copy.addEventListener("click", () => {
      const file = this.files[this.fileIndex];
      if (file) void copyFrom(copy, file.content, this.text);
    });
  }

  setScene(doc: SceneDoc): void {
    this.doc = doc;
    this.stale = true;
    if (this.visible) this.render();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible && this.stale) this.render();
  }

  private render(): void {
    this.stale = false;
    this.files = emitCode(this.doc, this.target);
    this.fileIndex = Math.min(this.fileIndex, this.files.length - 1);
    for (const [id, button] of this.buttons) button.setAttribute("aria-pressed", String(id === this.target));

    byId("files").replaceChildren(
      ...this.files.map((file, index) => {
        if (this.files.length === 1) return el("span", { class: "file-name" }, file.name);
        const button = el("button", { type: "button", "aria-pressed": String(index === this.fileIndex) }, file.name);
        button.addEventListener("click", () => {
          this.fileIndex = index;
          this.render();
          byId("files").querySelectorAll("button")[index]?.focus();
        });
        return button;
      })
    );

    let carries = this.carries.get(this.target);
    if (carries === undefined) this.carries.set(this.target, (carries = carriesKeyframes(this.target)));
    byId("code-note").textContent = carries
      ? `Written by the ${this.label()} emitter from the scene above, one file for each part that moves. Edit a curve and the keyframes in here change with it.`
      : `Written by the ${this.label()} emitter. It sets up states, input handling and its own stock motion. It does not read the keyframes yet, so editing a curve leaves this file as it is.`;
    this.text.replaceChildren(...highlight(this.files[this.fileIndex]?.content ?? ""));
  }

  private label(): string {
    return TARGETS.find((target) => target.id === this.target)!.label;
  }
}
