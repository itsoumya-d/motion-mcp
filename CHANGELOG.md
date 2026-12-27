# Changelog

All notable changes to Motion MCP are documented here. Versions follow
semver per workspace package; the server package (`@motion-mcp/server`,
bin `motion-mcp`) leads the version line.

## 0.3.1 — unreleased

The first version to reach npm since 0.1.0. The 0.2.0 and 0.3.0 tags exist on
GitHub, but their release runs stopped before publishing: the workflow asked for
pnpm 9 while `package.json` pinned 9.15.0, and the packages still said 0.1.0,
which npm already had. Everything listed under those two
versions therefore arrives on npm with this one.

### Fixed

- **Release workflow** asks for the pinned pnpm, so tags publish again.
- **React output compiles.** Components used names they never declared and types
  that didn't match Framer Motion. Every emitted TS/TSX file is now typechecked
  in the test suite, and Dart and C# are checked for structure.
- **Artwork parts turn and scale around their own centre**, not the corner of
  the canvas, in React, animated SVG and the player. Motion on an SVG group is
  no longer dropped by the React emitter.
- **SVG arcs with joined flags** (`a1 1 0 01.5.5`, what SVGO writes) are read
  correctly.
- `review_animation`, `auto_repair` and `apply_motion_diff` work on components,
  staged assets and scenes, not only on indexed SVGs.
- `plan_microinteractions` ranks by the brief and focus area you give, and skips
  files without UI.
- React Native and Flutter output only refers to states the scene defines.
- three.js output binds real node paths and uses the right time unit. BVH import
  and export keep joint rotations.
- Generated ids come from the request, not the clock, so the same call gives the
  same diff.

### Changed

- **Credits never run out unless you ask for a limit** with
  `MOTION_MCP_INITIAL_CREDITS`. `purchase_credits_url` returns `null` with a note
  when no billing is set up, instead of a made-up link.
- `--help` and `--version`, and a hint when the server is started by hand.
- Needs Node 22 or newer, which is what CI tests.
- zod 4, which clears a high-severity `npm audit` warning on install.
- 3D tools say plainly when procedural moves were used instead of kimodo.cpp.
- The Codex plugin starts the published server, so it no longer needs a build.
- Every package has a description, keywords and a README on npm.

### Added

- **Playground**: a static page that runs the real critic, repair loop and
  emitters in the browser (`apps/playground`).
- `examples/checkout-button`, a scene that is broken on purpose, and
  `pnpm demo:gif`, which records the README's GIF from it.

## 0.3.0 — 2026-12-23 (GitHub only, never published to npm)

- Critic evaluators for React Native frame budget, workspace surfaces, component
  libraries and service SLOs, with a rubric contract and an audit ledger.
- The `motion-mcp-cli` skill, and motion overlays for factory-monitor telemetry.
- Camera projection helpers in the Unity emitter.

## 0.2.0 — 2026-11-29 (GitHub only, never published to npm)

- **3D motion**: 12 tools for skeletal motion (64 in total), three.js and React
  Three Fiber emitters, SMPL-X retargeting, BVH import and export, `.glb`
  support, and optional kimodo.cpp as an external backend.
- Component accessibility checks in the critic, and a feature lifecycle engine in
  the planner.
- The patch-review demo. `ensoul_asset` is safe to retry.
- CI on Node 22 and 24.

## 0.1.0 — 2026-08-24

Initial public milestone: the verification-first release.

- **52 MCP tools** over stdio (+ optional HTTP tool bridge): codebase and
  asset scanning, app-motion research, state-machine experience specs, asset
  lanes (simple host-model / premium QuiverAI / video vectorization), SceneDoc
  scene graph with additive v1 extensions (temperament, bindings, bone
  weights), native emitters for React/Next, React Native/Expo, Flutter (β),
  Unity (β), AST import patching, Lottie + animated-SVG exporters.
- **`ensoul_asset`**: perceive → generate → verify → repair → preview in one
  call over SVG, PNG, or glTF inputs; stage-by-stage receipt; nothing applies
  without review.
- **Closed quality loop**: live vision judging (Gemini/Claude or deterministic
  mock), rubric-as-config (`.motion-mcp/rubric.json`), motion-curve linter,
  iterative segment-scoped auto-repair with full attempt ledger.
- **Perception & generation engines**: PNG paint-region parts → rig proposals;
  glTF skins → exact joint hierarchies; NL intent lexicon × temperament axes →
  procedural synthesis.
- **Video-to-rig & motion curves**: `vectorize_video` flipbook tracing with
  cross-frame part tracking infers reviewable rig proposals; `motion_to_curves`
  converts tracked trajectories into eased translate tracks over persistent
  layers with deterministic diff ids.
- **Export-parity gate**: `verify_cross_runtime` proves stop-level parity
  across animated SVG and Lottie targets before shipping.
- 213 Node tests + 13 pipeline tests; hardened HTTP bridge (bearer auth,
  rate limiting, body cap); Hugging Face Spaces deployment path.
