import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const stub = (name: string): string => fileURLToPath(new URL(`./src/stubs/${name}.ts`, import.meta.url));

/**
 * The page runs the published packages as they are. Only their doors to the
 * outside are swapped for stubs that throw: node:*, the native frame renderer,
 * and the hosted vision judges.
 */
function browserStubs(): Plugin {
  return {
    name: "playground-browser-stubs",
    enforce: "pre",
    resolveId(source, importer) {
      if (source.startsWith("node:")) return stub("node");
      if (source === "@motion-mcp/capture") return stub("capture");
      if (source === "./judge-live.js" && importer && /[\\/]critic[\\/]/.test(importer)) return stub("judge-live");
      return null;
    }
  };
}

/**
 * The footnote says the page sends nothing anywhere; this makes the browser
 * enforce it. Build only, because the dev server needs its own socket.
 */
function contentSecurityPolicy(): Plugin {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join("; ");
  return {
    name: "playground-csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: () => [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: policy },
          injectTo: "head-prepend"
        }
      ]
    }
  };
}

export default defineConfig({
  // GitHub Pages serves the site from /motion-mcp/, so every path is relative.
  base: "./",
  plugins: [browserStubs(), contentSecurityPolicy()],
  server: { port: 5176 },
  build: {
    target: "es2022",
    // One entry chunk: nothing to preload, and no fetch-based polyfill.
    modulePreload: false
  }
});
