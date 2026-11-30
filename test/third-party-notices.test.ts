import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * CI GUARD for `scripts/notices.py`.
 *
 * `THIRD_PARTY_NOTICES.md` tells a redistributor of the image which license texts
 * to ship, and the Dockerfile's runtime stage copies the whole `node_modules`
 * tree, so any dependency change can add or drop an obligation. The script reads
 * the installed tree and compares it to the document; the guard lives here so a
 * broken parse cannot pass silently.
 *
 * Every rule has a NEGATIVE CONTROL: a fixture that the script must reject. A
 * check that cannot go red is a comment that costs a parse.
 *
 * This file tests the checker, not this checkout's tree. The real comparison of
 * the committed document with an installed tree runs at release prep, in
 * `.github/workflows/release.yml`, so a dependency bump does not have to
 * regenerate the document before it can merge.
 */

const SCRIPT = resolve(process.cwd(), "scripts/notices.py");
const scratch: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

type Fixture = { packages: Record<string, string> };

function build(fixture: Fixture, document: string) {
  const root = mkdtempSync(join(tmpdir(), "notices-"));
  scratch.push(root);
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts", "notices.py"), readFileSync(SCRIPT));
  for (const [spec, license] of Object.entries(fixture.packages)) {
    // "@scope/pkg@1.2.3" and "plain@1.0.0" both split at their last separator.
    const at = spec.lastIndexOf("@");
    const name = spec.slice(0, at);
    const version = spec.slice(at + 1);
    // pnpm's store folder encodes the scope separator as "+": @scope/pkg -> @scope+pkg.
    const folder = `${name.replace("/", "+")}@${version}`;
    const dir = join(root, "node_modules", ".pnpm", folder, "node_modules", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version, license }));
  }
  writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: { demo: "1.0.0" } }));
  writeFileSync(join(root, "THIRD_PARTY_NOTICES.md"), document);
  return root;
}

// The fixtures are made up, so they are compared with --force: on a host that is
// not linux-x86_64-glibc the script skips by design and exits 0, so every negative
// control below would go red — it asserts that the script rejects its fixture —
// without a rule having run.
function check(root: string, args: string[] = ["--force"]) {
  try {
    const stdout = execFileSync("python3", ["scripts/notices.py", ...args], {
      cwd: root,
      stdio: "pipe",
    });
    return { ok: true, output: String(stdout) };
  } catch (error) {
    const failure = error as { status?: number; stdout?: Buffer; stderr?: Buffer };
    return {
      ok: false,
      output: String(failure.stdout ?? "") + String(failure.stderr ?? ""),
    };
  }
}

function document(
  count: number,
  rows: string,
  notices: string,
  dependency = "`demo` 1.0.0",
  extra?: string,
) {
  return [
    "## Direct runtime dependencies",
    "",
    "| License | Packages (resolved version) |",
    "| --- | --- |",
    `| MPL-2.0 | ${dependency} |`,
    "",
    ...(extra ? [extra, ""] : []),
    "## Lockfile-resolved transitive licenses",
    "",
    `result is ${count} entries`,
    "",
    "| License | Entries |",
    "| --- | --- |",
    rows,
    "",
    "Entries whose license carries obligations:",
    "",
    "| License | Entries | Comes from |",
    "| --- | --- | --- |",
    notices,
    "",
    "Packages whose installs are restricted to another platform.",
    "",
    "## Components shipped in the runtime image",
    "",
  ].join("\n");
}

const TREE: Fixture = {
  packages: { "demo@1.0.0": "MPL-2.0", "plain@2.0.0": "MIT", "plain@2.1.0": "MIT" },
};

const MATCHING = document(
  3,
  "| MPL-2.0 | 1 |\n| MIT | 2 |",
  "| MPL-2.0 | `demo` 1.0.0 | A fixture |",
);

