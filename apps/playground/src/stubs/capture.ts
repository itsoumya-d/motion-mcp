/**
 * Stands in for @motion-mcp/capture, which rasterises frames with a native
 * Node addon (resvg). The page asks the critic to skip rendering, so none of
 * this runs. The MCP server and the critic CLI use the real package.
 */
function unavailable(name: string): never {
  throw new Error(`${name} needs the native renderer. The playground runs structural checks only; use the MCP server for frames.`);
}

export const renderSceneFrames = (): never => unavailable("renderSceneFrames");
export const decodePng = (): never => unavailable("decodePng");
export const encodePng = (): never => unavailable("encodePng");
