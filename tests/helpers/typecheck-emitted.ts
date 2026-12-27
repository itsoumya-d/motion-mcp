import path from "node:path";
import ts from "typescript";

const STUBS = path.join(import.meta.dirname, "emitted-code-stubs.d.ts");
const VIRTUAL_DIR = path.join(import.meta.dirname, "__emitted__");

/** `primitive` is contributed by @react-three/fiber through module augmentation. */
const FIBER_AUGMENTATION = `import "react";
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      primitive: { ref?: unknown; object: object; dispose?: null };
    }
  }
}
`;

/** The union of the strict flags in the Next.js and Vite React templates. */
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  noUnusedLocals: true,
  noUnusedParameters: true,
  noFallthroughCasesInSwitch: true,
  noUncheckedIndexedAccess: true,
  verbatimModuleSyntax: true,
  noEmit: true,
  types: []
};

const sourceCache = new Map<string, ts.SourceFile | undefined>();

/**
 * Typechecks generated TS/TSX in memory against hand-written library stubs.
 * Returns one readable line per diagnostic; an empty array means it compiles.
 */
export function typecheckEmitted(files: Record<string, string>): string[] {
  const virtual = new Map<string, string>([
    [path.join(VIRTUAL_DIR, "fiber-augmentation.d.ts"), FIBER_AUGMENTATION],
    ...Object.entries(files).map(
      ([name, content]): [string, string] => [path.join(VIRTUAL_DIR, name.replace(/[/\\]/g, "__")), content]
    )
  ]);
  const host = ts.createCompilerHost(OPTIONS);
  const readFromDisk = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion) => {
    const content = virtual.get(path.normalize(fileName));
    if (content !== undefined) return ts.createSourceFile(fileName, content, languageVersion, true);
    if (!sourceCache.has(fileName)) sourceCache.set(fileName, readFromDisk(fileName, languageVersion));
    return sourceCache.get(fileName);
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (fileName) => virtual.has(path.normalize(fileName)) || fileExists(fileName);

  const program = ts.createProgram([STUBS, ...virtual.keys()], OPTIONS, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
    if (!diagnostic.file || diagnostic.start === undefined) return `TS${diagnostic.code}: ${message}`;
    const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    const source = diagnostic.file.text.split("\n")[line]?.trim() ?? "";
    return `${path.basename(diagnostic.file.fileName)}:${line + 1} TS${diagnostic.code}: ${message}  >>  ${source}`;
  });
}
