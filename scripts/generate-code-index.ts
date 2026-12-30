/**
 * Regenerate docs/CODE-INDEX.md, the structured map of the codebase: routes,
 * domain modules, schema models and tests. Run it after adding, renaming or
 * removing any of those:
 *
 *   pnpm code-index
 *
 * The output is deterministic (no timestamp, code-point sort), so regenerating
 * over unchanged code writes an identical file. It reads the filesystem only:
 * no database, no network, no environment variables.
 *
 * The build and render steps are exported so test/code-index.test.ts can check
 * them without spawning a process; the CLI below runs only when this file is
 * executed directly, never when it is imported.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const OUTPUT_FILE = join(REPO_ROOT, "docs", "CODE-INDEX.md");

export type DomainEntry = {
  name: string;
  summary: string;
  tests: number;
};

export type CodeIndex = {
  routes: { desktop: string[]; mobile: string[]; other: string[] };
  domains: DomainEntry[];
  models: string[];
  enums: string[];
  tests: { suites: string[]; e2e: string[]; colocated: string[] };
};

/** Directory entry names, sorted by code point so the output is byte-stable. */
function listNames(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .map((entry) => entry.name)
    .sort();
}

function byName(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildRoutes(root: string): CodeIndex["routes"] {
  const desktop: string[] = [];
  const mobile: string[] = [];
  const other: string[] = [];
  for (const name of listNames(join(root, "app", "routes"))) {
    if (name.startsWith("_desktop")) desktop.push(name);
    else if (name === "m" || name.startsWith("m.")) mobile.push(name);
    else other.push(name);
  }
  return { desktop, mobile, other };
}

/** Short label for a domain file, following the *.queries.server.ts naming scheme. */
function fileKind(file: string): string {
  if (file.endsWith(".queries.server.ts")) return "queries";
  if (file.endsWith(".mutations.server.ts")) return "mutations";
  if (file.endsWith(".schema.ts")) return "schema";
  if (file.endsWith(".boot.server.ts")) return "boot";
  if (file.endsWith(".server.ts")) return "server";
  return "module";
}

function buildDomains(root: string): DomainEntry[] {
  const base = join(root, "app", "domains");
  const domains: DomainEntry[] = [];
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(base, entry.name);
    const counts = new Map<string, number>();
    let tests = 0;
    for (const sub of readdirSync(dir, { withFileTypes: true })) {
      if (sub.isFile() && sub.name.endsWith(".ts")) {
        const kind = fileKind(sub.name);
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
      } else if (sub.isDirectory() && sub.name === "__tests__") {
        tests = readdirSync(join(dir, sub.name)).filter((f) => f.endsWith(".test.ts")).length;
      }
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const breakdown = [...counts.entries()]
      .sort(([a], [b]) => byName(a, b))
      .map(([kind, count]) => `${count} ${kind}`)
      .join(", ");
    const files = `${total} file${total === 1 ? "" : "s"}`;
    domains.push({
      name: entry.name,
      summary: breakdown === "" ? files : `${files} (${breakdown})`,
      tests,
    });
  }
  return domains.sort((a, b) => byName(a.name, b.name));
}

function buildSchema(root: string): { models: string[]; enums: string[] } {
  const schema = readFileSync(join(root, "prisma", "schema.prisma"), "utf8");
  const models: string[] = [];
  const enums: string[] = [];
  for (const line of schema.split("\n")) {
    // A declaration opens a block (`model Name {`); a relation field merely named
    // `model`/`enum` (for example `model EquipmentModel? @relation(…)`) has no brace.
    const match = /^(model|enum)\s+([A-Za-z0-9_]+)\s*\{/.exec(line.trim());
    if (!match) continue;
    if (match[1] === "model") models.push(match[2]);
    else enums.push(match[2]);
  }
  return { models: models.sort(), enums: enums.sort() };
}

function collectColocatedTests(dir: string, root: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "generated") continue;
    const full = join(dir, entry.name);
    if (entry.name === "__tests__") {
      out.push(relative(root, full).split(sep).join("/"));
      continue;
    }
    collectColocatedTests(full, root, out);
  }
}

/** Recursively collect `*.test.ts` paths under `dir`, relative to `base`. */
function collectTestFiles(dir: string, base: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTestFiles(full, base, out);
    } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      out.push(relative(base, full).split(sep).join("/"));
    }
  }
}

function buildTests(root: string): CodeIndex["tests"] {
  const suites: string[] = [];
  collectTestFiles(join(root, "test"), join(root, "test"), suites);
  const e2e = listNames(join(root, "e2e")).filter((f) => f.endsWith(".spec.ts"));
  const colocated: string[] = [];
  collectColocatedTests(join(root, "app"), root, colocated);
  collectColocatedTests(join(root, "docs"), root, colocated);
  return { suites: suites.sort(), e2e, colocated: colocated.sort() };
}

export function buildCodeIndex(root: string = REPO_ROOT): CodeIndex {
  return {
    routes: buildRoutes(root),
    domains: buildDomains(root),
    ...buildSchema(root),
    tests: buildTests(root),
  };
}

/** Render items as a wrapped list of backticked names, at most `width` columns. */
function wrappedNames(items: string[], width = 96): string[] {
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < items.length; i++) {
    const token = `\`${items[i]}\`${i < items.length - 1 ? ", " : ""}`;
    if (current.length > 0 && current.length + token.length > width) {
      lines.push(current.trimEnd());
      current = "";
    }
    current += token;
  }
  if (current.trim().length > 0) lines.push(current.trimEnd());
  return lines;
}

export function renderMarkdown(index: CodeIndex): string {
  const out: string[] = [];
  const push = (...lines: string[]) => out.push(...lines);
  const section = (title: string, items: string[]) => {
    push(`### ${title} (${items.length})`, "");
    if (items.length === 0) push("_none_", "");
    else push(...wrappedNames(items), "");
  };

  push("# Code index", "");
  push("> Generated by `pnpm code-index` (`scripts/generate-code-index.ts`). Do not edit by hand;");
  push("> regenerate after adding, renaming or removing routes, domains, models or tests.", "");

  push("## Routes (`app/routes/`)", "");
  section("Desktop — pathless `_desktop` layout at `/`", index.routes.desktop);
  section("Mobile PWA — `m` prefix at `/m`", index.routes.mobile);
  section("Public and machine routes", index.routes.other);

  push("## Domain modules (`app/domains/`)", "");
  push(`### Domains (${index.domains.length})`, "");
  for (const domain of index.domains) {
    const tests = domain.tests > 0 ? `, ${domain.tests} test${domain.tests === 1 ? "" : "s"}` : "";
    push(`- \`${domain.name}\` — ${domain.summary}${tests}`);
  }
  push("");

  push("## Schema (`prisma/schema.prisma`)", "");
  section("Models", index.models);
  section("Enums", index.enums);

  push("## Tests", "");
  section("Cross-cutting suites (`test/`)", index.tests.suites);
  section("End-to-end specs (`e2e/`)", index.tests.e2e);
  section("Colocated `__tests__` directories", index.tests.colocated);

  return out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

function main(): void {
  const index = buildCodeIndex();
  writeFileSync(OUTPUT_FILE, renderMarkdown(index), "utf8");
  const routes =
    index.routes.desktop.length + index.routes.mobile.length + index.routes.other.length;
  console.log(
    `Wrote ${relative(REPO_ROOT, OUTPUT_FILE)}: ${routes} routes, ` +
      `${index.domains.length} domains, ${index.models.length} models, ${index.enums.length} enums.`,
  );
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}
