# Project map

Where to look in Jiangtang when you want to change something. Read
[AGENTS.md](../AGENTS.md) first for the commands and the golden rules, then use this map to
find the file that owns the behaviour. [ARCHITECTURE.md](ARCHITECTURE.md) explains why the code
is shaped this way and [conventions.md](conventions.md) the code rules. For an exhaustive,
regenerable listing of every route, domain, model and test, see [CODE-INDEX.md](CODE-INDEX.md)
(`pnpm code-index`).

## Orientation

- Commands, golden rules, migration procedure — [AGENTS.md](../AGENTS.md)
- Domain model, route trees, invariants, auth, storage, search — [ARCHITECTURE.md](ARCHITECTURE.md)
- Code rules: imports, audit funnel, validation, i18n, time, UI — [conventions.md](conventions.md)
- What each feature does — [FEATURES.md](FEATURES.md)
- Vocabulary for devices, functions, state and work — [GLOSSARY.md](../GLOSSARY.md)
- Product intent and the Fluid Functionalism design rules — [PRODUCT.md](../PRODUCT.md),
  [DESIGN.md](../DESIGN.md)
- Device kinds, properties and the shipped library/catalog — [KIND-LIBRARY.md](KIND-LIBRARY.md)

## Find the code for a task

- **Change the data model or add a migration** — `prisma/schema.prisma`, then a new folder in
  `prisma/migrations/` (hand-write any `EXCLUDE`/`CHECK`/trigger; never edit an applied
  migration). Architecture and invariants: [ARCHITECTURE.md](ARCHITECTURE.md);
  post-deploy check: `ops/postgres/verify-invariants.sql`.
- **Change business logic for an area** — `app/domains/<area>/`: `*.queries.server.ts` (reads),
  `*.mutations.server.ts` (writes), `*.schema.ts` (zod), `__tests__/`. Routes call these, never
  Prisma directly.
- **Add or change a page or endpoint** — `app/routes/` is filesystem routing (never edit
  `app/routes.ts`). Desktop: `app/routes/_desktop.<feature>/route.tsx`; mobile PWA:
  `app/routes/m.<feature>/route.tsx`; public/machine routes sit at the top level. Every loader
  and action must call `requireUser`/`requireRole` itself; a deliberately public route goes on
  the `PUBLIC` list in `test/routes/route-auth-guard.test.ts` with a reason.
- **Write a mutation that must be audited** — wrap it in `txWithAudit` from
  `app/lib/audit.server.ts`; the audit log is append-only. Publish after commit with `emitChange`
  from `app/lib/realtime/`.
- **Touch bookings or double-booking** — `app/lib/booking.server.ts` (`insertOrConflict`); the
  no-double-booking `EXCLUDE` constraints live in the database and must never be weakened.
- **Work on search, Ask or embeddings** — `app/lib/search/` (indexer, chunking, hybrid query),
  `app/lib/ai/` (embedding/generation/rerank clients), `app/domains/search/`, and the
  `app/routes/api.search/` and `app/routes/api.ask/` routes. `Chunk` rows are derived data.
- **Auth, sign-in, roles, two-factor, invitations** — `app/domains/auth/`, `app/lib/auth.server.ts`,
  `app/lib/rbac.server.ts`.
- **Translations or locale** — `app/i18n/catalog/de/` and `app/i18n/catalog/en/` (add keys to
  both), registered in `app/i18n/index.ts`. Every user-visible string goes through `useT()`/`t()`.
- **Uploads, images, storage** — `app/lib/storage/` (EXIF/GPS is stripped; only the object key is
  stored), `app/domains/attachments/`.
- **Calendar, iCal feed, CalDAV** — `app/domains/calendar/`, `app/lib/calendar-entries.ts`,
  `app/lib/calendar/`.
- **The MCP server** — `app/lib/mcp/` and [MCP.md](MCP.md).
- **The mobile PWA and offline queue** — `app/lib/pwa/`, `app/routes/m.*`,
  [MOBILE-PWA.md](MOBILE-PWA.md).
- **Background jobs and boot modules** — any `*.boot.server.ts` (auto-discovered; export
  `register(app, ctx)`, contract in `app/server/boot.ts`); `app/lib/jobs.server.ts`. Never edit
  `server.ts` to add one.
- **Tests** — cross-cutting suites in `test/`, browser specs in `e2e/`, and colocated
  `__tests__/` next to the code. Database tests exercise the real constraint or transaction.
- **Deploy, backup, restore, alerting** — `ops/`, [DEPLOY.md](DEPLOY.md), [BACKUP.md](BACKUP.md).

## Layout at a glance

- `app/routes/` — filesystem routes (desktop `_desktop.*`, mobile `m.*`, public/machine).
- `app/domains/` — business logic per area (queries / mutations / schemas / tests).
- `app/components/` — React components; `components/ui/` holds the shadcn primitives.
- `app/lib/` — shared server and client helpers (auth, audit, storage, search, calendar, realtime, ai).
- `app/i18n/` — message catalogs, locale resolution, formatting.
- `app/server/` — the boot-module contract.
- `prisma/` — `schema.prisma`, `migrations/`, seed.
- `test/`, `e2e/` — Vitest suites and Playwright specs.
- `ops/` — backup, restore, alerting and the PostgreSQL invariant check.
- `scripts/` — guards, generators and operator tools (including `generate-code-index.ts`).
