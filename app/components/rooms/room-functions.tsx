import { useEffect, useRef, useState } from "react";
import {
  Link,
  useBlocker,
  useFetcher,
  useNavigate,
  useRouteLoaderData,
  type Location,
} from "react-router";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { FunctionStateDialog } from "./function-state-dialog";
import { focusFromReport, ReportForm, type ReportBusy } from "./report-form";
import { DeviceStateBadge, SeverityBadge, ToneBadge } from "./fault-badges";
import { faultImpact, type Severity } from "~/domains/functions/hall-faults";
import type { RoomDashboardData } from "~/domains/rooms/rooms.dashboard.server";
import type { RoomFunctionState } from "~/domains/functions/functions.queries.server";
import { useLocale, useT } from "~/i18n/use-t";
import { formatDate, formatDateTime } from "~/i18n/format";
import { Button, buttonVariants } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { Label } from "~/components/ui/label";
import { Select } from "~/components/ui/select";

const TOP = "top";

export function RoomFunctions({
  functions,
  roomId,
  impacts,
  roomFaults,
  mobile = false,
  roomSlug,
  knownIssues,
  fixFunctions = functions.map((row) => ({ id: row.functionId, name: row.name })),
}: {
  functions: RoomFunctionState[];
  roomId: string;
  impacts: Record<string, Severity | null>;
  roomFaults: RoomDashboardData["roomFaults"];
  mobile?: boolean;
  roomSlug?: string;
  knownIssues?: string | null;
  fixFunctions?: { id: string; name: string }[];
}) {
  const t = useT();
  const locale = useLocale();
  const desktop = useRouteLoaderData<{ user: { role: string } }>("routes/_desktop");
  const phone = useRouteLoaderData<{ user: { role: string } }>("routes/m");
  const admin = (desktop ?? phone)?.user.role === "ADMIN";
  const [open, setOpen] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ functionId: string } | null>(null);
  // Switching panels unmounts the open form, and with it a save or its missing photos.
  const [busy, setBusy] = useState<ReportBusy>(null);
  // A click elsewhere while saving waits for the outcome, so a failure is not lost.
  // The target is kept here because a live update can reset the blocker meanwhile.
  const waiting = useRef<Location | null>(null);
  const blocker = useBlocker(({ nextLocation }) => {
    if (busy !== "saving") return false;
    waiting.current = nextLocation;
    return true;
  });
  const navigate = useNavigate();
  const triggers = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (saved) focusFromReport(triggers.current[saved.functionId]);
  }, [saved]);

  useEffect(() => {
    const next = waiting.current;
    if (busy === "saving" || !next) return;
    waiting.current = null;
    if (blocker.state === "blocked") blocker.reset();
    if (open === null) void navigate(next, { state: next.state });
  }, [blocker, busy, navigate, open]);

  const toggle = (key: string) => (next: boolean) => {
    setSaved(null);
    setOpen(next ? key : null);
  };
  const onSaved = (functionId: string) => {
    setBusy(null);
    setOpen(null);
    setSaved({ functionId });
  };
  const reportHref = (functionId?: string) =>
    `/m/tickets/new?roomId=${roomId}${functionId ? `&functionId=${functionId}` : ""}`;

  const name = (row: RoomFunctionState) => (
    <h3 className="min-w-0 text-sm leading-7 font-semibold break-words" title={row.name}>
      {row.name}
    </h3>
  );
  const badge = (row: RoomFunctionState) => (
    <ToneBadge
      tone={
        row.state === "DOWN"
          ? "fault"
          : row.state === "LIMITED"
            ? "warning"
            : row.state === "WORKS"
              ? "operational"
              : "neutral"
      }
      label={t(`functions.state.${row.state}`)}
    />
  );
  const evidence = (row: RoomFunctionState) =>
    row.state === "MISSING"
      ? t("functions.missing")
      : row.manualReason
        ? t("functions.manual", { reason: row.manualReason })
        : row.state === "WORKS" && row.lastCheckedAt
          ? t("functions.confirmed", { date: formatDateTime(locale, row.lastCheckedAt) })
          : row.causes.length
            ? row.since
              ? t("functions.since", { date: formatDateTime(locale, row.since) })
              : t("functions.before", { date: formatDate(locale, "2026-11-13T00:00:00Z") })
            : t("functions.never");
  const details = (row: RoomFunctionState) => (
    <div className="flex min-w-0 flex-col gap-1">
      {row.faults.map((fault) => (
        <p key={fault.id} className="text-sm break-words">
          <Link
            className="underline underline-offset-4"
            to={`${mobile ? "/m" : ""}/tickets/${fault.id}`}
          >
            {fault.title}
          </Link>
        </p>
      ))}
      {row.devices.length ? (
        <ul className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
          {row.devices.map((device) => (
            <li key={device.id} className="flex max-w-full min-w-0 items-center gap-1.5 text-xs">
              <span className="min-w-0 truncate" title={device.name}>
                {device.name}
              </span>
              {device.status !== "OPERATIONAL" || impacts[device.id] ? (
                <DeviceStateBadge status={device.status} impact={impacts[device.id] ?? null} />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-muted-foreground text-xs break-words">{evidence(row)}</p>
      {row.expectationNote ? (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          {row.expectationNote}
        </p>
      ) : null}
      <KnownFixes fixes={row.knownFixes} roomSlug={roomSlug} />
    </div>
  );
  const override = (row: RoomFunctionState) =>
    admin ? <FunctionStateDialog roomId={roomId} functionId={row.functionId} /> : null;

  return (
    <section className="min-w-0" aria-labelledby="room-functions-title">
      {roomFaults.length ? (
        <ul className="bg-card shadow-surface-2 mb-3 divide-y rounded-lg">
          {roomFaults.map((fault) => (
            <li
              key={fault.id}
              id={`room-fault-${fault.id}`}
              className="flex min-w-0 scroll-mt-20 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm"
            >
              <span className="font-semibold">{t("functions.roomFault")}</span>
              <SeverityBadge severity={faultImpact(fault)} />
              <Link
                className="min-w-0 break-words underline underline-offset-4"
                to={`${mobile ? "/m" : ""}/tickets/${fault.id}`}
              >
                {fault.title}
              </Link>
              <span className="text-muted-foreground nums ml-auto text-xs">
                {t("functions.since.fault", { date: formatDate(locale, fault.occurredAt) })}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Collapsible open={open === TOP} onOpenChange={toggle(TOP)} disabled={busy !== null}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="room-functions-title" className="text-base font-semibold">
            {t("functions.title")}
          </h2>
          {mobile ? (
            <Button asChild variant="secondary" className="min-h-11">
              <Link to={reportHref()}>{t("functions.report")}</Link>
            </Button>
          ) : functions.some((row) => row.hasCarrier) ? (
            <CollapsibleTrigger type="button" className={buttonVariants({ variant: "secondary" })}>
              {t("functions.report")}
            </CollapsibleTrigger>
          ) : (
            <Button asChild variant="secondary">
              <Link to={`/tickets/new?roomId=${roomId}`}>{t("functions.report")}</Link>
            </Button>
          )}
        </div>
        {mobile ? null : (
          <CollapsiblePanel className="bg-card shadow-surface-2 mb-3 rounded-lg p-4">
            <ReportForm
              functions={functions}
              roomId={roomId}
              onCancel={() => setOpen(null)}
              onSaved={onSaved}
              onBusy={setBusy}
            />
          </CollapsiblePanel>
        )}
      </Collapsible>
      <p role="status" className={saved ? "text-muted-foreground mb-3 text-sm" : "sr-only"}>
        {saved ? t("functions.saved") : null}
      </p>
      {!functions.length ? (
        <p className="text-muted-foreground text-sm">{t("functions.empty")}</p>
      ) : mobile ? (
        <ul className="bg-card shadow-surface-2 divide-y rounded-lg">
          {functions.map((row) => (
            <li
              key={row.functionId}
              id={`function-${row.functionId}`}
              className="flex min-w-0 scroll-mt-20 flex-col gap-2 p-3"
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">{name(row)}</div>
                {override(row)}
                {row.hasCarrier ? (
                  <Button asChild variant="tertiary" size="compact" className="min-h-11">
                    <Link
                      to={reportHref(row.functionId)}
                      aria-label={t("functions.reportFor", { name: row.name })}
                    >
                      {t("functions.reportShort")}
                    </Link>
                  </Button>
                ) : null}
              </div>
              <div>{badge(row)}</div>
              {details(row)}
            </li>
          ))}
        </ul>
      ) : (
        <div className="bg-card shadow-surface-2 overflow-x-auto rounded-lg">
          <table className="w-full min-w-[40rem] table-fixed border-collapse text-left">
            <colgroup>
              <col className="w-[22%]" />
              <col className="w-48" />
              <col />
              <col className="w-36" />
            </colgroup>
            <thead>
              <tr className="border-border text-muted-foreground border-b text-xs">
                <th scope="col" className="px-4 py-2 font-normal">
                  {t("functions.list.function")}
                </th>
                <th scope="col" className="px-2 py-2 font-normal">
                  {t("functions.list.state")}
                </th>
                <th scope="col" className="px-2 py-2 font-normal">
                  {t("functions.list.cause")}
                </th>
                <th scope="col" className="px-4 py-2">
                  <span className="sr-only">{t("functions.col.actions")}</span>
                </th>
              </tr>
            </thead>
            {functions.map((row) => (
              <Collapsible
                key={row.functionId}
                open={open === row.functionId}
                onOpenChange={toggle(row.functionId)}
                disabled={busy !== null}
                render={
                  <tbody
                    id={`function-${row.functionId}`}
                    className="border-border scroll-mt-20 border-b last:border-b-0"
                  />
                }
              >
                <tr className="align-top">
                  <th scope="row" className="px-4 py-2.5 text-left font-normal">
                    {name(row)}
                  </th>
                  <td className="px-2 py-2.5">
                    <div className="flex h-7 min-w-0 items-center">{badge(row)}</div>
                  </td>
                  <td className="px-2 py-2.5">{details(row)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      {override(row)}
                      {row.hasCarrier ? (
                        <CollapsibleTrigger
                          type="button"
                          ref={(node: HTMLButtonElement | null) => {
                            triggers.current[row.functionId] = node;
                          }}
                          aria-label={t("functions.reportFor", { name: row.name })}
                          className={buttonVariants({ variant: "tertiary", size: "compact" })}
                        >
                          {t("functions.reportShort")}
                        </CollapsibleTrigger>
                      ) : null}
                    </div>
                  </td>
                </tr>
                <CollapsiblePanel render={<tr />}>
                  <td colSpan={4} className="bg-muted px-4 py-4">
                    <ReportForm
                      functions={functions}
                      roomId={roomId}
                      preselected={row.functionId}
                      onCancel={() => setOpen(null)}
                      onSaved={onSaved}
                      onBusy={setBusy}
                    />
                  </td>
                </CollapsiblePanel>
              </Collapsible>
            ))}
          </table>
        </div>
      )}
      {knownIssues && roomSlug ? (
        <EarlierNote note={knownIssues} roomSlug={roomSlug} functions={fixFunctions} />
      ) : null}
    </section>
  );
}

export function KnownFixes({
  fixes,
  roomSlug,
  expanded = false,
}: {
  fixes: RoomFunctionState["knownFixes"];
  roomSlug?: string;
  expanded?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  if (!fixes.length) return null;
  return (
    <details open={expanded || undefined} className="min-w-0">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">
        {t("functions.fixes.count", { count: fixes.length })}
      </summary>
      <ul className="divide-y">
        {fixes.map((fix) => (
          <li key={fix.id} className="min-w-0 space-y-2 py-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-semibold">{fix.title}</p>
            <p className="whitespace-pre-wrap">{fix.resolution}</p>
            {fix.resolvedAt ? (
              <p className="text-xs text-muted-foreground nums">
                {formatDateTime(locale, fix.resolvedAt)}
              </p>
            ) : null}
            {roomSlug ? <FixEditor fix={fix} roomSlug={roomSlug} /> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function FixEditor({
  fix,
  roomSlug,
}: {
  fix: RoomFunctionState["knownFixes"][number];
  roomSlug: string;
}) {
  const t = useT();
  const fetcher = useFetcher<{ error?: string }>();
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-sm underline underline-offset-4">
        {t("functions.fixes.edit")}
      </summary>
      <fetcher.Form
        method="post"
        action={`/rooms/${roomSlug}/fixes`}
        className="flex flex-col gap-3"
      >
        <input type="hidden" name="id" value={fix.id} />
        <Label htmlFor={`fix-title-${fix.id}`}>{t("functions.fixes.problem")}</Label>
        <Input id={`fix-title-${fix.id}`} name="title" defaultValue={fix.title} required />
        <Label htmlFor={`fix-resolution-${fix.id}`}>{t("functions.fixes.helped")}</Label>
        <Textarea
          id={`fix-resolution-${fix.id}`}
          name="resolution"
          defaultValue={fix.resolution ?? ""}
          rows={2}
          required
        />
        {fetcher.data?.error ? (
          <p role="alert" className="text-destructive text-sm">
            {fetcher.data.error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            name="intent"
            value="edit"
            disabled={fetcher.state !== "idle"}
            className="min-h-11"
          >
            {t("common.save")}
          </Button>
          <Button
            name="intent"
            value="drop"
            variant="secondary"
            formNoValidate
            className="min-h-11"
            disabled={fetcher.state !== "idle"}
          >
            {t("functions.fixes.drop")}
          </Button>
        </div>
      </fetcher.Form>
    </details>
  );
}

function EarlierNote({
  note,
  roomSlug,
  functions,
}: {
  note: string;
  roomSlug: string;
  functions: { id: string; name: string }[];
}) {
  const t = useT();
  const fetcher = useFetcher<{ error?: string }>();
  return (
    <details className="mt-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">
        {t("functions.fixes.earlierNote")}
      </summary>
      <p className="mb-3 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{note}</p>
      <fetcher.Form
        method="post"
        action={`/rooms/${roomSlug}/fixes`}
        className="flex flex-col gap-3"
      >
        <input type="hidden" name="intent" value="move" />
        <input type="hidden" name="note" value={note} />
        <Label className="flex flex-col gap-1.5">
          {t("functions.list.function")}
          <Select name="functionId" defaultValue="" required>
            <option value="">{t("functions.choose")}</option>
            {functions.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </Select>
        </Label>
        <p className="text-xs text-muted-foreground">{t("functions.fixes.moveHelp")}</p>
        {fetcher.data?.error ? (
          <p role="alert" className="text-destructive text-sm">
            {fetcher.data.error}
          </p>
        ) : null}
        <Button
          disabled={fetcher.state !== "idle" || !functions.length}
          className="self-start min-h-11"
        >
          {t("functions.fixes.move")}
        </Button>
      </fetcher.Form>
    </details>
  );
}
