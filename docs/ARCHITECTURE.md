# Architecture

Jiangtang (讲堂, "lecture hall") is a self-hosted workspace for an AV or facilities team. One
installation serves one team; separate organisations run separate installations. This document
describes how the code is organised and which guarantees the database and the application keep. For installation see [DEPLOY.md](DEPLOY.md), for
recovery [BACKUP.md](BACKUP.md), for personal data [GDPR.md](GDPR.md) and for day-to-day code rules
[conventions.md](conventions.md).

External clients can use the authenticated MCP server; [MCP.md](MCP.md) documents connection,
tools, resources, prompts and the permission/audit boundary. There is no built-in agent.

## Purpose and shape

- One TypeScript application: **React Router v7** in framework mode on **Vite**, served by a small
  **Express** server (`server.ts`). There is no separate API service and no separate SPA.
- **PostgreSQL 18** with the `btree_gist`, `vector` (pgvector) and `pg_trgm` extensions, accessed
  through **Prisma 7** (Rust-free, `@prisma/adapter-pg`). The Prisma client is generated into
  `app/generated/prisma/` and imported from `~/generated/prisma/client`, never from
  `@prisma/client`.
- UI: React 19, Tailwind v4 and shadcn/ui primitives in `app/components/ui/`.
- Language: English and German (see [Internationalisation](#internationalisation)).
- Production: Docker Compose with Caddy (TLS), the app, a one-shot migrate job and PostgreSQL with
  WAL-G archiving. See [Operations](#operations).

## Domain model

The schema lives in `prisma/schema.prisma`. The main families:

| Family                 | Models                                                                         | Notes                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Rooms                  | `Campus` → `Building` → `Room`                                                 | Bookable spaces. A `Room` carries capabilities (projector, microphones, recording), a status and external links. See [Rooms and locations](#rooms-and-locations). |
| Locations              | `Location` (self-referencing tree, `LocationKind`: site, building, room, storage, rack, vehicle, …) | Any place where things are or happen, independent of rooms. A subtree must be reparented before a parent is deleted. |
| Equipment              | `EquipmentModel` (models), `Equipment` (instances)                            | Fixed or pooled mobility, spare/substitute links, per-type attributes (network, microphone, lamp).            |
| Stock                  | `InventoryItem`, `Vendor`                                                      | Optional SKU and serial, unique in the database; quantity, warranty, supplier. May link to an `Equipment`.    |
| Tickets                | `Ticket`                                                                       | Incident, request or repair. A repair may be created already resolved ("born resolved").                     |
| Events                 | `Event`, `EventRoomBooking`, `EquipmentAllocation`, `ServiceWindow`            | Multi-room events, pooled equipment allocations, setup/standby/teardown windows.                              |
| Work                   | `Project`, `Task`, `TaskAssignees`, `TaskDependency`, `TimeEntry`              | Projects nest. Tasks have lanes, fractional ordering, dependencies (a DAG), per-assignee estimates, timers.   |
| Notes                  | `Note`                                                                         | Markdown text, tags, pinning, archiving; attachable to a project or a location.                               |
| People                 | `User`, `Session`, `Account`, `Verification`                                   | Better Auth tables plus the domain fields `role` (`ADMIN` or `MEMBER`), `initials`, `isActive`.               |
| Files                  | `Attachment`                                                                   | Metadata and an object key only; the bytes live in the storage provider.                                      |
| History                | `ActivityLog`                                                                  | Append-only audit trail, one row per meaningful mutation.                                                     |
| Calendar output        | `CalendarOutbox`                                                               | Transactional outbox for CalDAV publishing.                                                                   |
| Search                 | `Chunk`, `SearchIndexJob`                                                      | Derived index rows, rebuilt from the domain rows; never a source of truth.                                    |

Library properties use ordinary `CustomField` rows with stable keys and MODEL/DEVICE levels;
model values live in `EquipmentModel.customValues`, and `getFieldSchema` resolves labels for all readers.

`WorkPlan` holds a sourced recurring round or device inspection, its responsible person and
room/device scope. `SemesterStart` supplies explicit anchors; month intervals advance from the
actual inspection or round completion date, clamping month ends in Europe/Berlin. Occurrences
are derived, not background-generated tasks. A planned round links its plan and scheduled date;
the unique pair makes starting it idempotent. Inspection results are append-only boolean
`EquipmentReading` rows with a plan link, scheduled occurrence date and report reference. Their managed reading definition
cannot be edited through ordinary custom-field controls. A failed result opens a device fault,
linked to its room function where available; a later pass never silently resolves that fault.
Calendar and home read the same occurrence query. Templates stay off until an admin enables them.
Calendar entries and home summaries group devices by plan and day after resource filtering.

Room types and expectations are data: `RoomTypeFunction` lists a type's expected functions;
`RoomFunctionExpectation` adds or drops one for a room. `getFunctionStates` combines those with
carrier/path-device evidence. Missing carriers are gaps, never automatic faults. Startup adds
the shipped type content and copies true legacy room flags once, guarded by `LibraryState`;
failures roll back that transaction and retry at the next start without blocking the app.

### Rooms and locations

Rooms and locations are two independent concepts, and both stay. Do not merge them, and do not
treat a location as a kind of room or a room as a kind of location.

- **A room is a bookable space.** `Room` sits in the `Campus` → `Building` → `Room` hierarchy and
  is what events book: `EventRoomBooking` (with the no-double-booking `EXCLUDE` constraint) and
  `ServiceWindow` point at it. Fixed equipment (`Equipment.roomId`; `null` means the movable
  pool), tickets and photo attachments can point at a room too.
- **A location is any place where things are or happen.** It can be a storage shelf, a rack, a
  vehicle, an external site, a virtual place, or a building or room in its own right
  (`LocationKind`). It does not have to be a room and is not tied to one. Stock
  (`InventoryItem.locationId`), tasks, notes and vendors point at a location, always optionally,
  with `ON DELETE SET NULL`.
- **There is no link between the two trees today.** `Room` has no location column and `Location`
  has no room column, so a location of kind `ROOM` and a `Room` with the same name are unrelated
  rows. A stock item reaches a room only through its optional `Equipment` link.

When adding a feature, pick by purpose: anything that is booked, scheduled into or checked for
conflicts uses `Room`; anything that says where something is kept or where work happens uses
`Location`. A design for unifying the trees exists ([PLACES-UNIFICATION-DESIGN.md](PLACES-UNIFICATION-DESIGN.md));
it is parked, not planned.

Tickets and tasks are linked in both directions (`Ticket.taskId`, `Task.ticketId`) with
`ON DELETE SET NULL`, so deleting one never deletes the other. The `workitem` view in the database
lists tasks and tickets through one shared lane vocabulary (see the migrations below).

Foreign keys carry explicit referential actions. The rule is: rows that are never hard-deleted
(rooms, events, equipment with allocations, notes' authors) use `RESTRICT`; rows that merely point
at a user or a container use `SET NULL` so that deleting a user or retiring a project does not
delete work.

## Code layout

```
app/
  routes/        filesystem routes (flatRoutes), one folder per route
  domains/       business logic per area: queries, mutations, schemas, tests
  components/    React components; components/ui/ holds the primitives
  lib/           shared server and client helpers (auth, audit, storage, search, calendar, realtime, ai)
  i18n/          message catalogs, locale resolution, formatting
  server/        boot-module contract
  generated/     generated Prisma client (not committed)
prisma/          schema.prisma, migrations/, seed.ts
scripts/         guards.sh, demo seed data, live retrieval eval
ops/             backup, restore, alerting and the invariant check for PostgreSQL
docker/          notes for the production stack; compose files are in the repository root
test/            cross-cutting Vitest suites (database, migrations, ops, search)
e2e/             Playwright specs
docs/            this documentation
```

Domain code in `app/domains/<area>/` follows one naming scheme: `*.queries.server.ts` (reads),
`*.mutations.server.ts` (writes), `*.schema.ts` (zod schemas) and a `__tests__` folder. Routes
call domain functions; they do not talk to Prisma directly.

### Route trees

Routing is file based through `flatRoutes()` in `app/routes.ts`, which is never edited. Parentheses
are optional segments in `flatRoutes`, so the two surfaces are:

- **Desktop**: the pathless `_desktop` layout renders at `/`. Examples: `app/routes/_desktop._index`
  (dashboard), `_desktop.tasks.*`, `_desktop.board`, `_desktop.projects.*`, `_desktop.notes.*`,
  `_desktop.rooms.*`, `_desktop.locations.*`, `_desktop.inventory.*` (equipment, models, stock),
  `_desktop.events.*`, `_desktop.tickets.*`, `_desktop.search`, `_desktop.activity`,
  `_desktop.timesheet`, `_desktop.capacity`, `_desktop.analytics._index`, `_desktop.import` and
  `_desktop.admin.*` (users, invitations, erasure).
- **Mobile PWA**: the `m` prefix (`/m`), for example `app/routes/m._index`, `m.tasks.*`,
  `m.notes.new`, `m.board`, `m.rooms.*`, `m.tickets.*`, `m.search` and `m.offline`. It has its own
  shell, a web manifest and a service worker (`app/lib/pwa/`), and an offline queue that replays
  captured tickets, tasks and notes exactly once (ticket photos are never queued: offline, the
  `/m/quick-entry` form keeps them until the person retries or saves the ticket without them). See
  [mobile installation and updates](MOBILE-PWA.md) for install hints, launch assets and the
  waiting-worker update flow.
- **Public or machine routes**: `login`, `logout`, `accept-invite.$token`, `reset-password.$token`, `healthz`,
  `calendar.$token.ics` (token-gated iCal feed), `export.workspace[.]json`, `notes.$id.export`,
  `attachments.upload`, `attachments.$key`, `api.search`, `api.ask`, `api.events.check-conflict`
  and `prefs.locale`.

Both `/` and `/m` render the same operational home projection from `app/domains/dashboard/`.
The nullable `User.homeLayout` JSON stores the five block IDs, their order and visibility/emphasis.
The auth domain validates and updates only the authenticated user's preference through `txWithAudit`;
missing preferences use the default. `/changes` and `/m/changes` paginate only operational changes,
not the admin audit feed. Old queued captures to `/m?index` still use the capture action.
The authenticated `/home-layout` resource action saves the arrangement. The mobile worker caches
the quick-entry document and loader data, and the shell warms its route modules after worker
control, so the capture form stays available even when it has not been opened online yet.

`app/domains/readings/` owns append-only device observations and the shared service-limit
projection used by the device, home and due list. Reading definitions use a separate store
from ordinary custom values. Installation from stock and its counter-reset observation commit
with their audit rows in one transaction; ordinary stock withdrawal does not imply installation.
See [readings and service limits](KIND-LIBRARY.md#readings-and-service-limits) for the rules.

Root server middleware in `app/lib/view.server.ts` selects the surface for page GETs before
loaders run. A one-year `view` cookie overrides `Sec-CH-UA-Mobile`, then a phone user-agent
fallback; tablets default to desktop. Supported desktop URLs map to their mobile counterparts,
and desktop-only pages fall back to `/m`. Room and equipment QR links retain capture context.
The middleware uses React Router's `v8_middleware` support so single-fetch redirects keep the
framework protocol; mutations and resource endpoints are not rerouted. Authenticated switches
POST to `/prefs/view`, and desktop-only mobile links identify their persistent desktop handoff.
Sign-in, two-factor and invitation landing reuse the same sanitized mapping. Mandatory admin
two-factor enrollment remains reachable on the desktop account page.

Both layouts redirect anonymous visitors to `/login`, but they are not the guard: every loader and
action calls `requireUser` or `requireRole` itself (see [Authentication and roles](#authentication-and-roles)).
A new public route goes on the `PUBLIC` list in `test/routes/route-auth-guard.test.ts`, with its
reason.

### Workspace calendar

`/calendar` is independent of the event list at `/events`; `/m/calendar` is its mobile day
agenda. The old `/events?view=month|week|day|rooms|calendar` links redirect with their filters.
The public `/calendar/<token>/ics` feed and CalDAV continue publishing only events.

`app/domains/calendar/calendar.sources.server.ts` registers the read-only sources. Each source
has an id, a choice (id, catalog label and default visibility), and one bounded range read that
returns `CalendarEntry[]` from `app/lib/calendar-entries.ts`. Entries carry a globally unique id,
kind label, title, half-open interval, whole-day flag, record URL and related resources. Timed
events/service windows keep their instants; task/project/renewal date ranges include the end's
Berlin civil day. Warranty and team-defined dates occupy a whole Berlin day. Faults use their
occurrence instant, marked as points with a one-millisecond interval for overlap checks. Settled tasks and archived/inapplicable
field definitions stay out. DATE values are read by joining definitions with stored JSON values,
not by a fixed list of fields, so a new active definition appears immediately.

To add an inspection, loan or another dated record, implement a source with a range-constrained
batch query, map to that contract and register it in `calendarSources`. Reuse a choice to group
it with an existing switch, or give it its own translated choice. Routes and renderers consume
the registry's choices and generic entries and need no change. Add range, applicability and
resource-association tests alongside the source. Never query once per record or catch a failed
source: the whole request must fail visibly. `getWorkspaceCalendar` validates the 366-day bound
before starting any reads and combines enabled sources with resource pickers and occupancy.

`kinds` is the explicit comma-separated choice in the URL (empty means none); absence enables
everything except faults. It persists through view/date navigation on both surfaces. Resource
filters are an intersection: unassociated tasks and projects disappear when a room or device is
selected, consistently in every view. A task can associate through its linked ticket, stock
through its linked equipment, and equipment through its room. Room occupancy is deliberately
independent of visibility, status and equipment filters, so hiding an entry cannot advertise a
booked hour as free. It is not a second source of booking truth; the database still arbitrates.

The month shows at most three entries per day followed by a count linking to that day. Week and
day views place whole-day and several-day date entries in the header band above the timed grid.
Filter submissions flush their pending location synchronously before another navigation can
derive its URL, preserving the most recent choice even while a previous range is still loading.

### Server entry and boot modules

`server.ts` builds the Express app, mounts Vite (development) or the static build (production),
then runs every boot module before the React Router catch-all. A boot module is any file named
`app/**/*.boot.server.ts` that exports `register(app, ctx)` and, optionally, `order` (lower runs
first; middleware uses negative values). The contract is in `app/server/boot.ts`. Boot modules
register routes (SSE, auth), middleware (locale, logging) and background jobs (calendar drain,
search indexer, retention, warranty sweep). Timers must be `unref()`'d and cleared through
`ctx.onShutdown`. Add a boot module rather than editing `server.ts`.

## Data layer and migrations

`app/lib/db.server.ts` creates the single `db` client and the `Tx` type. Its pool sets
`TimeZone=UTC` for every session; the adapter serialises dates as offset-less UTC strings, which is
only correct under a UTC session. All `DateTime` columns are `@db.Timestamptz(3)`.

The migration chain in `prisma/migrations/` is a fresh-install baseline of seven files. Prisma
cannot model range types, exclusion constraints, triggers, functions, generated columns or views, so
the hand-written SQL sits inside these migrations, next to the Prisma-generated statements:

| Migration                                      | Contents                                                                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `20261023000000_extensions`                    | `btree_gist`, `vector`, `pg_trgm`.                                                                                                        |
| `20261023000100_core_schema`                   | Enums, tables, foreign keys and the indexes Prisma models.                                                                                |
| `20261023000200_booking_constraints`           | Generated `during tstzrange` columns and the two GiST `EXCLUDE` constraints (rooms, pooled equipment); the room renewal-order `CHECK`.    |
| `20261023000300_audit_privacy`                 | The append-only guard trigger on `ActivityLog`, and the privileged `pseudonymize_actor` and `prune_activity_log` functions.              |
| `20261023000400_search_indexes`                | The generated weighted `tsvector` column on `Chunk`, the cosine HNSW index and the trigram and lexeme GIN indexes.                       |
| `20261023000500_workitem_view`                 | The `workitem_lane` mapping table (reference data) and the `UNION ALL` view over tasks and tickets.                                      |
| `20261023000600_time_tracking_constraints`     | `CHECK (endsAt IS NULL OR endsAt > startsAt)` and a partial unique index allowing one running timer per user.                            |

Later migrations follow the baseline in timestamp order (`20261105000000_note_version` adds the
`Note.version` concurrency token). `test/migration-baseline.test.ts` checks the seven baseline files
and requires every later directory to sort after them with a `<UTC timestamp>_<name>` name.

Rules for the chain:

- Migrations are append-only. Never edit, rename, squash or reorder one that has been applied.
- `pnpm db:deploy` (`prisma migrate deploy`) is the only way a migration is applied outside local
  authoring. Never use `prisma db push`: it would reconcile the hand-written objects away.
- `prisma.config.ts` derives a shadow database name (`jiangtang_shadow`) so that `migrate dev` and
  `migrate diff --from-migrations` never reset the development database.

### Adding a migration

1. Edit `prisma/schema.prisma` and run `pnpm db:generate`.
2. Draft the SQL:
   `pnpm exec prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script`.
3. Create `prisma/migrations/<UTC timestamp>_<name>/migration.sql` and paste the draft.
4. Hand-edit it. The draft will propose `DROP COLUMN "during"` and drop the generated `tsv` column
   and other objects Prisma cannot see; remove those statements. Add any `CHECK`, `EXCLUDE`,
   trigger, function, view or generated column your change needs, in the same file.
5. Apply with `pnpm db:deploy` and restart the dev server (`tsx watch` does not reload
   `app/generated/`).
6. Extend `ops/postgres/verify-invariants.sql` if the migration adds an invariant the schema cannot
   express, and add a test that exercises the constraint.

`scripts/guards.sh` fails a migration whose executable SQL drops `during`, and
`test/migration-baseline.test.ts` pins the shape of the chain.

## Invariants

These hold regardless of which UI path writes the data. Each is enforced in the database or by a
test, and weakening one needs a deliberate review.

- **No double booking.** `EventRoomBooking` and `EquipmentAllocation` each have a generated
  `during` range column (`[start, end)`, half-open) and a GiST `EXCLUDE` constraint over
  `(resource, during)` where `cancelled = false`. A conflict raises SQLSTATE `23P01`;
  `insertOrConflict` in `app/lib/booking.server.ts` turns it into `BookingConflictError` (HTTP 409).
  UI pre-checks (`api.events.check-conflict`) are only an accelerator.
- **Audited health exceptions for new reservations.** Initial and later room bookings lock the
  current `Room` row; equipment allocations lock the current `Equipment` row before checking
  health and mobility. OUT_OF_SERVICE rooms and FAULTY/MAINTENANCE pooled equipment require
  `healthOverrideConfirmed === true` and a trimmed, nonblank `healthOverrideReason`. Shared typed
  descriptors drive UI controls, MCP discovery and the structured `HEALTH_OVERRIDE_REQUIRED`
  rejection. The existing booking/allocation audit stores the actual unhealthy status and reason
  with the authenticated actor in the same transaction. RETIRED equipment cannot be overridden;
  existing reservations and service-window behavior stay unchanged. Asset locks serialize health
  changes through the reservation commit, while EXCLUDE remains the final overlap protection.
- **Shown status is derived; booking reads the stored one.** `Room.status` and `Equipment.status`
  are typed by people, and no fault or ticket writes them. Room and device pages, lists, search
  snippets and the MCP `shownState` fields combine the stored value with the open incidents
  (`app/domains/functions/hall-faults.ts`), so a hall or a device with an open fault is never shown
  as fine. Booking and the health exceptions above read the stored values only: an open fault does
  not block or flag a reservation.
- **Append-only audit.** `ActivityLog` is written in the same transaction as each mutation through
  `txWithAudit` in `app/lib/audit.server.ts`. A trigger (`ENABLE ALWAYS`) rejects `UPDATE` and
  `DELETE` unless a transaction-local setting, `jiangtang.audit_bypass`, is on. Only the two
  `SECURITY DEFINER` functions set it. Raw `db.$transaction` in `app/domains/` is banned by
  `scripts/guards.sh`.
- **EXIF and GPS stripped.** Uploaded images are decoded and re-encoded with `sharp`; only the
  object key is stored in the database.
- **Berlin time, UTC storage.** Instants are `timestamptz`; display and `datetime-local` conversion
  use `Europe/Berlin` (`app/lib/time.server.ts`, `app/i18n/format.ts`). Every `.ics` object embeds
  a `VTIMEZONE`.
- **Change notifications after commit.** `emitChange` issues a PostgreSQL `NOTIFY` once the
  transaction has resolved. Clients treat events as a hint to refetch.
- **One running timer per user, positive intervals.** Enforced by the time tracking migration.
- **Unique stock identifiers.** `InventoryItem.sku` and `serial` are unique in the database; both
  are nullable, so items with neither coexist.
- **Exclusive, two-ended equipment connections.** An endpoint's primary key is its port ID.
  A composite foreign key preserves its device ownership, and a unique connection/device pair
  requires different devices. Deferred constraint triggers require exactly two endpoints at
  commit. Connected ports cannot be deleted; retiring equipment leaves its connections intact.

`ops/postgres/verify-invariants.sql` checks these catalog objects after every deploy; the migrate
job fails, and the app never starts, if one is missing.

## Authentication and roles

Better Auth (`app/lib/auth.server.ts`) provides email and password sign-in with cookie sessions.
Access is invitation-only by default: the public `/sign-up/email` path is disabled, and admins create
one-time invitation links in `/admin/users` (`accept-invite.$token`). The sign-up policy
(`/admin/sign-up`, stored in the settings store) can switch on request access when email works:
`request-access` and `request-access_.verify.$token` record and confirm a request
(`app/domains/auth/access-requests.server.ts`), and an admin's approval issues an ordinary
invitation, so every account still starts from one. While the policy says new accounts are never
admins, an open admin invitation becomes a member one when it is re-issued or accepted; the
first-admin bootstrap (`app/lib/auth-bootstrap.server.ts`) is exempt. The two roles are `ADMIN` (also
manages accounts) and `MEMBER`; `app/lib/rbac.server.ts` holds the permission matrix (`can`,
`roleRequiredFor`); `requireUser` and `requireRole` in
`app/lib/auth.server.ts` guard loaders and actions. Every protected route's loader
and action calls one of them itself rather than relying on its layout, because a single-fetch `.data`
request with `?_routes=` runs only the named loaders. `test/routes/route-auth-guard.test.ts` calls
every handler anonymously and fails unless it redirects to `/login` without touching the database
client first; the public routes (sign-in, sign-out, invitation acceptance, the token-gated password
reset page, the token-gated iCal feed, the health check, the language switch and the 404 catch-all)
are on its explicit list.
Failed sign-ins are throttled per email (10) and per client address (30; an IPv6 client counts per
/64) within 15 minutes by `app/lib/login-throttle.server.ts`; it runs as a Better Auth hook, so the
login form and `/api/auth/sign-in/email` share it. The client address is the right-most
`X-Forwarded-For` entry, which assumes exactly one proxy (Caddy) in front of the app. While an
email is over its limit even the right password is refused, so anyone who knows an address can keep
that account locked by repeating failed attempts. The state is in memory for the single app
process: restarting the app container clears every lock.
`sanitizeNext` restricts post-login redirects to local paths. Signed-in users change their own
password on `/account` (linked from the user block in the sidebar) through Better Auth's
`changePassword`, which needs the current password and signs out their other sessions. A forgotten
password is reset through a one-time link (`app/domains/auth/password-reset.server.ts`) that an
admin issues from the user's page or the operator prints with `pnpm admin:reset-password <email>`.
With tested SMTP settings, Better Auth can also issue a hashed reset identifier for an active
account with a verified address. The same audited transaction consumes the link, changes the
credential and revokes sessions and personal access tokens. Emailed invitations have a separate
proof tied to the address and the underlying single-use invitation; copying the manual link does
not carry that proof. Accounts invited by hand can verify through Better Auth from My account.
The first admin of a production installation comes from
`ADMIN_EMAIL` and `ADMIN_PASSWORD` (`app/lib/auth-bootstrap.server.ts`), and the bootstrap acts only
while no active admin exists, so a fresh installation and a full lockout can both be recovered from
the environment (recovering an existing account needs `ADMIN_PASSWORD` to match its current
password); in development a seeded admin is created. Erasing a user pseudonymizes the account instead of deleting history; see
[GDPR.md](GDPR.md) and `app/domains/auth/gdpr.server.ts`.

## Storage

Uploads go through the `StorageProvider` seam (`app/lib/storage/storage.server.ts`). The shipped
provider (`app/lib/storage/fs-provider.ts`) writes to a local directory (`STORAGE_DIR`), accepts
JPEG, PNG and WebP up to 15 MB after a magic-byte check, strips metadata by re-encoding, creates a
thumbnail and encrypts the object with AES-256-GCM (`STORAGE_ENCRYPTION_KEY`). Objects are served
through `attachments.$key`, which checks the session. A different backend (for example S3) plugs in
behind the same interface.

## Calendar output

The signed-in workspace calendar is described [above](#workspace-calendar). Room occupancy
uses booking windows independently of parent event times and never hides active bookings under
entry visibility, event status or equipment filters. Empty hourly slots prefill the existing creation forms. Exact
UTC hints preserve both occurrences of the repeated autumn hour only while they match the
submitted Berlin fields; mutations and conflict pre-checks resolve them identically. These hints
do not bypass the database booking constraints.

On the phone, `/m/rooms/:slug?date=YYYY-MM-DD` reuses that booking read model for a selected
Berlin day, keeping room status separate from reservations and retaining full booking intervals.
`/m/events/:id` exposes event, booking, allocation and service-window detail, with a deliberate
Reopen action for cancelled events. Reopening returns the event to PLANNED without restoring
previous room or equipment bookings; those must be booked separately. `/m/notes/:id` remains
read-only and renders note content through the shared safe Markdown preview. Both authenticate
before calling domain queries or mutations. Their list and search links
stay mobile; broader event, note, project and equipment editing remains on desktop.

When CalDAV is configured, event mutations enqueue a `CalendarOutbox` row in the same transaction (one row per event UID and
iCal `SEQUENCE`, unique in the database), so calendar downtime never blocks a write. A drain worker
(`app/lib/calendar/calendar.boot.server.ts`, `app/lib/calendar/outbox.server.ts`) publishes pending rows in
sequence order through a `CalendarPublisher`. A failed push is retried with exponential backoff
(capped at an hour) for 72 hours before it is parked as `FAILED`; a later change of the same event
supersedes a failed op, since every row carries the event's full state, so one bad push never holds
back the next. `/admin/search-index` lists retrying and parked pushes, the last success and the last
error, and offers a connection check. The real publisher writes an event with `PUT` and removes a
cancelled one with `DELETE`. It is a zero-dependency CalDAV client (`app/lib/calendar/caldav.server.ts`) configured with
`CALDAV_URL`, `CALDAV_USERNAME` and `CALDAV_PASSWORD`; without them a no-op publisher is used and
the worker stays idle and mutations skip enqueueing before allocating a sequence. Event detail
reports `calendarSync.configured` to desktop, mobile and MCP; unconfigured UI says “Not configured.”
On first configured startup, initialization under the global drain lock and sorted UID locks marks
existing PENDING work SUPERSEDED with an audit reason, then queues current snapshots atomically.
Candidates have `endsAt` strictly after today's Europe/Berlin midnight, including overnight events
and events that ended earlier today. All non-CANCELLED statuses qualify. A current/future CANCELLED
event gets only a REMOVE, and only when an earlier UPSERT was SENT, FAILED, attempted or PENDING
before initialization superseded it. Even a PENDING UPSERT with zero attempts may have reached
the calendar before a crash between the remote PUT and the SENT update. Past/boundary-ended
cancellations and cancellations without any such publication evidence
are not replayed. SENT/FAILED/history stay intact and new sequences exceed the retained maximum.
Replacement snapshots inherit any unexpired retry delay from attempted PENDING work, so
initialization does not bypass the drain's network-failure backoff.
The empty, expand-only `CalendarPublicationInitialization` table records successful first activation
by marker existence; disposition, snapshot audits and marker commit together. Initialization uses no
CalDAV HTTP, retries on later worker ticks after failure/lock contention, and gates draining until
complete without blocking application startup. This is first activation only: destination migration,
re-enable catch-up and periodic reconciliation are not provided.
The token-gated iCal feed (`calendar.$token.ics`, `ICAL_FEED_TOKEN`) renders
live events with the same builder (`app/lib/calendar/ical.server.ts`). Publishing is output-only.

## Search and AI (optional)

- **Index.** `Chunk` rows are derived from tasks, tickets, notes, projects, stock, equipment,
  events, locations, rooms and vendors (`app/lib/search/sources.server.ts`). The indexer
  (`app/lib/search/indexer.server.ts`, started by `app/lib/search/index.boot.server.ts`) reconciles on boot and
  every minute, and also reacts to realtime events with a short debounce. It writes without audit
  rows. `SEARCH_INDEXER=off` disables it.
- **Retrieval.** `app/lib/search/query.server.ts` runs lexical arms (`simple` and `german` text
  search, trigram similarity for typos) and, when an embedding provider is configured, a dense
  pgvector arm. Results are fused with reciprocal rank fusion and optionally reranked.
- **Ask.** `app/lib/search/ask.server.ts` and `api.ask` stream an answer with citations when a
  generation provider is configured; otherwise they return the cited results.
- **Providers.** `app/lib/ai/` resolves each capability (embedding, rerank, generation) from
  environment variables (`EMBEDDING_*`, `RERANK_*`, `GENERATION_*`) and speaks OpenAI-compatible
  HTTP. Each is off when unset. The dense column is `vector(1024)` for the life of the database.
  Nothing is bundled or downloaded, and nothing calls an external service unless the operator
  configures one.

## Realtime

`emitChange` (`app/lib/realtime/emit.server.ts`) sends a `NOTIFY` on the `jiangtang_changes`
channel with `{ entityType, id, op, ts }`. One shared `pg` client (`app/lib/realtime/listener.server.ts`, not part
of the Prisma pool) listens and fans events out to per-session Server-Sent Events streams mounted at
`/api/realtime` (`app/lib/realtime/realtime.boot.server.ts`, session-gated). A short ring buffer supports
`Last-Event-ID` resume. Browsers use `app/lib/realtime/use-live-refetch.ts` to refetch affected data; live updates
are an accelerator, and a reconnect refetches everything. An open stream is re-checked on each
heartbeat and ends once its account is deactivated or erased, so revocation does not wait for a
reconnect.

## Internationalisation

- **Catalogs.** Typed in-house catalogs, no runtime dependency: `app/i18n/catalog/en/<area>.ts` and
  `app/i18n/catalog/de/<area>.ts`, merged in `app/i18n/index.ts`. Keys are dot paths such as
  `rooms.list.empty`. The German catalog defines `MessageKey`; a parity test keeps both languages
  identical in keys and `{placeholders}`.
- **Use.** Components call `useT()` (`app/i18n/use-t.ts`); server code calls `t(locale, key)` or
  `tr(key)`. `tr` reads the locale of the current request from an `AsyncLocalStorage` scope opened
  by `app/i18n/locale.boot.server.ts`, so domain and validation errors come out in the visitor's
  language. Schemas mark keys with `msgKey` and translate at the edge with `localizeMessage`.
- **Resolution.** The `locale` cookie (set by the switcher through `prefs.locale`), then the
  `Accept-Language` header, then `DEFAULT_LOCALE`, then English (`app/i18n/locale.server.ts`).
- **`DEFAULT_LOCALE`** (`en` or `de`, default `en`) is the installation language. It also decides
  everything that has no request: the demo data set (`scripts/seed/localized.ts`), the meta lines
  in the search index, the Ask system prompt and the iCal feed name.
- **Formatting.** `app/i18n/format.ts` formats dates and numbers for the locale and always on the
  Europe/Berlin wall clock.
- User-entered data is never translated. Imports accept enum labels in any supported language
  (`app/i18n/aliases.ts`).

## Operations

- **Compose stack.** `docker-compose.yml` defines `postgres` (a local image with pgvector and the
  WAL-G binary, `ops/postgres/Dockerfile.walg`), `migrate` (applies migrations, then runs
  `ops/postgres/verify-invariants.sql`), `app`, `caddy` (`Caddyfile`; no response compression, which would break
  the event stream), a `backup` job, a profile-gated `restore` job and an `alerting` sidecar that
  idles without a webhook. `docker-compose.dev.yml` is the development database only; `docker-compose.rehearsal.yml`
  supports a local plain-HTTP rehearsal. See `docker/README.md` and [DEPLOY.md](DEPLOY.md).
- **Backups.** WAL-G base backups and WAL archiving for point-in-time recovery, plus a coherent
  database-and-uploads recovery path. `ops/postgres/backup.sh`, `ops/postgres/restore.sh`,
  `ops/postgres/restore-drill.sh` and `ops/postgres/select-backup.py` implement them; [BACKUP.md](BACKUP.md) is the runbook and states what is
  not proven.
- **Health and errors.** `healthz` reports readiness; structured logs come from
  `app/lib/observability/`; `GLITCHTIP_DSN` enables Sentry-compatible error reporting; the
  optional alerting job posts to `ALERT_WEBHOOK`.
- **Background jobs** run inside the app process: calendar drain, search reconcile, audit
  retention (`ACTIVITY_RETENTION_DAYS`, default 2555 days) and a daily warranty-expiry count.
  New jobs use pg-boss in the same database. At first startup it creates its own `pgboss` schema
  (the app role needs permission to create a schema); Prisma only manages the application schema.
  Register a queue at boot after the queue service starts, then call `enqueueJob` inside the caller's
  transaction. If an enqueue fails, the transaction rolls back. Payloads should reference
  application rows rather than contain credentials. Workers can retry a job, so handlers must
  tolerate repeated delivery. Lifecycle cleanup runs on startup and at 03:00 UTC daily;
  pg-boss retains the result and retry state for recent runs. If the queue can't start or the
  cleanup can't register, the app still starts and the cleanup keeps its local timer.
- **Installation settings** are read on demand. Non-secret values can be pinned by an environment
  override. Secret values use AES-256-GCM bound to the setting key, are only read by server-side
  consumers, and are not included in audit entries or change notifications.

## Testing and guards

- `pnpm test` runs Vitest against an isolated `<database>_test` database that the global setup
  creates, migrates and seeds. It pins `DEFAULT_LOCALE=de`; English is covered by dedicated specs.
- `pnpm test:e2e` runs Playwright against a separate `_e2e` database on a loopback port.
- `bash scripts/guards.sh` bans direct `@prisma/client` imports, raw `db.$transaction` in
  `app/domains/`, `session_replication_role` outside the audit migration and any migration that
  drops `during`; `--self-test` proves the guard can fail.
- Doc links are checked by `docs/__tests__/doc-links.test.ts`.
