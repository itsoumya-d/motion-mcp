# @motion-mcp/server

An MCP server that lets coding agents write UI animation for your app, check it for broken motion, and hand
you a diff to approve.

![A pay button jumps and flickers while review_animation scores its motion 26 out of 100. auto_repair fixes it, the button moves smoothly and the score is 100.](https://raw.githubusercontent.com/itsoumya-d/motion-mcp/main/docs/media/repair-loop.gif)

[Break it yourself in the browser](https://itsoumya-d.github.io/motion-mcp/)

## Install

Run one of these in your project. It needs Node 22 or newer, and no account or API key.

```bash
# Codex
codex mcp add motion-mcp -- npx -y @motion-mcp/server

# Claude Code
claude mcp add motion-mcp -- npx -y @motion-mcp/server
```

Any other MCP client: run `npx` with the arguments `-y @motion-mcp/server`.

Then ask your agent:

> Use motion-mcp to find the button in this app that would gain most from motion, animate it, review the
> animation, and show me the diff. Don't apply anything yet.

## The loop

1. `scan_codebase` and `plan_microinteractions` find where motion would help.
2. `generate_animation` writes a component for your framework and stages it in `.motion-mcp/diffs`.
3. `review_animation` scores it out of 100 and names each fault, such as a jump at the loop or a value out of
   range.
4. `auto_repair` fixes the mechanical faults and checks again.
5. `apply_motion_diff` writes the files, after you say so.

React and Next.js get Framer Motion components with your keyframes. React Native, Flutter and Unity get the
states with preset motion for each, and Flutter and Unity are beta. All 64 tools are in the
[tool reference](https://github.com/itsoumya-d/motion-mcp/blob/main/docs/tool-reference.md).

## Settings

| Variable | What it does |
|---|---|
| `MOTION_MCP_ROOT` | The project to work on, when it isn't the folder the server is started in |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` | The key for a vision model that scores rendered frames, once `judge.provider` in `.motion-mcp/rubric.json` is `gemini` or `claude`. Reviews use fixed rules otherwise |
| `QUIVERAI_API_KEY` | Needed only by the premium SVG tools |
| `MOTION_MCP_HTTP_PORT`, `MOTION_MCP_HTTP_TOKEN` | Serves the tools over HTTP as well |

`npx -y @motion-mcp/server --help` lists the command-line options.

Not affiliated with [Motion](https://motion.dev), the React library that the generated code uses.

Apache-2.0
