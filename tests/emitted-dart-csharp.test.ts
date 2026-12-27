import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { emitFlutterAnimation } from "../packages/emitter-flutter/src/index.ts";
import { emitUnityAnimation } from "../packages/emitter-unity/src/index.ts";
import { MockBackend } from "../packages/kimodo-bridge/src/index.ts";
import { motionToArtboard } from "../packages/retargeter/src/index.ts";
import type { SceneArtboard } from "../packages/scene-graph/src/index.ts";
import { emitterFixtures, planItemFor } from "./helpers/emitter-fixtures.ts";

/**
 * Structural checks for Dart and C# output. There is no Dart or C# toolchain
 * in this repo, so these are NOT a compile: they catch unbalanced code and
 * references to enum members, fields, or methods that were never declared.
 */

/** Blanks out comments and string literals so only code is left. */
function codeOnly(source: string): string {
  return source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (match) =>
    match.startsWith("/") ? "" : `${match[0]}${match[0]}`
  );
}

function assertBalanced(code: string): void {
  const closers: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  const open: string[] = [];
  for (const [index, char] of [...code].entries()) {
    if ("([{".includes(char)) open.push(char);
    else if (char in closers) {
      assert.equal(open.pop(), closers[char], `unbalanced "${char}" near: ${code.slice(Math.max(0, index - 80), index + 1)}`);
    }
  }
  assert.deepEqual(open, [], "unclosed brackets");
}

/** Checks `Enum.member` references against the enum declarations in the same file. */
function assertEnumMembersDeclared(code: string): void {
  const enums = new Map<string, string[]>();
  for (const [, name, body] of code.matchAll(/\benum\s+(\w+)\s*\{([^}]*)\}/g)) {
    const members = body!.split(",").map((member) => member.trim()).filter(Boolean);
    assert.equal(new Set(members).size, members.length, `duplicate members in enum ${name}: ${members.join(", ")}`);
    for (const member of members) assert.match(member, /^[A-Za-z]\w*$/, `invalid enum member "${member}" in ${name}`);
    enums.set(name!, members);
  }
  assert.ok(enums.size > 0, "expected at least one enum");
  for (const [name, members] of enums) {
    for (const [, member] of code.matchAll(new RegExp(`\\b${name}\\.(\\w+)`, "g"))) {
      assert.ok(members.includes(member!), `${name}.${member} is referenced but the enum only has: ${members.join(", ")}`);
    }
  }
}

function assertNamesDeclared(code: string, reference: RegExp, declaration: RegExp): void {
  const declared = new Set([...code.matchAll(declaration)].map((match) => match[1]));
  const missing = new Set([...code.matchAll(reference)].map((match) => match[1]).filter((name) => !declared.has(name)));
  assert.deepEqual([...missing], [], "names used but never declared");
}

const DART_RESERVED = /^(assert|break|case|catch|class|const|continue|default|do|else|enum|extends|false|final|finally|for|if|in|is|new|null|rethrow|return|super|switch|this|throw|true|try|var|void|while|with|index|values)$/;

test("the structural checks catch the bug they exist for", () => {
  assert.throws(() => assertEnumMembersDeclared("enum S { broken }\nfinal s = S.active;"), /S\.active is referenced/);
  assert.throws(() => assertEnumMembersDeclared("enum S { a, a }"), /duplicate members/);
  assert.throws(() => assertBalanced("void f() { (] }"), /unbalanced/);
  assert.throws(() => assertNamesDeclared("_a = 1;", /\b(_\w+)/g, /final \w+ (_\w+)/g), /never declared/);
});

