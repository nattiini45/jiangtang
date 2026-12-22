import { useEffect, useRef, useState } from "react";
import { data, Form, Link, useNavigation, type ShouldRevalidateFunctionArgs } from "react-router";
import { Button } from "@ui-sdk/react/button";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Textarea } from "@ui-sdk/react/textarea";
import { Circle, Info } from "lucide-react";
import type { Route } from "./+types/route";
import { buttonVariants } from "~/components/ui/button";
import { fieldClassName } from "~/components/ui/input";
import { RouteErrorBoundary } from "~/components/route-error-boundary";
import { accountMailReady } from "~/domains/auth/account-mail.server";
import {
  countAccessRequests,
  decideAccessRequest,
  listAccessRequests,
} from "~/domains/auth/access-requests.server";
import { accessDecisionSchema } from "~/domains/auth/access-requests.schema";
import { getSignupPolicy, saveSignupPolicy } from "~/domains/auth/signup-policy.server";
import { requireRole } from "~/lib/auth.server";
import { toErrorResponse, ValidationError } from "~/lib/errors.server";
import { safeParseForm, z } from "~/lib/validation.server";
import { t } from "~/i18n";
import { formatDateTime } from "~/i18n/format";
import { metaLocale } from "~/i18n/meta";
import { useLocale, useT } from "~/i18n/use-t";

const noStore = { headers: { "Cache-Control": "no-store" } };
const PAGE_SIZE = 50;
const policyForm = z.object({
  mode: z.enum(["invite", "request"]).optional(),
  domains: z.string().max(5000).default(""),
  defaultRole: z.enum(["MEMBER", "ADMIN"]).default("MEMBER"),
  neverAdmin: z.literal("on").optional(),
});
const choice =
  "grid size-5 shrink-0 place-items-center rounded-full border border-input focus-visible:outline-2 focus-visible:outline-ring data-checked:bg-selected data-disabled:opacity-50";

// A page past the end, e.g. after its last request was decided, shows the last one.
async function readQueue(asked: number) {
  const total = await countAccessRequests();
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Number.isInteger(asked) ? Math.min(Math.max(asked, 1), pages) : 1;
  const requests = await listAccessRequests({
    offset: (page - 1) * PAGE_SIZE,
    limit: PAGE_SIZE,
  });
  return { requests, total, page };
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireRole(request, "ADMIN");
  const asked = Number(new URL(request.url).searchParams.get("page"));
  const [policy, mailReady, first] = await Promise.all([
    getSignupPolicy(),
    accountMailReady(),
    readQueue(asked),
  ]);
  // Someone else can decide a request between the count and the read.
  const expected = Math.min(PAGE_SIZE, first.total - (first.page - 1) * PAGE_SIZE);
  const queue = first.requests.length === expected ? first : await readQueue(asked);
  return data({ policy, mailReady, ...queue }, noStore);
}

export async function action({ request }: Route.ActionArgs) {
  const actor = await requireRole(request, "ADMIN");
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    throw new Response(null, { status: 403 });
  }
  const form = await request.clone().formData();
  try {
    if (form.get("intent") === "decide") {
      const parsed = await safeParseForm(request, accessDecisionSchema);
      if (!parsed.success) return data({ formErrors: parsed.formErrors }, { status: 422 });
      const result = await decideAccessRequest(
        parsed.data.id,
        parsed.data.decision,
        actor,
        request,
      );
      return data({ decided: { ...result, id: parsed.data.id } }, noStore);
    }
    const parsed = await safeParseForm(request, policyForm);
    if (!parsed.success) return data({ fieldErrors: parsed.fieldErrors }, { status: 422 });
    await saveSignupPolicy(actor, {
      mode: parsed.data.mode ?? (await getSignupPolicy()).mode,
      domains: parsed.data.domains.split(/[\s,]+/).filter(Boolean),
      defaultRole: parsed.data.defaultRole,
      neverAdmin: parsed.data.neverAdmin === "on",
    });
    return data({ saved: true }, noStore);
  } catch (error) {
    if (error instanceof ValidationError) {
      return data(
        { fieldErrors: error.fieldErrors, formErrors: error.formErrors },
        { status: 422 },
      );
    }
    throw toErrorResponse(error);
  }
}

// A refused decision means the queue on screen is stale, so it is refetched like after a success.
export function shouldRevalidate({
  actionStatus,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  return actionStatus === 422 || defaultShouldRevalidate;
}

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: t(metaLocale(matches), "signup.admin.meta") }];
}

