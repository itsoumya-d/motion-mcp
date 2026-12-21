import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Static checks on the landing page (apps/web). No browser and no Next build:
// the page source and stylesheet are read as text.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = readFileSync(path.join(ROOT, "apps", "web", "app", "page.tsx"), "utf8");
const CSS = readFileSync(path.join(ROOT, "apps", "web", "app", "styles.css"), "utf8");

function cssVar(name: string): string {
  const match = CSS.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `--${name} is not defined as a 6-digit hex colour`);
  return match[1];
}

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = CSS.match(new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `rule ${selector} not found`);
  return match[2];
}

function resolveColour(value: string): string {
  const trimmed = value.trim();
  const viaVar = trimmed.match(/^var\(--([a-z-]+)\)$/);
  return viaVar ? cssVar(viaVar[1]) : trimmed;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("primary call-to-action text meets WCAG AA contrast (4.5:1)", () => {
  const body = ruleBody(".actions a");
  const background = body.match(/background:\s*([^;]+);/);
  assert.ok(background, ".actions a has no background");
  const bg = resolveColour(background[1]);
  const fg = cssVar("text");
  const ratio = contrast(fg, bg);
  assert.ok(ratio >= 4.5, `button text ${fg} on ${bg} is ${ratio.toFixed(2)}:1, below 4.5:1`);
});

test("decorative icons are hidden from assistive technology", () => {
  const imported = PAGE.match(/import\s*\{([^}]+)\}\s*from\s*"lucide-react"/);
  assert.ok(imported, "lucide-react import not found");
  const names = imported[1].split(",").map((name) => name.trim()).filter(Boolean);
  const usages = [...PAGE.matchAll(new RegExp(`<(${names.join("|")})\\b([^>]*)/>`, "g"))];
  assert.ok(usages.length > 0, "no icon usages found");
  for (const usage of usages) {
    assert.match(usage[2], /aria-hidden(=\{?"?true"?\}?)?/, `<${usage[1]}${usage[2]}/> is missing aria-hidden`);
  }
});

test("pipeline panel label is exposed through a role that supports aria-label", () => {
  const panel = PAGE.match(/<div className="panel motion-panel"([^>]*)>/);
  assert.ok(panel, "pipeline panel not found");
  assert.match(panel[1], /aria-label=/);
  assert.match(panel[1], /role="(group|figure|region|list)"/, "aria-label on a plain div is not announced");
});
