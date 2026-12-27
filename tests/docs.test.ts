import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string): string => readFileSync(path.join(root, file), "utf8");
const json = (file: string): Record<string, unknown> => JSON.parse(read(file)) as Record<string, unknown>;

const manifests = readdirSync(path.join(root, "packages"))
  .map((name) => `packages/${name}/package.json`)
  .filter((file) => existsSync(path.join(root, file)));

const toolNames = ["index.ts", "tools-3d.ts"].flatMap((file) =>
  [...read(`packages/mcp-server/src/${file}`).matchAll(/registerTool\(\s*"([a-z0-9_]+)"/g)].map((match) => match[1])
);

test("the tool reference lists every tool, and the counts are right", () => {
  const reference = read("docs/tool-reference.md");
  const documented = [...reference.matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((match) => match[1]);
  assert.deepEqual([...documented].sort(), [...toolNames].sort());
  assert.match(reference, new RegExp(`All \\*\\*${toolNames.length} tools\\*\\*`));
  for (const file of ["README.md", "packages/mcp-server/README.md"]) {
    const counts = [...read(file).matchAll(/All (\d+) tools/g)].map((match) => Number(match[1]));
    assert.ok(counts.length > 0, `${file} names the tool count`);
    for (const count of counts) assert.equal(count, toolNames.length, `${file} says ${count} tools`);
  }
});

test("one version everywhere, with a changelog entry", () => {
  const version = json("package.json").version as string;
  for (const file of [...manifests, ".codex-plugin/plugin.json", "server.json"]) {
    assert.equal(json(file).version, version, file);
  }
  const registry = json("server.json") as { name: string; packages: Array<{ identifier: string; version: string }> };
  const server = json("packages/mcp-server/package.json");
  assert.equal(registry.name, server.mcpName);
  assert.deepEqual(registry.packages.map(({ identifier, version }) => [identifier, version]), [[server.name, version]]);
  assert.match(read("CHANGELOG.md"), new RegExp(`^## ${version.replaceAll(".", "\\.")}( |$)`, "m"));
});

test("every workflow asks for the pnpm that package.json pins", () => {
  const pinned = (json("package.json").packageManager as string).replace("pnpm@", "");
  for (const name of readdirSync(path.join(root, ".github/workflows"))) {
    const workflow = read(`.github/workflows/${name}`);
    for (const match of workflow.matchAll(/uses: pnpm\/action-setup@\S+\s+with:\s+version: (\S+)/g)) {
      assert.equal(match[1], pinned, name);
    }
  }
});

test("links to files in the docs lead somewhere", () => {
  const files = [
    "README.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    ...readdirSync(path.join(root, "docs")).filter((name) => name.endsWith(".md")).map((name) => `docs/${name}`),
    ...manifests.map((file) => file.replace("package.json", "README.md"))
  ];
  for (const file of files) {
    const text = read(file).replace(/```[\s\S]*?```/g, "");
    const targets = [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1]);
    for (const target of targets) {
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const linked = path.join(root, path.dirname(file), target.split("#")[0]);
      assert.ok(existsSync(linked), `${file} links to ${target}`);
    }
  }
});
