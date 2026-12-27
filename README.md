<h1 align="center">Motion MCP</h1>

<p align="center">Motion MCP gives coding agents the tools to write UI animation for your app, check it for broken motion, and hand you a diff to approve.</p>

<p align="center">
  <a href="https://itsoumya-d.github.io/motion-mcp/"><img src="docs/media/repair-loop.gif" width="860" alt="A pay button jumps and flickers while review_animation scores its motion 26 out of 100 and lists five faults. auto_repair fixes them, the button moves smoothly and the score is 100."></a>
</p>

<p align="center">
  <a href="https://itsoumya-d.github.io/motion-mcp/"><b>Break it yourself in the browser</b></a> ·
  <a href="#install">Install</a> ·
  <a href="docs/tool-reference.md">All 64 tools</a> ·
  <a href="docs/handbook.md">Handbook</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@motion-mcp/server"><img src="https://img.shields.io/npm/v/@motion-mcp/server?label=npm" alt="npm version"></a>
  <a href="https://github.com/itsoumya-d/motion-mcp/actions/workflows/ci.yml"><img src="https://github.com/itsoumya-d/motion-mcp/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache 2.0 license"></a>
</p>

Agents can write keyframes. They can't see them play, so they ship buttons that jump at the loop, opacity
that goes past 1, and curves that feel mechanical. Motion MCP checks the motion before it reaches your code.
The recording above is real output, made by [`pnpm demo:gif`](./scripts/readme-demo.ts) from an
[example that is broken on purpose](./examples/checkout-button/broken-scene.json).

## Install

Run one of these in your project. It needs Node 22 or newer, and no account or API key.

```bash
# Codex
codex mcp add motion-mcp -- npx -y @motion-mcp/server

# Claude Code
claude mcp add motion-mcp -- npx -y @motion-mcp/server
```

<details>
<summary>Cursor, Windsurf, VS Code and other MCP clients</summary>

```json
{
  "mcpServers": {
    "motion-mcp": { "command": "npx", "args": ["-y", "@motion-mcp/server"] }
  }
}
```

The server works on the folder it is started in. If your client starts it somewhere else, add
`"env": { "MOTION_MCP_ROOT": "/path/to/your/app" }`.
</details>

Then ask your agent:

> Use motion-mcp to find the button in this app that would gain most from motion, animate it, review the
> animation, and show me the diff. Don't apply anything yet.

## What happens

| Step | Tool | What you get |
|---|---|---|
| Look | `scan_codebase`, `plan_microinteractions` | Framework, components, and a ranked list of places where motion would help |
| Write | `generate_animation` | A component for your framework, staged in `.motion-mcp/diffs`, not in your source |
| Check | `review_animation` | A score out of 100 with each fault: keys out of order, values out of range, jumps at the loop, mechanical easing, frames that render blank |
| Repair | `auto_repair` | Mechanical faults fixed and checked again, with a record of every change |
| Apply | `apply_motion_diff` | The files are written, and your own typecheck runs |

Generated components respect `prefers-reduced-motion`, and nothing from Motion MCP runs in your app: the
output is ordinary code that you own.

## What it writes today

| Target | Output | State |
|---|---|---|
| React, Next.js | Framer Motion components with your keyframes, states and transitions | Works. The output is typechecked on every commit |
| React Native, Expo | Reanimated 3 components with the states, and preset motion for each | Works. Custom keyframes are not carried over yet |
| Flutter, Unity | Widgets and controllers with the states, and preset motion for each | Beta. Checked for structure, not compiled in CI |
| Three.js, React Three Fiber | Skeletal clips and components from the 3D tools | Beta |
| Lottie, animated SVG, GIF, MP4 | Exports of any scene. MP4 needs ffmpeg | Works |

## Try it without an agent

```bash
git clone https://github.com/itsoumya-d/motion-mcp.git && cd motion-mcp
corepack enable && pnpm install && pnpm build

# The check and repair from the recording. The report and the repaired scene land beside the copy.
cp examples/checkout-button/broken-scene.json /tmp/scene.json && pnpm critic /tmp/scene.json

# How a diff is staged, reviewed and applied
pnpm demo:patch-review

# The browser playground, on http://localhost:5176
pnpm --filter @motion-mcp/playground dev
```

## Limits

- The default review checks geometry and rendered frames with fixed rules. It catches broken motion, not bad
  taste. For an opinion, set `judge.provider` to `gemini` or `claude` in `.motion-mcp/rubric.json`, add that
  provider's API key, and a vision model scores the frames.
- For a component that isn't artwork, the motion is checked on a placeholder card, not on your rendered page.
  The receipt says so.
- 3D motion from a prompt uses a small set of procedural moves unless you install
  [kimodo.cpp](./docs/handbook.md), which is not bundled.
- `generate_premium_svg_asset` calls QuiverAI and needs your own key. Everything else runs on your machine.

## How it differs from Rive, Lottie and Motion

Rive and Lottie are formats with their own players and editors. Motion MCP has no editor and no runtime: the
agent works on [SceneDoc](./docs/scenedoc-spec.md), a JSON format you can diff, and compiles it to your
framework's own animation library. It can read `.riv` files and write Lottie.

[Motion](https://motion.dev), formerly Framer Motion, is the React library the generated code uses. This
project is independent and not affiliated with it. There is a longer comparison in the
[handbook](./docs/handbook.md#how-this-differs-from-anim8-and-rive-mcp).

## Packages

The server is made of small packages that also work alone. The most useful are
[`@motion-mcp/critic`](./packages/critic) (the checks and repairs),
[`@motion-mcp/scene-graph`](./packages/scene-graph) (SceneDoc),
[`@motion-mcp/player`](./packages/player) (a `<motion-scene>` web component) and
[`@motion-mcp/exporters`](./packages/exporters) (Lottie and animated SVG).

## Contributing

Bug reports with a scene that scores 100 and still looks wrong are the most useful thing you can send.
[CONTRIBUTING.md](./CONTRIBUTING.md) has the setup and the ground rules, [SECURITY.md](./SECURITY.md) the
security policy, and [CHANGELOG.md](./CHANGELOG.md) the history.

Apache-2.0
