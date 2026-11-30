#!/usr/bin/env bash
# Anti-collision / golden-rule guards. Run in CI and locally.
set -uo pipefail
fail=0

scan_for_environment_reads() {
  local root="$1"
  grep -rnE 'process[[:space:]]*\.[[:space:]]*env\b' "$root/app" "$root/server.ts" \
    --include='*.ts' --include='*.tsx' 2>/dev/null \
    | grep -vF "$root/app/lib/config.server.ts:" \
    | grep -vF "$root/app/generated/" \
    | grep -v '/__tests__/' || true
}

# Generated code is tool-owned; test fixtures must keep their environment stubs.
# No application bootstrap file needs an exception: the registry has no side effects.
hits=$(scan_for_environment_reads .)
if [ -n "$hits" ]; then
  echo "::error:: Direct environment access is banned. Use ~/lib/config.server."
  echo "$hits"
  fail=1
fi

# 1) No direct `@prisma/client` imports in app code — use ~/generated/prisma/client.
#    (The generated client itself imports @prisma/client/runtime; that's allowed.)
hits=$(grep -rnE "from ['\"]@prisma/client['\"]" app --include='*.ts' --include='*.tsx' 2>/dev/null \
        | grep -v '^app/generated/' || true)
if [ -n "$hits" ]; then
  echo "::error:: Direct '@prisma/client' import is banned. Import from ~/generated/prisma/client."
  echo "$hits"
  fail=1
fi

# 2) No raw db.$transaction in app/domains — mutations must go through txWithAudit().
hits=$(grep -rnE 'db\.\$transaction' app/domains --include='*.ts' --include='*.tsx' 2>/dev/null || true)
if [ -n "$hits" ]; then
  echo "::error:: Raw 'db.\$transaction' in app/domains is banned. Use txWithAudit()."
  echo "$hits"
  fail=1
fi

# 3) No `session_replication_role` outside the audit-privacy migration — this is
#    the audit-bypass knob. The sanctioned bypass is the `jiangtang.audit_bypass`
#    GUC, set only by 20261023000300_audit_privacy. A reference anywhere in app/
#    or scripts/ is a red flag (it would let application code silently disable
#    the audit-immutability trigger).
#    (guards.sh itself names the knob; __tests__ assert it is REJECTED — both excluded.)
hits=$(grep -rnE 'session_replication_role' app scripts --include='*.ts' --include='*.tsx' --include='*.sh' 2>/dev/null \
        | grep -v 'scripts/guards.sh' | grep -v '__tests__' || true)
if [ -n "$hits" ]; then
  echo "::error:: 'session_replication_role' is banned outside 20261023000300_audit_privacy (audit-bypass knob)."
  echo "$hits"
  fail=1
fi

# 4) No committed migration may drop the `during` column.
#
#    `during` is the generated tstzrange column that BOTH no-double-booking
#    EXCLUDE constraints sit on. Prisma cannot express a generated column, so it
#    is absent from the schema and `prisma migrate dev` re-proposes
#    `ALTER TABLE ... DROP COLUMN "during"` on every single run. Postgres drops
#    the constraint WITH the column and the statement SUCCEEDS: psql exit 0, no
#    warning, and no mention of `event_room_no_overlap` /
#    `equipment_alloc_no_overlap`. The filter is a one-time hand edit; this is
#    what stops the next one from shipping the invariant's destruction.
#
#    Scanned through a SQL-comment stripper on purpose. A migration comment may
#    discuss or quote the statement by name, and that documentation is the most
#    valuable text in the file: a guard that matched raw bytes would ban the
#    warning and force its removal, which is the tail wagging the dog. Only
#    EXECUTABLE SQL is scanned. The shipped baseline carries the executable drop
#    nowhere; `--self-test` fabricates the comment-quoting case as its fixture.
strip_sql_comments() {
  # Removes /* ... */ (multi-line), -- ... (to EOL), and preserves single-quoted
  # literals, so a '...' containing -- or /* cannot corrupt the scan.
  #
  # The delimiter characters are built with sprintf("%c", n) rather than written
  # as literals, because gawk honours /* */ as a comment even
  # inside what looks like a string context, and an awk program that compares
  # against a literal delimiter is one refactor away from being silently eaten.
  awk '
    BEGIN {
      SL = sprintf("%c", 47)   # /
      ST = sprintf("%c", 42)   # *
      DASH = sprintf("%c", 45) # -
      SQ = sprintf("%c", 39)   # '"'"'
      OPEN = SL ST
      CLOSE = ST SL
    }
    {
      line = $0
      if (inblock) {
        j = index(line, CLOSE)
        if (j == 0) next
        line = substr(line, j + 2); inblock = 0
      }
      out = ""; n = length(line); i = 1
      while (i <= n) {
        c = substr(line, i, 1); two = substr(line, i, 2)
        if (c == DASH && two == DASH DASH) break
        if (c == SL && two == OPEN) {
          j = index(substr(line, i + 2), CLOSE)
          if (j == 0) { inblock = 1; i = n + 1 } else { i = i + 2 + j + 1 }
          continue
        }
        if (c == SQ) {
          out = out c; i++
          while (i <= n) {
            cc = substr(line, i, 1)
            out = out cc
            if (cc == SQ) {
              if (substr(line, i + 1, 1) == SQ) { out = out SQ; i = i + 2; continue }
              i++; break
            }
            i++
          }
          continue
        }
        out = out c; i++
      }
      print out
    }
  '
}

