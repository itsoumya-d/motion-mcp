/**
 * Stands in for the critic's hosted vision judges, which call a model API with
 * a key. The page passes `judge: false`, so neither class is ever constructed,
 * and leaving them out keeps every remote address out of the bundle.
 */
class UnavailableJudge {
  constructor() {
    throw new Error("Vision judges need the MCP server and an API key. The playground sends nothing anywhere.");
  }
}

export { UnavailableJudge as ClaudeVisionJudge, UnavailableJudge as GeminiVisionJudge };
