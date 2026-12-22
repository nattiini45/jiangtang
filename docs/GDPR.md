# Privacy and data protection

Jiangtang is self-hosted software. The person or organisation that runs an instance decides why
personal data is processed, who may access it and how long it is kept. This document describes what
the code actually stores and transmits so that an operator can make those decisions. It is not legal
advice and it does not certify compliance with the GDPR or any other law.

Upgrades between releases keep the data. There is no upgrade path from a database or uploads
directory from before the first release. The generic CSV, Markdown and workspace-JSON importers are data-entry tools,
not an upgrade path.

## Custom-field history

Custom-field changes on rooms and devices copy up to 20 changed values into the append-only
audit log, with each text value limited to 200 characters. Clearing, archiving or deleting a
custom field does not erase those historical snapshots; avoid putting sensitive personal data
in custom fields unless the installation's retention and access policies cover that history.

## Personal time visibility

Time entries are private by default, including from administrators. On a user's admin page,
an admin can explicitly grant or revoke `time.viewOthers` or `time.editOthers`; editing includes
viewing. Grants and revocations use the same transactional, append-only audit trail as mutations.
Each person's desktop and mobile timesheet names the active people who can see their entries.
Opening someone else's timesheet is recorded at most once per viewer, person and Europe/Berlin day.

The workspace activity page and its MCP tool require `audit.view` (admins by default). Members
retain per-record history and the home's curated operational changes; that view includes only
faults opened/resolved/cancelled/reopened, manual function states and completed rounds, not time-entry
activity, account changes or time-access metadata. Time-entry audit rows are visible only to the entry's owner
or holders of `time.viewOthers`, including after deletion; `audit.view` alone grants no access
to other people's time-entry activity. Grant, revoke and view-accountability rows remain visible
to everyone with `audit.view`. The same ownership rule guards time-entry record history.
Capacity keeps planning assignments visible, but personal logged minutes follow time
permissions. These application controls do not hide data from a database operator or a backup.

## Who is responsible for what

- **The operator is the controller.** You choose the deployment, the accounts, the retention
  window, the backup target and any external provider. The software does not create a relationship
  with a hosted service on your behalf.
- **The software ships no vendor account, no hosted service and no telemetry endpoint.** Optional
  integrations are blank in the environment template and stay inactive until you configure them.