export default function SignUpAdmin({ loaderData, actionData }: Route.ComponentProps) {
  const t = useT();
  const locale = useLocale();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const { policy, mailReady, requests, total, page } = loaderData;
  const [neverAdmin, setNeverAdmin] = useState(policy.neverAdmin);
  const [role, setRole] = useState<string | null>(policy.defaultRole);
  const fieldErrors = actionData && "fieldErrors" in actionData ? actionData.fieldErrors : {};
  const formErrors = actionData && "formErrors" in actionData ? actionData.formErrors : [];
  const error = (name: string) =>
    (fieldErrors as Record<string, string[] | undefined>)?.[name]?.[0];
  const decided = actionData && "decided" in actionData && !busy ? actionData.decided : null;
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const submitted = useRef<{ index: number; page: number } | null>(null);
  const paged = useRef(false);
  const [submittedName, setSubmittedName] = useState("");

  // The decided row is gone, and with it the focused button. Its successor now has its index.
  // actionData arrives before the revalidated queue does, so wait until navigation is idle.
  useEffect(() => {
    const from = submitted.current;
    if (!from || busy) return;
    submitted.current = null;
    const rows = list.current?.children;
    const index = rows ? (page < from.page ? rows.length - 1 : from.index) : 0;
    const next = rows?.[Math.min(index, rows.length - 1)] as HTMLElement | undefined;
    (next ?? heading.current)?.focus();
  }, [busy, actionData, page]);

  useEffect(() => {
    if (!paged.current) return;
    paged.current = false;
    heading.current?.focus();
  }, [page]);

  const pageButton = (to: number, label: string) => {
    const className = buttonVariants({ variant: "secondary", size: "sm" });
    return to < 1 || (to - 1) * PAGE_SIZE >= total ? (
      <Button type="button" disabled className={className}>
        {label}
      </Button>
    ) : (
      <Link
        to={`?page=${to}`}
        preventScrollReset
        // A modified click opens another tab, so this page does not change.
        onClick={(event) => (paged.current = !(event.metaKey || event.ctrlKey || event.shiftKey))}
        className={className}
      >
        {label}
      </Link>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header>
        <h1 className="type-display">{t("signup.admin.title")}</h1>
        <p className="text-muted-foreground max-w-prose text-sm">{t("signup.admin.intro")}</p>
      </header>

      <Form
        method="post"
        className="bg-card shadow-surface-2 grid max-w-3xl gap-5 rounded-lg p-4"
        aria-labelledby="signup-policy"
      >
        <input type="hidden" name="intent" value="policy" />
        <fieldset className="grid gap-2">
          <legend id="signup-policy" className="type-subtitle mb-2">
            {t("signup.admin.who")}
          </legend>
          <RadioGroup name="mode" defaultValue={policy.mode} className="grid gap-2">
            {(["invite", "request"] as const).map((mode) => (
              <label
                key={mode}
                className="has-[[data-checked]]:border-primary flex items-start gap-3 rounded-md border p-3 text-sm has-[[data-disabled]]:opacity-70"
              >
                <Radio value={mode} className={choice} disabled={mode === "request" && !mailReady}>
                  <RadioIndicator>
                    <Circle aria-hidden className="size-2 fill-current" />
                  </RadioIndicator>
                </Radio>
                <span className="min-w-0">
                  <span className="block font-medium">{t(`signup.mode.${mode}`)}</span>
                  <span className="text-muted-foreground block">
                    {t(`signup.mode.${mode}.help`)}
                  </span>
                </span>
              </label>
            ))}
          </RadioGroup>
          {!mailReady ? (
            <p className="bg-status-warning/15 flex gap-2 rounded-md p-2 text-sm">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                {t("signup.admin.noMail")}{" "}
                <Link to="/admin/mail" className="underline underline-offset-4">
                  {t("signup.admin.noMailLink")}
                </Link>
              </span>
            </p>
          ) : null}
          {error("mode") ? <p className="text-destructive text-sm">{error("mode")}</p> : null}
        </fieldset>

        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("signup.admin.domains")}</span>
          <Textarea
            name="domains"
            defaultValue={policy.domains.join("\n")}
            rows={3}
            spellCheck={false}
            autoCapitalize="none"
            className={`${fieldClassName} min-h-20 p-2`}
            aria-invalid={error("domains") ? true : undefined}
          />
          <span className="text-muted-foreground">{t("signup.admin.domainsHelp")}</span>
          {error("domains") ? <span className="text-destructive">{error("domains")}</span> : null}
        </label>

        <fieldset className="grid gap-2 text-sm">
          <legend className="mb-1 font-medium">{t("signup.admin.defaultRole")}</legend>
          <RadioGroup
            name="defaultRole"
            value={neverAdmin ? "MEMBER" : role}
            onValueChange={setRole}
            className="flex flex-wrap gap-x-5 gap-y-1"
          >
            {(["MEMBER", "ADMIN"] as const).map((value) => (
              <label
                key={value}
                className="min-h-control flex items-center gap-2 has-[[data-disabled]]:cursor-not-allowed has-[[data-disabled]]:text-muted-foreground has-[[data-disabled]]:opacity-60"
              >
                <Radio value={value} className={choice} disabled={value === "ADMIN" && neverAdmin}>
                  <RadioIndicator>
                    <Circle aria-hidden className="size-2 fill-current" />
                  </RadioIndicator>
                </Radio>
                {t(`auth.role.${value}`)}
              </label>
            ))}
          </RadioGroup>
          {neverAdmin ? (
            <span className="text-muted-foreground">{t("signup.admin.roleLocked")}</span>
          ) : null}
        </fieldset>

        <label className="flex items-center justify-between gap-4 text-sm">
          <span className="min-w-0">
            <span className="block font-medium">{t("signup.admin.neverAdmin")}</span>
            <span className="text-muted-foreground block">{t("signup.admin.neverAdminHelp")}</span>
          </span>
          <Switch
            name="neverAdmin"
            checked={neverAdmin}
            onCheckedChange={(checked) => setNeverAdmin(checked === true)}
            className="bg-switch-track data-checked:bg-fluid-accent relative h-5 w-[34px] shrink-0 rounded-full transition-colors duration-160 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-ring) motion-reduce:transition-none"
          >
            <SwitchThumb className="bg-switch-thumb absolute start-0.5 top-0.5 size-4 rounded-full shadow-(--switch-shadow) transition-transform duration-160 ease-(--ease-press) data-checked:translate-x-3.5 motion-reduce:transition-none rtl:data-checked:-translate-x-3.5" />
          </Switch>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" className={buttonVariants()} disabled={busy}>
            {t("signup.admin.save")}
          </Button>
          {actionData && "saved" in actionData ? (
            <p role="status" className="text-sm">
              {t("signup.admin.saved")}
            </p>
          ) : null}
        </div>
      </Form>

      <section
        aria-labelledby="signup-queue"
        className="bg-card shadow-surface-2 max-w-3xl rounded-lg p-4"
      >
        <h2
          id="signup-queue"
          ref={heading}
          tabIndex={-1}
          className="type-subtitle mb-3 flex items-center gap-2"
        >
          {t("signup.queue.title")}
          <span className="bg-muted nums rounded px-1.5 text-sm">{total}</span>
        </h2>
        {formErrors?.length ? (
          <p role="alert" className="text-destructive mb-2 text-sm">
            {formErrors[0]}
          </p>
        ) : null}
        {/* Always rendered: a live region that appears together with its text often stays silent. */}
        <p role="status" className={decided ? "mb-2 text-sm" : "sr-only"}>
          {decided ? (
            <span key={decided.id}>
              {submittedName ? (
                <span className="sr-only">
                  {t("signup.queue.resultFor", { name: submittedName })}{" "}
                </span>
              ) : null}
              {t(
                decided.decision === "declined"
                  ? "signup.queue.declined"
                  : decided.mailed
                    ? "signup.queue.approved"
                    : "signup.queue.approvedNoMail",
              )}
            </span>
          ) : null}
        </p>
        {requests.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("signup.queue.empty")}</p>
        ) : (
          <ul ref={list} className="divide-y">
            {requests.map((row, index) => (
              <li
                key={row.id}
                tabIndex={-1}
                aria-labelledby={`request-${row.id}-name request-${row.id}-meta`}
                className="flex flex-wrap items-center gap-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p
                    id={`request-${row.id}-name`}
                    className="truncate text-sm font-medium"
                    title={row.name}
                  >
                    {row.name}
                  </p>
                  <p
                    id={`request-${row.id}-meta`}
                    className="text-muted-foreground truncate text-sm"
                    title={row.email}
                  >
                    {t("signup.queue.meta", {
                      email: row.email,
                      date: formatDateTime(locale, row.verifiedAt!),
                    })}
                  </p>
                  {row.note ? <p className="line-clamp-2 text-sm break-words">{row.note}</p> : null}
                </div>
                <Form
                  method="post"
                  className="flex gap-2"
                  onSubmit={() => {
                    submitted.current = { index, page };
                    setSubmittedName(row.name);
                  }}
                >
                  <input type="hidden" name="intent" value="decide" />
                  <input type="hidden" name="id" value={row.id} />
                  <Button
                    type="submit"
                    name="decision"
                    value="approve"
                    disabled={busy}
                    className={buttonVariants({ size: "sm" })}
                    aria-label={t("signup.queue.approveLabel", { name: row.name })}
                  >
                    {t("signup.queue.approve")}
                  </Button>
                  <Button
                    type="submit"
                    name="decision"
                    value="decline"
                    disabled={busy}
                    className={buttonVariants({ size: "sm", variant: "secondary" })}
                    aria-label={t("signup.queue.declineLabel", { name: row.name })}
                  >
                    {t("signup.queue.decline")}
                  </Button>
                </Form>
              </li>
            ))}
          </ul>
        )}
        {total > PAGE_SIZE ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {pageButton(page - 1, t("signup.queue.previous"))}
            <p className="text-muted-foreground nums text-sm">
              {t("signup.queue.range", {
                from: (page - 1) * PAGE_SIZE + 1,
                to: Math.min(page * PAGE_SIZE, total),
                total,
              })}
            </p>
            {pageButton(page + 1, t("signup.queue.next"))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

export { RouteErrorBoundary as ErrorBoundary };