for (const fixture of await emitterFixtures("flutter", "flutter-app", "lib/main.dart")) {
  test(`flutter output is structurally sound: ${fixture.name}`, () => {
    const [file] = emitFlutterAnimation(fixture.input);
    const code = codeOnly(file!.content);
    assertBalanced(code);
    assertEnumMembersDeclared(code);
    for (const [, body] of code.matchAll(/\benum\s+\w+\s*\{([^}]*)\}/g)) {
      for (const member of body!.split(",")) assert.doesNotMatch(member.trim(), DART_RESERVED);
    }
    assertNamesDeclared(
      code,
      /(?<![\w.])(_[A-Za-z]\w*)/g,
      /\b(?:class|final|const|late|get|[\w>?]+)\s+(?:[\w<>, ]+\s)?(_[A-Za-z]\w*)\s*(?=[;={]|=>|extends)/g
    );
    // `Tween(begin: 1, end: 0.97)` infers Animatable<num>, which TweenSequence<double> rejects.
    assert.doesNotMatch(code, /\bTween\(/, "Tween needs an explicit type argument");
  });
}

function assertCSharp(source: string): void {
  const code = codeOnly(source);
  assertBalanced(code);
  if (/\benum\b/.test(code)) assertEnumMembersDeclared(code);
  assertNamesDeclared(
    code,
    /(?<![\w.])(TweenScale\w*|TweenShake\w*|PlayState|Send)\(/g,
    /\b(?:void|IEnumerator)\s+(\w+)\(/g
  );
  const methods = [...code.matchAll(/\b(?:void|IEnumerator)\s+(\w+)\(/g)].map((match) => match[1]);
  assert.equal(new Set(methods).size, methods.length, `duplicate methods: ${methods.join(", ")}`);
  const summary = source.slice(source.indexOf("/// <summary>"), source.indexOf("/// </summary>"));
  assert.ok(summary.split("\n").every((line) => line === "" || line.startsWith("///")) && !summary.includes("\n\n"), "one unbroken doc comment");
  assert.doesNotMatch(summary.replace("<summary>", ""), /[<>]|&(?!amp;|lt;|gt;)/, "doc comments are XML");
}

for (const fixture of await emitterFixtures("unity", "unity-app", "Assets/Scripts/MenuButton.cs")) {
  test(`unity 2D output is structurally sound: ${fixture.name}`, () => {
    const files = emitUnityAnimation(fixture.input);
    for (const file of files.filter((candidate) => candidate.path.endsWith(".cs"))) {
      assertCSharp(file.content);
      const className = /\bclass (\w+)/.exec(file.content)?.[1];
      assert.equal(path.basename(file.path, ".cs"), className, "Unity requires file and class names to match");
    }
  });
}

test("unity 3D output keeps clip, file, and state names in step", async () => {
  const prompt = `say "hi": walk & wave`;
  const motion = await new MockBackend().generate(prompt, { durationMs: 1000, fps: 10 });
  const single = motionToArtboard(motion, prompt);
  const clip = Object.values(single.clips)[0]!;
  // Two clips with the same name must not become one file or one method.
  const scene: SceneArtboard = { ...single, clips: { ...single.clips, again: { ...clip, clipId: "again" } } };
  const files = emitUnityAnimation({ planItem: planItemFor("CharacterController.cs", "unity", prompt), options: {}, scene });

  assert.equal(new Set(files.map((file) => file.path)).size, 3, "one controller and two clip files");
  const controller = files.find((file) => file.path.endsWith("Controller.cs"))!;
  assertCSharp(controller.content);

  for (const file of files.filter((candidate) => candidate.path.endsWith(".anim"))) {
    const name = path.basename(file.path, ".anim");
    assert.match(file.content, new RegExp(`^  m_Name: ${name}$`, "m"));
    assert.ok(controller.content.includes(`PlayState("${name}")`), `controller plays ${name}`);
    assert.match(file.content, /^    path: pelvis\/left_hip\/left_knee$/m, "curves bind by the full bone path");
    const times = [...file.content.matchAll(/^        time: ([\d.]+)$/gm)].map((match) => Number(match[1]));
    assert.ok(Math.max(...times) <= 1 && Math.max(...times) > 0.5, `key times are seconds inside the clip: max ${Math.max(...times)}`);
  }
});
