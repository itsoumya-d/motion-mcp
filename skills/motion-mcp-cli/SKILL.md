---
name: motion-mcp-cli
description: Run Motion MCP from the shell with pnpm commands — install, build, typecheck, run the in-memory patch-review demo, critique/repair a SceneDoc with the critic CLI, and run the test suite — for agents (Claude Code, Codex, Cursor) working without an MCP server configured. Stops for approval before anything is applied.
---

# Motion MCP — CLI workflow for coding agents

Use this skill when the user wants a coding agent to run Motion MCP on a codebase without the Motion MCP server connected over MCP — for example in CI, in a headless session, or in an agent that only has shell access — or when the user asks to install, verify, demo, critique, or test this repository. For the interactive MCP-tool workflow (scan_codebase, generate_animation, apply_motion_diff, …) use `skills/motion-mcp/SKILL.md` instead; both skills share the same underlying packages, and this one never calls MCP tools.

Do the steps in order. Work from the repository root unless a step says otherwise. Requires pnpm 9 and Node 22 or 24, exactly as `.github/workflows/ci.yml` pins them.

1. Install dependencies exactly as CI does: `pnpm install --frozen-lockfile` — good result: exit 0 and `node_modules` present at the workspace root.
2. Build every package: `pnpm build` — good result: exit 0.
3. Typecheck the packages and the patch-review demo: `pnpm typecheck` then `pnpm typecheck:patch-review` — good result: both exit 0.
4. Run the in-memory patch-review demo on the hand-written fixture: `pnpm demo:patch-review` — good result: exit 0, output headed “Motion MCP: local patch-review demo” prints the BEFORE/AFTER source and 5 scenarios; the demo is in-memory only and does not read or modify any project files.
5. Critique and mechanically repair a SceneDoc with the critic CLI. First copy the scene to a work copy (for example `examples/verify-loop/broken-scene.json` copied into a temp directory), then run `pnpm critic <work-copy>.json --skip-render --out <report.json>` — good result: attempt scores are printed (the bundled broken fixture goes 34 → 100 PASS) and the run exits 0; exit 1 means unrepairable and the report says why. The critic writes its report to `--out` and a `.repaired.json` sibling next to the work copy; the original scene file is never overwritten.
6. Run the full test suite: `pnpm test` — good result: exit 0.
7. Stop for approval: show the user the demo output and the critic report/repaired diff, then STOP and wait. Do not apply any patch, do not write generated code into the user's project, and do not copy a `.repaired.json` over a real scene until the user approves the exact diff shown.

## Limits

- CLI only by design: no MCP server is started in this workflow, so the 64 MCP tools (scan, research, generation lanes, apply) are out of scope here — use `skills/motion-mcp/SKILL.md` for those.
- The critic's repair loop only applies mechanical fixes (sort keys, clamp bounds, loop wrap, rewrite linear easing per `rubric.json`); anything else is reported, never guessed.
- Vision-judge providers (Gemini/Claude) stay off in this workflow: the default mock judge is deterministic and needs no API keys or network calls.
