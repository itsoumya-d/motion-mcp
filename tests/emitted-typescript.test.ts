import assert from "node:assert/strict";
import test from "node:test";
import { emitReactAnimation } from "../packages/emitter-react/src/index.ts";
import { emitReactNativeAnimation } from "../packages/emitter-react-native/src/index.ts";
import { emitR3fAnimation, emitVanillaThreejsAnimation } from "../packages/emitter-threejs/src/index.ts";
import { MockBackend } from "../packages/kimodo-bridge/src/index.ts";
import { motionToArtboard } from "../packages/retargeter/src/index.ts";
import type { FileChange } from "../packages/shared-types/src/index.ts";
import { emitterFixtures, planItemFor } from "./helpers/emitter-fixtures.ts";
import { typecheckEmitted } from "./helpers/typecheck-emitted.ts";

/**
 * Guard: generated code is only worth staging if the host project compiles
 * with it. Every fixture is really emitted and really typechecked, against
 * hand-written stubs of the libraries (see helpers/emitted-code-stubs.d.ts).
 */
function assertCompiles(files: FileChange[]): void {
  const diagnostics = typecheckEmitted(Object.fromEntries(files.map((file) => [file.path, file.content])));
  assert.equal(diagnostics.length, 0, `${diagnostics.length} diagnostics\n${diagnostics.slice(0, 8).join("\n")}`);
}

test("the typecheck harness catches the bugs it exists for", () => {
  const broken = (body: string): string[] =>
    typecheckEmitted({ "Broken.tsx": `import { motion } from "framer-motion";\n${body}` });
  assert.deepEqual(broken(`export const Ok = () => <motion.div variants={{ idle: { x: [0, 1] } }} />;`), []);
  assert.ok(broken(`export const A = () => <motion.div variants={ idle: { x: 0 } } />;`).some((line) => line.includes("TS1005")));
  assert.ok(broken(`export const B = () => <motion.div animate={missing} />;`).some((line) => line.includes("TS2304")));
  assert.ok(
    broken(`const V = { idle: { x: [0, 1] } } as const;\nexport const C = () => <motion.div variants={V} />;`).some((line) =>
      line.includes("readonly")
    )
  );
});

for (const fixture of await emitterFixtures("next", "next-app", "app/page.tsx")) {
  test(`react output typechecks: ${fixture.name}`, () => {
    assertCompiles(emitReactAnimation(fixture.input));
  });
}

for (const fixture of await emitterFixtures("expo", "expo-app", "app/index.tsx")) {
  test(`react-native output typechecks: ${fixture.name}`, () => {
    assertCompiles(emitReactNativeAnimation(fixture.input));
  });
}

for (const prompt of ["walk forward", `say "hi" \\ and */ wave\nback`]) {
  for (const assetPath of [undefined, "public/models/3d \"hero\".glb"]) {
    test(`three.js output typechecks: ${JSON.stringify(prompt)} on ${assetPath ?? "no asset"}`, async () => {
      const motion = await new MockBackend().generate(prompt, { durationMs: 400, fps: 10 });
      const input = {
        planItem: planItemFor("Character3D.tsx", "r3f", prompt),
        asset: assetPath ? { path: assetPath } : undefined,
        options: {},
        scene: motionToArtboard(motion, prompt)
      };
      assertCompiles(emitR3fAnimation(input));
      assertCompiles(emitVanillaThreejsAnimation(input));
    });
  }
}

test("three.js output typechecks without a scene", () => {
  const input = { planItem: planItemFor("Character3D.tsx", "r3f"), options: {} };
  assertCompiles(emitR3fAnimation(input));
  assertCompiles(emitVanillaThreejsAnimation(input));
});
