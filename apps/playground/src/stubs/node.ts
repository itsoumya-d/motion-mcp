/**
 * Stands in for the node:* modules that the critic and the Unity emitter
 * import. The page never reaches a code path that uses them. If one ever is
 * reached, it fails loudly instead of pretending to have a file system.
 */
function unavailable(name: string): never {
  throw new Error(`${name} is not available in the playground: this page has no file system and no Node runtime.`);
}

function throwing(module: string): Record<string, () => never> {
  return new Proxy({} as Record<string, () => never>, {
    get: (_target, property) => () => unavailable(`${module}.${String(property)}`)
  });
}

export const promises = throwing("fs");
export default throwing("node");