# Echoes every migration.sql under $1 whose EXECUTABLE sql drops "during".
scan_for_during_drop() {
  local root="$1" f
  for f in "$root"/*/migration.sql; do
    [ -f "$f" ] || continue
    if strip_sql_comments < "$f" | grep -qiE 'DROP[[:space:]]+COLUMN[[:space:]]+"during"'; then
      echo "$f"
    fi
  done
}

# Negative control. Without it, check 4 is a comment: nobody has yet watched this
# guard go red. Run it — it is cheap, and it is the only evidence the check can look.
#   bash scripts/guards.sh --self-test
if [ "${1:-}" = "--self-test" ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  mkdir -p "$tmp/env/app/lib" "$tmp/env/app/__tests__" "$tmp/env/app/generated"
  printf '%s\n' 'process.env.PORT' > "$tmp/env/app/lib/config.server.ts"
  printf '%s\n' 'process.env.PORT = "3100"' > "$tmp/env/app/__tests__/fixture.test.ts"
  printf '%s\n' 'process.env.NODE_ENV' > "$tmp/env/app/generated/client.ts"
  if [ -n "$(scan_for_environment_reads "$tmp/env")" ]; then
    echo "guards self-test FAILED: registry, generated code or test fixture was rejected"; exit 1
  fi
  printf '%s\n' 'process.env.PORT' > "$tmp/env/app/violation.ts"
  printf '%s\n' 'process.env.NODE_ENV' > "$tmp/env/server.ts"
  env_hits=$(scan_for_environment_reads "$tmp/env")
  if [ "$(printf '%s\n' "$env_hits" | wc -l)" -ne 2 ] \
    || ! grep -q 'app/violation.ts:' <<< "$env_hits" \
    || ! grep -q 'server.ts:' <<< "$env_hits"; then
    echo "guards self-test FAILED: application or entry-point environment read was missed"; exit 1
  fi
  # The real layout is <root>/<migration-name>/migration.sql; the fixtures must
  # match it, or the glob matches nothing and every case passes vacuously —
  # which is exactly what happened the first time this was run.
  mkdir -p "$tmp/quoted/20260101_quoted" "$tmp/executable/20260101_executable" "$tmp/lowercase/20260101_lowercase"
  # A) a comment that NAMES the drop must NOT fire — the case a raw grep would
  #    get wrong.
  printf '%s\n' \
    '/*' \
    '  Deleted statements preserve, by name:' \
    '    ALTER TABLE "EventRoomBooking" DROP COLUMN "during";' \
    '*/' \
    'CREATE TABLE "ok" ("id" TEXT);' > "$tmp/quoted/20260101_quoted/migration.sql"
  # B) an executable drop MUST fire, and must be named.
  printf '%s\n' 'ALTER TABLE "EventRoomBooking" DROP COLUMN "during";' > "$tmp/executable/20260101_executable/migration.sql"
  # C) SQL keywords are case-insensitive, so a hand-written lowercase drop still fires.
  printf '%s\n' 'alter table "EquipmentAllocation" drop column "during" ;' > "$tmp/lowercase/20260101_lowercase/migration.sql"

  a=$(scan_for_during_drop "$tmp/quoted")
  if [ -n "$a" ]; then
    echo "guards self-test FAILED: a comment quoting the drop must not fire"; echo "$a"; exit 1
  fi
  b=$(scan_for_during_drop "$tmp/executable")
  if [ -z "$b" ] || [ "$(echo "$b" | grep -c 'executable/migration.sql')" -ne 1 ]; then
    echo "guards self-test FAILED: an executable drop was not detected by name"; echo "[$b]"; exit 1
  fi
  c=$(scan_for_during_drop "$tmp/lowercase")
  if [ -z "$c" ]; then
    echo "guards self-test FAILED: a lowercase drop was not detected"; exit 1
  fi
  # D) the notices check must pass on a matching pair and fail on drift, in both
  #    directions: a wrong count, a package whose license is not explained, a notice
  #    entry the tree lacks, a wrong dependency version and a runtime package filed
  #    under development. Fixtures are rewritten whole, never patched with sed, so
  #    the case works with any sed and cannot silently no-op. Every run below passes
  #    --force: the fixtures are made up, this host may not be the release platform,
  #    and without the override the platform skip would return success before any
  #    rule ran, which would make the controls vacuous here and red on a machine the
  #    document was not generated on.
  mkdir -p "$tmp/notices/scripts"
  cp scripts/notices.py "$tmp/notices/scripts/notices.py"
  mkdir -p "$tmp/notices/node_modules/.pnpm/demo@1.0.0/node_modules/demo"
  printf '%s\n' '{"name":"demo","version":"1.0.0","license":"MPL-2.0"}' \
    > "$tmp/notices/node_modules/.pnpm/demo@1.0.0/node_modules/demo/package.json"
  printf '%s\n' '{"dependencies":{"demo":"1.0.0"},"devDependencies":{}}' \
    > "$tmp/notices/package.json"

  # write_fixture <count> <notice-entry> <dependency-name> <dependency-version> <table>
  # $table is "runtime" or "dev": where the dependency row is filed.
  write_fixture() {
    local count="$1" entry="$2" dep="$3" dep_version="$4" table="$5" head dev
    head="## Direct runtime dependencies"
    dev=""
    if [ "$table" = "dev" ]; then
      head="## Direct runtime dependencies"
      dev="## Development dependencies
| License | Packages (resolved version) |
| --- | --- |
| MPL-2.0 | \`$dep\` $dep_version |
"
    fi
    {
      printf '%s\n' "$head" '' '| License | Packages (resolved version) |' '| --- | --- |' \
        "| MPL-2.0 | \`$dep\` $dep_version |" ''
      [ -n "$dev" ] && printf '%s' "$dev"
      printf '%s\n' \
        '## Lockfile-resolved transitive licenses' '' \
        "result is $count entries" '' \
        '| License | Entries |' '| --- | --- |' '| MPL-2.0 | 1 |' '' \
        'Entries whose license carries obligations:' '' \
        '| License | Entries | Comes from |' '| --- | --- | --- |' \
        "| MPL-2.0 | $entry | A fixture |" '' \
        'Packages whose installs are restricted to another platform.' '' \
        '## Components shipped in the runtime image'
    } > "$tmp/notices/THIRD_PARTY_NOTICES.md"
  }

  write_fixture 1 '`demo` 1.0.0' demo 1.0.0 runtime
  if ! (cd "$tmp/notices" && python3 scripts/notices.py --force >/dev/null 2>&1); then
    echo "guards self-test FAILED: a matching notices document was reported as drift"; exit 1
  fi

  write_fixture 2 '`demo` 1.0.0' demo 1.0.0 runtime
  if (cd "$tmp/notices" && python3 scripts/notices.py --force >/dev/null 2>&1); then
    echo "guards self-test FAILED: a wrong entry count was not reported"; exit 1
  fi

  write_fixture 1 '`other` 1.0.0' demo 1.0.0 runtime
  if (cd "$tmp/notices" && python3 scripts/notices.py --force >/dev/null 2>&1); then
    echo "guards self-test FAILED: a notice entry that does not match node_modules was not reported"; exit 1
  fi

  write_fixture 1 '`demo` 2.0.0' demo 1.0.0 runtime
  if (cd "$tmp/notices" && python3 scripts/notices.py --force >/dev/null 2>&1); then
    echo "guards self-test FAILED: a notice version that does not match node_modules was not reported"; exit 1
  fi

  write_fixture 1 '`demo` 1.0.0' demo 9.9.9 runtime
  if (cd "$tmp/notices" && python3 scripts/notices.py --force >/dev/null 2>&1); then
    echo "guards self-test FAILED: a dependency table with a wrong version was not reported"; exit 1
  fi

  write_fixture 1 '`demo` 1.0.0' demo 1.0.0 dev
  if (cd "$tmp/notices" && python3 scripts/notices.py --force >/dev/null 2>&1); then
    echo "guards self-test FAILED: a runtime dependency filed under development was not reported"; exit 1
  fi
  rm -rf "$tmp/notices"

  echo "guards: self-test OK (environment boundary, comment-quoted ignored, executable detected, mixed-case detected, notices drift detected, dependency versions detected)"
  exit 0
fi

hits=$(scan_for_during_drop prisma/migrations)
if [ -n "$hits" ]; then
  echo "::error:: A committed migration drops the 'during' column. That column carries both no-double-booking EXCLUDE constraints (event_room_no_overlap, equipment_alloc_no_overlap); Postgres drops the constraint with it, silently. Delete the statement and keep the explanatory comment."
  echo "$hits"
  fail=1
fi

# 5) THIRD_PARTY_NOTICES.md must describe what actually ships. The Dockerfile's
#    runtime stage copies the full node_modules tree, so a dependency bump can add
#    a license obligation (or remove one) without this document saying so. The
#    check reads the installed tree, needs no network, and regenerates the tables
#    it compares against; see the document's own "Keeping this section true".
if ! python3 scripts/notices.py; then
  fail=1
fi

if [ "$fail" -eq 0 ]; then echo "guards: OK"; fi
exit $fail
