#!/usr/bin/env python3
"""Check the lockfile-resolved inventory in THIRD_PARTY_NOTICES.md against node_modules.

`pnpm licenses list` is not an option here: it needs a lockfile that resolves, so a
freshly pushed lockfile would make the release guard depend on the registry. The
Dockerfile's runtime stage copies the `node_modules` that `pnpm install
--frozen-lockfile` produced, which is the tree the image ships, so reading that tree
checks the same thing without a network round trip — and it is what the document
claims to describe.

    python3 scripts/notices.py            # verify (exit 1 on drift)
    python3 scripts/notices.py --print    # print the inventory as Markdown rows

The document holds one table of license counts, the entry total, and a list of the
entries whose license carries obligations. All three are checked; a package that
appears in a notice list must be in node_modules with that license, and a
notice-bearing license that node_modules holds must be listed.
"""

import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NOTICES = ROOT / "THIRD_PARTY_NOTICES.md"
NODE_MODULES = ROOT / "node_modules"

# Licenses that carry obligations a redistributor must act on. Every one of these
# that the tree holds needs a paragraph in the document's notice list.
NOTICE_BEARING = {
    "MPL-2.0",
    "LGPL-3.0-or-later",
    "EPL-2.0",
    "FSL-1.1-Apache-2.0",
    "OFL-1.1",
    "CC-BY-4.0",
    "BlueOak-1.0.0",
    "Unlicense",
    "0BSD",
    "MIT-0",
    "Python-2.0",
    "MIT and ISC",
    "MIT AND ISC AND BSD-3-Clause",
    "MIT OR CC0-1.0",
}


def inventory():
    """Map every (name, version) in node_modules to its declared license.

    Walks `.pnpm/<folder>/node_modules/<name>`, which is pnpm's content store and the
    exact set of packages an install places: a plain recursive walk would also count
    the `package.json` fixtures that some packages keep inside their own test folders.
    """
    found = {}
    store = NODE_MODULES / ".pnpm"
    for folder in sorted(store.iterdir()):
        package_dir = folder / "node_modules"
        if not package_dir.is_dir():
            continue
        # A store folder's own package dir holds the package it is named for plus
        # that package's hoisted dependencies, which are entries in their own right.
        for candidate in sorted(package_dir.iterdir()):
            manifests = []
            if candidate.name.startswith("@"):
                manifests = sorted(candidate.iterdir())
            elif (candidate / "package.json").exists():
                manifests = [candidate]
            for manifest_path in manifests:
                try:
                    manifest = json.loads((manifest_path / "package.json").read_text())
                except (OSError, ValueError, NotADirectoryError):
                    continue
                name, version = manifest.get("name"), manifest.get("version")
                if not name or not version:
                    continue
                license_id = manifest.get("license")
                if isinstance(license_id, dict):
                    license_id = license_id.get("type")
                if not license_id:
                    continue
                found[(name, version)] = license_id
    return found


def grouped(pairs):
    by_license = defaultdict(list)
    for (name, version), license_id in pairs.items():
        by_license[license_id].append(f"{name} {version}")
    for entries in by_license.values():
        entries.sort()
    return by_license


DEPENDENCY_SECTIONS = ["## Direct runtime dependencies", "## Development dependencies"]


def documented_dependencies(text):
    """Map each `name` documented in the two dependency tables to its stated version.

    A section runs to the next `## ` heading, so prose that names a version (an
    explanatory sentence, or the runtime-image groups) is not mistaken for a table row.
    """
    claimed = {}
    for header in DEPENDENCY_SECTIONS:
        if header not in text:
            continue
        start = text.index(header)
        following = re.search(r"^## ", text[start + len(header) :], re.M)
        body = text[start : start + len(header) + following.start() if following else len(text)]
        for name, version in re.findall(r"`([^`<]+)` (\d[^,\s|)]*)", body):
            claimed[name] = version
    return claimed


def section(text):
    start = text.index("## Lockfile-resolved transitive licenses")
    end = text.index("## Components shipped in the runtime image")
    return text[start:end]


def documented_totals(text):
    body = section(text)
    total = re.search(r"result is (\d+) entries", body)
    if not total:
        raise SystemExit("the transitive section no longer states its entry count")
    rows = dict(
        (license_id, int(count))
        for license_id, count in re.findall(r"^\| ([^|]+?) \| (\d+) \|$", body, re.M)
    )
    return int(total.group(1)), rows


def documented_notices(text):
    """Map each notice-bearing license to the entries its table row claims."""
    claimed = defaultdict(set)
    body = section(text)
    start = body.index("Entries whose license carries obligations")
    end = body.index("Packages whose installs are restricted to another platform")
    for line in body[start:end].splitlines():
        cells = [cell.strip() for cell in line.split("|")]
        if len(cells) < 4 or cells[1] not in NOTICE_BEARING:
            continue
        for entry in cells[2].split(";"):
            # "`name` 1.0.3, 1.1.0" lists several versions of one package.
            for name, versions in re.findall(r"`([^`]+)` ([\w.,+\s-]*\d[\w.,+\s-]*)", entry):
                for version in versions.replace(",", " ").split():
                    claimed[cells[1]].add(f"{name} {version.rstrip('.')}")
    return claimed


def markdown(pairs):
    by_license = grouped(pairs)
    rows = sorted(by_license.items(), key=lambda item: (-len(item[1]), item[0]))
    out = [f"result is {len(pairs)} entries", "", "| License | Entries |", "| --- | --- |"]
    out += [f"| {license_id} | {len(entries)} |" for license_id, entries in rows]
    return "\n".join(out)


def main():
    pairs = inventory()
    if not pairs:
        raise SystemExit("node_modules holds no recognizable packages; run pnpm install first")
    by_license = grouped(pairs)

    if "--print" in sys.argv:
        print(markdown(pairs))
        return

    text = NOTICES.read_text()
    problems = []

    total, rows = documented_totals(text)
    if total != len(pairs):
        problems.append(f"documented {total} entries, node_modules holds {len(pairs)}")
    for license_id, count in sorted(rows.items()):
        actual = len(by_license.get(license_id, []))
        if count != actual:
            problems.append(f"{license_id}: documented {count}, holds {actual}")
    for license_id in sorted(by_license):
        if license_id not in rows:
            problems.append(f"{license_id}: {len(by_license[license_id])} entries are undocumented")

    claimed = documented_notices(text)
    for license_id in sorted(NOTICE_BEARING):
        actual = set(by_license.get(license_id, []))
        listed = claimed.get(license_id, set())
        for entry in sorted(actual - listed):
            problems.append(f"{license_id}: {entry} is missing from the notice list")
        for entry in sorted(listed - actual):
            problems.append(f"{license_id}: {entry} is listed but not in node_modules")

    declared = documented_dependencies(text)
    for name, version in sorted(declared.items()):
        actual = pairs.get((name, version))
        if actual is not None:
            continue
        installed = sorted(v for (n, v) in pairs if n == name)
        if not installed:
            problems.append(f"{name} {version} is documented as a dependency but is not installed")
        else:
            problems.append(
                f"{name}: documented {version}, installed {', '.join(installed)}"
            )

    if problems:
        print("::error:: THIRD_PARTY_NOTICES.md does not match node_modules.")
        for problem in problems:
            print(f"  - {problem}")
        print()
        print("Regenerate the section with: python3 scripts/notices.py --print")
        return 1

    print(f"notices: OK ({len(pairs)} entries across {len(by_license)} licenses)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