describe("third-party notices inventory", () => {
  it("accepts a document that matches the installed tree", () => {
    const result = check(build(TREE, MATCHING));
    expect(result.ok, result.output).toBe(true);
  });

  it("rejects a wrong entry count", () => {
    const result = check(
      build(
        TREE,
        document(4, "| MPL-2.0 | 1 |\n| MIT | 2 |", "| MPL-2.0 | `demo` 1.0.0 | A fixture |"),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("documented 4 entries, node_modules holds 3");
  });

  it("rejects a wrong per-license row", () => {
    const result = check(
      build(
        TREE,
        document(3, "| MPL-2.0 | 2 |\n| MIT | 2 |", "| MPL-2.0 | `demo` 1.0.0 | A fixture |"),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("MPL-2.0: documented 2, holds 1");
  });

  it("rejects a notice-bearing license with no entry in the notice table", () => {
    const result = check(
      build(
        TREE,
        document(3, "| MPL-2.0 | 1 |\n| MIT | 2 |", "| MIT | `plain` 2.0.0, 2.1.0 | A fixture |"),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("MPL-2.0: demo 1.0.0 is missing from the notice list");
  });

  it("rejects a notice entry the tree does not hold", () => {
    const result = check(
      build(
        TREE,
        document(3, "| MPL-2.0 | 1 |\n| MIT | 2 |", "| MPL-2.0 | `demo` 3.0.0 | A fixture |"),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("demo 3.0.0 is listed but not in node_modules");
  });

  it("counts a package that changed its license as drift in both directions", () => {
    const changed: Fixture = {
      packages: { "demo@1.0.0": "MIT", "plain@2.0.0": "MIT", "plain@2.1.0": "MIT" },
    };
    const result = check(
      build(
        changed,
        document(3, "| MPL-2.0 | 1 |\n| MIT | 2 |", "| MPL-2.0 | `demo` 1.0.0 | A fixture |"),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("MPL-2.0: documented 1, holds 0");
    expect(result.output).toContain("MIT: documented 2, holds 3");
  });

  it("rejects a dependency table naming a version that is not installed", () => {
    const result = check(
      build(
        TREE,
        document(
          3,
          "| MPL-2.0 | 1 |\n| MIT | 2 |",
          "| MPL-2.0 | `demo` 1.0.0 | A fixture |",
          "`demo` 9.9.9",
        ),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("demo: documented 9.9.9, installed 1.0.0");
  });

  it("rejects a dependency table naming a package that is not installed", () => {
    // Distinct from the version case above: there an install of that name exists
    // under another version, here none exists at all, so the report must say so.
    const result = check(
      build(
        TREE,
        document(
          3,
          "| MPL-2.0 | 1 |\n| MIT | 2 |",
          "| MPL-2.0 | `demo` 1.0.0 | A fixture |",
          "`absent` 1.0.0",
        ),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain(
      "absent 1.0.0 is documented as a dependency but is not installed",
    );
  });

  it("accepts a dependency table that omits an installed package", () => {
    // The tables are a selection, not an inventory; only a stated version is checked.
    const result = check(
      build(
        TREE,
        document(
          3,
          "| MPL-2.0 | 1 |\n| MIT | 2 |",
          "| MPL-2.0 | `demo` 1.0.0 | A fixture |",
          "`plain` 2.0.0",
        ),
      ),
    );
    expect(result.ok, result.output).toBe(true);
  });

  it("rejects a license the tree holds that the counts table does not list", () => {
    // Without this control the "every license must appear in the table" rule could be
    // deleted and every other case would still pass.
    const result = check(
      build(TREE, document(3, "| MPL-2.0 | 1 |", "| MPL-2.0 | `demo` 1.0.0 | A fixture |")),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("MIT: 2 entries are undocumented");
  });

  it("reads a scoped package the way pnpm files it", () => {
    const scoped: Fixture = { packages: { "@scope/pkg@1.2.3": "MPL-2.0" } };
    const result = check(
      build(
        scoped,
        document(
          1,
          "| MPL-2.0 | 1 |",
          "| MPL-2.0 | `@scope/pkg` 1.2.3 | A fixture |",
          "`@scope/pkg` 1.2.3",
        ),
      ),
    );
    expect(result.ok, result.output).toBe(true);
  });

  it("rejects a runtime dependency filed under development dependencies", () => {
    const result = check(
      build(
        TREE,
        document(
          3,
          "| MPL-2.0 | 1 |\n| MIT | 2 |",
          "| MPL-2.0 | `demo` 1.0.0 | A fixture |",
          "`demo` 1.0.0",
          "## Development dependencies\n| License | Packages (resolved version) |\n| --- | --- |\n| MPL-2.0 | `demo` 1.0.0 |",
        ),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.output).toContain("demo is a runtime dependency but is filed under Development");
  });
});