- **The application keeps a local audit log and local search index.** Both contain copies of data
  that also exists in the operational tables; erasing a user does not automatically rewrite every
  derived copy (see [Limits of erasure](#limits-of-erasure)).

## Personal data the database holds

| Store | Typical personal data | Source |
| --- | --- | --- |
| `User` | name, email, initials, role, active flag, weekly capacity, optional image URL | `prisma/schema.prisma` |
| `Session` | IP address, user agent, expiry | `prisma/schema.prisma` |
| `Account` | password hash; provider tokens if an external identity provider is configured | `prisma/schema.prisma` |
| `Invitation` | invited email, name, initials, role, inviter reference, creation/expiry/acceptance/revocation timestamps, and only a SHA-256 token hash; links expire after 7 days, and unaccepted invitations are deleted 90 days after expiry or revocation | `app/domains/auth/users.queries.server.ts` |
| `AccessRequest` | name, email and optional note someone entered on the public request-access form, a SHA-256 hash of the confirmation link (kept after confirmation, so opening the link again says the address is already confirmed), creation/expiry/confirmation/decision timestamps and the deciding admin; unconfirmed requests are deleted when the link expires (24 hours), decided ones 90 days after the decision | `app/domains/auth/access-requests.server.ts` |
| `Verification` | password reset link: user id and a hash of the token, expires after 1 day; legacy invitation payloads are preserved during the invitation-management upgrade | `app/domains/auth/password-reset.server.ts`, `prisma/migrations/20261110203000_invitations/migration.sql` |
| Tickets, tasks, notes, projects, time entries | free text written by users, plus reporter/assignee/author/lead references | `prisma/schema.prisma` |
| `Comment` | free text written by users about a task or ticket, author reference and time; kept after erasure with the author pointing at the deactivated user, deleted with its task or ticket | `prisma/schema.prisma`, `app/domains/comments/` |
| Events | title, description, organiser and contact free-text fields, room names, times; service windows with a covering user | `prisma/schema.prisma` |
| Vendors | contact name, email, phone, address | `prisma/schema.prisma` |
| Attachments | original filename, creator reference, content type and dimensions; the bytes live outside PostgreSQL | `prisma/schema.prisma` |
| `ActivityLog` | actor id, an actor snapshot (name, email, initials) and a structured detail object | `prisma/schema.prisma`, `app/lib/audit.server.ts` |
| `CalendarOutbox` | a serialized event payload (title, description, room names, times), retained as `PENDING`, `SENT`, `FAILED` or `SUPERSEDED` rows | `prisma/schema.prisma`, `app/lib/calendar/publisher.server.ts` |
| `Chunk` | a derived text copy of the records above, including vendor contact details, project lead names and ticket/note/task bodies; optional embedding vector | `app/lib/search/sources.server.ts` |

Free-text fields are not classified automatically. A ticket description, event description, note,
vendor record or attachment filename can contain personal data because a user typed it there.

## The append-only audit log

`ActivityLog` is append-only by default. The database revokes `UPDATE` and `DELETE` from `PUBLIC`
and installs a `BEFORE UPDATE OR DELETE` trigger that raises SQLSTATE `23001`
(`restrict_violation`). The trigger is declared `ENABLE ALWAYS`, so it fires even when
`session_replication_role` is set to `replica`.

Two `SECURITY DEFINER` functions are the sanctioned exceptions:

- `pseudonymize_actor(user_id)` rewrites that actor's snapshot to initials only.
- `prune_activity_log(cutoff)` deletes audit rows older than the cutoff.

Both functions set a transaction-local `jiangtang.audit_bypass` flag for their own statements, use
`search_path = pg_catalog, pg_temp`, and are revoked from `PUBLIC`. This is the design implemented in
the `20261023000300_audit_privacy` migration. A test proves that a direct app-role `UPDATE` or
`DELETE` is still rejected while the flag is not set, including under
`session_replication_role = 'replica'` (`app/domains/auth/__tests__/gdpr.test.ts`).

**Database-level limit.** The bypass is a session setting. Anyone who can execute arbitrary SQL as
the application or migration role can set the same flag and disable the guard for their own
transaction. The trigger protects against application bugs and accidental writes; it does not
protect against a hostile database administrator. Do not set the flag outside the
`20261023000300_audit_privacy` migration; the
repository guard (`bash scripts/guards.sh`) rejects `session_replication_role` references in
application code for the same reason.

## Erasure: pseudonymization, not deletion

An administrator uses the two-step erasure page (`/admin/users/<id>/erase`). The admin must type the
target's exact email address, may not erase themselves, and may not erase the last active
administrator. The operation runs in one transaction in `app/domains/auth/gdpr.server.ts`:

1. `pseudonymize_actor` reduces every audit snapshot for that actor to an object containing only
   the initials (an empty object when the user had none) where the snapshot contained a name or
   email. Rows and attribution stay.
2. Ticket reporter links are set to `null` and the user's rows in the ticket assignee relation are
   deleted.
3. Attachment creator links are set to `null`; the attachment records and stored objects stay.
4. The account's `Account` rows (the password hash and any provider tokens), its `Session` rows (IP
   address and user agent), its password reset links and all invitation records for its email
   (regardless of state or letter case) are deleted. Its inviter references on other invitations
   are cleared, while those other invitations remain.
5. The `User` row is scrubbed and deactivated: name becomes `[pseudonymisiert]`, email becomes
   `erased-<id>@erased.local`, initials become `null`, and `isActive` becomes `false`. The rewritten
   email keeps the unique-email constraint satisfied without exposing the original address.
6. An audit row `UserPseudonymized` records which administrator erased which user id, in the same
   transaction.

Because the sessions and the credential go in the same transaction, no session cookie for the
erased account stays valid and the account cannot sign in again; `requireUser`
(`app/lib/auth.server.ts`) also refuses deactivated accounts.

### Limits of erasure

After the operation, the following data can still exist:

- The `User` row itself: id, role, weekly capacity, image URL, email-verified flag and the rewritten
  email. Its `Account`, `Session`, password reset link and invitation rows are deleted.
  Accounts erased by an older version kept their `Account` rows, including the password hash; an
  operator can remove those with
  `DELETE FROM "Account" WHERE "userId" IN (SELECT id FROM "User" WHERE email LIKE 'erased-%@erased.local');`.
- Other user references that are not part of the erasure path: project lead and creator,
  task creator and assignees, comment author, note author, location/inventory/vendor creator, time-entry user and
  creator, and event service-window covering user. These point at the deactivated user id.
- `ActivityLog` rows. The actor snapshot loses name and email, but the row, its action, its
  timestamps and its `data` object remain. The erasure does not rewrite arbitrary JSON detail in
  other audit rows — for example, a `UserInvited` row records the invitee's email and name.
- Operational content: ticket text, comments, notes, tasks, event organiser/contact text, vendor contact
  details, attachments and filenames, and calendar outbox payloads.
- Derived search chunks and embeddings. There is no automatic reindex when a user is erased, so a
  chunk can keep an old name or contact string until its source record changes and the indexer
  rewrites it.
- Backups. Deleting data in the database does not remove it from existing database backups or from
  upload archives.
- Data on a person's devices (see [Data kept on the device](#data-kept-on-the-device)). The server
  cannot reach a phone's offline queue or its cached pages.

Do not describe this operation as full erasure or as a complete response to a deletion request.
An operator handling such a request must review the items above, delete what policy requires, and
record why any remainder is kept.

## Retention

The audit retention job, `app/lib/retention.boot.server.ts`, runs once
at boot and then daily. It prunes `ActivityLog` rows whose `occurredAt` is older than the cutoff:

- `ACTIVITY_RETENTION_DAYS` sets the window; the default is 2555 days (about seven years). An unset,
  non-numeric or non-positive value falls back to the default rather than failing silently.
- The cutoff is recomputed on every tick from the current time.
- The prune deletes audit rows only. When it deletes at least one row it writes one summary audit
  row (`ActivityLogPruned`) in the same transaction.

A separate lifecycle job, `app/lib/lifecycle-retention.boot.server.ts`, runs at boot and daily.
It never changes the audit log. Each category is deleted independently:

- Sessions and verifications (including legacy invitation and reset tokens) are deleted when
  `expiresAt` is at or before the sweep time.
- An invitation that was never accepted is deleted 90 days after it expired or was revoked,
  whichever applies (expiry when it was never revoked). The invited name and address go with it.
  An accepted invitation stays until its account is erased or pseudonymized. The activity log keeps
  the invite, re-issue and revoke entries for the activity retention period, like every other
  record. The seven-day link lifetime is not a retention period.
- An address holds at most one open invitation. Creating a second one while an invitation for the
  address is pending or expired is refused (re-issue the existing one instead); after a revoke, a
  new invitation can be created. Accepting an invitation revokes every other open invitation for
  the same address, legacy links included, in the same transaction, and logs each revocation.
  Invitation links are stored only as hashes, and acceptance does not verify the email address.
- An access request that was never confirmed is deleted once its 24-hour link expires. A confirmed
  request waits in the approval queue until an admin decides; approved and declined requests are
  deleted 90 days after the decision. Approval creates an ordinary invitation, which then follows
  the invitation rules above. A confirmed request that nobody decides stays in the queue until an
  admin approves or declines it. Erasing an account deletes every access request for its address.
  The activity log keeps the request, confirmation and decision entries (with the name and address)
  for the activity retention period, like the invitation entries.
- Read notifications are deleted when `readAt` is strictly older than 90 days. Unread
  notifications are not pruned.
- Completed calendar outbox rows (`SENT` and `SUPERSEDED`) are deleted when `processedAt` is
  strictly older than 30 days, except for rows still needed for sequence allocation, supersession
  or sync health. For each UID with an existing event or `PENDING`/`FAILED` work, the job preserves
  the highest allocated sequence and the highest `SENT` sequence. It also preserves one global
  latest successful timestamp row among those UIDs when distinct. These old completed anchors are
  bounded by two per UID plus one global row; recent history and conservatively retained rows
  with unknown completion time (`processedAt` null) are outside that bound.
- When an event no longer exists and its UID has no `PENDING` or `FAILED` work, all completed
  rows for that UID are deleted on the next sweep, regardless of age or completion timestamp.
  There is no foreign-key cascade from Event to CalendarOutbox: this is eventual sweep cleanup,
  not atomic event-deletion cleanup. The application currently cancels events rather than
  hard-deleting them. `PENDING` and `FAILED` rows themselves are never pruned.

Outbox payloads are historical snapshots and can contain older titles, descriptions, room names
and times that differ from the current event. Necessary anchors retain those snapshots unchanged;
they are not limited to copies of current event fields. The global success timestamp may recede
or disappear when completed rows of a deleted, quiescent event are removed.

The lifecycle windows are elapsed periods of 30 or 90 times 24 hours, not rounded Berlin calendar
days. Operational records, the search index and attachments otherwise remain until deleted
through the application or by the operator.

The default window is generous. Choosing a shorter window is a deliberate operator decision, and a
shorter window also shortens how long audit detail and old actor snapshots remain available.
Database backups are separate from in-application retention; see
[BACKUP.md](BACKUP.md) and [DEPLOY.md](DEPLOY.md).

## Data kept on the device

The mobile surface (`/m`) is an installable app, and two browser stores on the person's device hold
personal data:

- **The offline capture queue** (IndexedDB database `jiangtang-offline`). A ticket, task or note captured
  while the network is down or the session has expired is kept here with everything typed into the
  form, until it is sent or the person discards it. Each entry records the account that queued it;
  only that account sees, counts and sends it, and the server refuses a capture sent under another
  account's session. Entries queued by an older version of the app carry no owner: the first
  account that signs in on that device takes them over and sends them in its own name. Entries outlive sign-out on purpose, so that nothing typed is lost, and they
  are not removed when an administrator erases the account.
- **The service-worker cache** (CacheStorage `jiangtang-shell-*`). Pages, loader data, uploaded
  images and API answers the person opened, kept so the app can show the last version while
  offline. The sign-in page deletes these caches, and every sign-out and expired session ends
  there; the worker also clears them when a request bounces to the sign-in page. A device that is
  offline when the session ends keeps them until it next reaches the sign-in page.

Shared or lost devices are therefore a matter for device policy (screen lock, separate browser
profiles), and an erasure request should mention data that may still sit on the person's devices.

## Uploads and encryption keys

Uploads are images (JPEG, PNG or WebP, up to 15 MB) validated by magic bytes and decoded with
`sharp`. The ingest path re-encodes the image, which removes EXIF and GPS metadata, bakes the EXIF
orientation into the pixels, and produces a thumbnail. The original filename is kept as database
metadata; the stored object name is an opaque token.

`app/lib/storage/crypto.server.ts` encrypts every stored object and thumbnail with AES-256-GCM as
`iv | authentication tag | ciphertext`. The key comes from `STORAGE_ENCRYPTION_KEY`:

- 64 hexadecimal characters are used directly. Anything else is treated as a passphrase and
  stretched with scrypt against `STORAGE_KEY_SALT` (or the source-committed default salt).
- Production Compose refuses to render without the variable, and the provider throws if it is asked
  to use a missing key in production. Development falls back to an insecure built-in key and logs a
  warning.
- The key is not stored in PostgreSQL and is not included in database backups. Keep an offline copy;
  a different key or a different salt cannot decrypt existing objects.
- Key custody, rotation and destruction are operator responsibilities. Losing the key makes the
  uploads unreadable, including after a restore.

Only the object key, not the bytes, is stored in PostgreSQL. Backups of the database therefore do
not contain uploads, and a database restore does not restore attachments.

## Data that can leave the installation

Every integration below is off when its variables are empty. Configuring one is an operator decision
and may create a processor relationship that the operator has to document.

### CalDAV push and the iCal feed

With `CALDAV_URL`, `CALDAV_USERNAME` and `CALDAV_PASSWORD` set, the outbox worker pushes one `.ics`
resource per event to the configured collection, using HTTP Basic authentication
(`app/lib/calendar/caldav.server.ts`), and deletes that resource when the event is cancelled. The payload contains the event UID, title, description, start
and end times, status/sequence, and the names of the booked rooms. The application stores no external
attendee list; the event's internal service windows (including the covering user) are not part of the
calendar payload. Free text in a title or description can still contain personal data.

With `ICAL_FEED_TOKEN` set, the same event fields are also served as a token-gated `.ics` feed;
anyone who obtains that token can read the feed. The CalDAV collection is written, not read back;
the integration is output-only.

### AI providers

Embedding, reranking and answer generation use OpenAI-compatible HTTP endpoints. They are resolved
from `EMBEDDING_*`, `RERANK_*` and `GENERATION_*` and stay inactive unless a base URL and a model are
both configured (`app/lib/ai/config.server.ts`). With a provider configured:

- Embedding sends chunk text, including any personal data in that text, to `POST /embeddings`.
- Reranking sends the search query and the candidate passages to `POST /rerank`.
- The Ask feature sends the retrieved context to `POST /chat/completions`: up to eight sources, each
  capped at 1500 characters, with a 12,000-character total cap (`app/lib/search/ask.server.ts`).
- The API key, when set, is sent as a Bearer token. Endpoints may be remote or self-hosted.

Without an AI provider, search remains lexical and works on the local index. The index itself is
always local data, even when no provider is configured.

### Error tracking and alerting

- `GLITCHTIP_DSN` enables Sentry-protocol error reporting through `@sentry/node`
  (`app/lib/observability/sentry.server.ts`). It sends exception events and a 20% trace sample. The
  SDK's `dataCollection` option is set so that user info, cookies, HTTP bodies, database query data,
  URL query strings, queue arguments, local variables in stack frames and client-address request
  headers are not sent. Still sent: the request method and path, the other request headers (the
  cookie header is removed and authorization values are replaced with `[Filtered]`), the server host
  name, the runtime and operating-system details the SDK adds, and the exception type, message and
  stack trace without local variable values. In request paths, request header values, span names and
  breadcrumb URLs, the iCal feed token and the invite token are replaced with `:token`; query
  strings and fragments are removed from URLs. Console output is not sent as breadcrumbs. The
  application does not scrub exception messages, so data that appears in an error message or stack
  can be included.
- `ALERT_WEBHOOK` makes the alerting sidecar post a downtime message, including the health response
  body, to a Mattermost- or Slack-compatible webhook (`docker-compose.yml`, `ops/alerting/`).
- Application logs contain request method, path (including query strings) and status, plus error
  details. Keep log storage and access under the same policy as the database.

### Backups

With a WAL-G target configured, PostgreSQL backups — including all personal data in the database —
are uploaded to that object store. Backup retention is a count of full base backups, not a number
of days. Uploads are outside WAL-G. See [BACKUP.md](BACKUP.md) for the complete recovery model.

## Operator responsibilities

At a minimum, an operator should:

- decide the legal basis, publish an appropriate privacy notice, and document processors for every
  configured integration;
- restrict administrative access, protect the environment file, and keep the storage key and backup
  credentials separate from the data they protect;
- choose and document the audit retention window, and delete other records when policy requires it;
- review erasure requests against the limits above instead of treating the admin action as complete;
- test restores, including the key needed to read uploaded files;
- keep the deployment patched and monitor the audit and application logs.

## Where this behaviour is implemented

- Erasure and pruning: `app/domains/auth/gdpr.server.ts`, `app/domains/auth/users.queries.server.ts`,
  `app/routes/_desktop.admin.users.$id_.erase/route.tsx`.
- Audit guard and privileged functions: the `20261023000300_audit_privacy` migration.
- Invariant verification: `ops/postgres/verify-invariants.sql`.
- Retention: `app/lib/retention.boot.server.ts`, `app/lib/lifecycle-retention.boot.server.ts`.
- Data on the device: `app/lib/pwa/offline-queue.ts`, `app/lib/pwa/purge-caches.ts`, `public/sw.js`.
- Calendar: `app/lib/calendar/`.
- Search index: `app/lib/search/`.
- AI providers: `app/lib/ai/`.
- Upload encryption and metadata stripping: `app/lib/storage/crypto.server.ts`,
  `app/lib/storage/image.server.ts`, `app/lib/storage/fs-provider.ts`.
- Behavioural tests: `app/domains/auth/__tests__/gdpr.test.ts`,
  `app/lib/__tests__/retention.test.ts`.
