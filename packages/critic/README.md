# @motion-mcp/critic

Checks animations for broken motion (key order, value bounds, loop seams, jitter, blank frames) and repairs what is mechanical.

Part of [Motion MCP](https://github.com/itsoumya-d/motion-mcp), an MCP server that lets coding agents
write UI animation code, check it, and stage it as a diff. Most people want the server:

```bash
npx -y @motion-mcp/server
```

This package is one of its building blocks and can be used on its own. Its API may change before 1.0.

Apache-2.0
