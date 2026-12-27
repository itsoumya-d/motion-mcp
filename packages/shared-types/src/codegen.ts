/**
 * Small, pure helpers shared by every code emitter: naming, quoting, and
 * comment safety. Prompts, file names, and SVG attributes come from the user's
 * project, so none of them may break out of the literal they are written into.
 */

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Text for a block or line comment: no terminator, no line breaks. */
export function commentText(value: string): string {
  return value.replace(/\*\//g, "* /").replace(/[\r\n\u2028\u2029]+/g, " ");
}

/** Object key or type member: bare when valid, quoted otherwise. */
export function propertyKey(name: string): string {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

/** `.name` or `["odd-name"]`. */
export function propertyAccess(name: string): string {
  return IDENTIFIER.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
}

/**
 * `name="value"`, or `name={"value"}` when the value needs escapes. JSX string
 * attributes decode entities and do not decode backslashes, so JSON quoting is
 * only safe inside an expression.
 */
export function jsxAttribute(name: string, value: string): string {
  return /["\\&\r\n\t\u2028\u2029]/.test(value) ? `${name}={${JSON.stringify(value)}}` : `${name}="${value}"`;
}

function pascalSegments(file: string): { directories: string[]; base: string; extension: string } {
  const segments = file.split(/[\\/]+/).filter((segment) => segment && segment !== "." && segment !== "..");
  const last = segments.pop() ?? "";
  const dot = last.lastIndexOf(".");
  const stem = dot > 0 ? last.slice(0, dot) : last;
  const extension = dot > 0 ? last.slice(dot + 1) : "";
  return { directories: segments.map(pascalCase).filter(Boolean), base: pascalCase(stem), extension: pascalCase(extension) };
}

function pascalCase(value: string): string {
  return value
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join("");
}

/**
 * Name of the component, class, or module generated for `file`.
 *
 * `projectFiles` are the other files motion can be generated for. In a Next.js
 * app every route is called `page.tsx`, so when a base name is not unique the
 * parent folders that tell the files apart go into the name; otherwise one
 * generated file would silently overwrite another.
 */
export function generatedComponentName(file: string, projectFiles: readonly string[] = []): string {
  const taken = new Set(
    projectFiles.filter((other) => other !== file).flatMap((other) => qualifiedNames(other)).map((name) => name.toLowerCase())
  );
  const candidates = qualifiedNames(file);
  const name =
    candidates.find((candidate) => !taken.has(candidate.toLowerCase())) ??
    `${candidates[candidates.length - 1]}${pascalSegments(file).extension}`;
  return `Motion${name || "Generated"}`;
}

/** Every name a file can go by, shortest first: Page, SettingsPage, AppSettingsPage. */
function qualifiedNames(file: string): string[] {
  const { directories, base } = pascalSegments(file);
  return Array.from({ length: directories.length + 1 }, (_, depth) =>
    [...directories.slice(directories.length - depth), base].join("")
  );
}
