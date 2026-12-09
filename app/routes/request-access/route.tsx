import { data, Form, Link, redirect, useNavigation } from "react-router";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import type { Route } from "./+types/route";
import { buttonVariants } from "~/components/ui/button";
import { fieldClassName } from "~/components/ui/input";
import { LanguageSwitcher } from "~/components/i18n/language-switcher";
import { RouteErrorBoundary } from "~/components/route-error-boundary";
import { requestAccess } from "~/domains/auth/access-requests.server";
import { accessRequestSchema } from "~/domains/auth/access-requests.schema";
import { effectiveSignupPolicy } from "~/domains/auth/signup-policy.server";
import { NotFoundError, ValidationError } from "~/lib/errors.server";
import { safeParseForm } from "~/lib/validation.server";
import { t } from "~/i18n";
import { metaLocale } from "~/i18n/meta";
import { useT } from "~/i18n/use-t";

const noStore = { headers: { "Cache-Control": "no-store" } };
export const headers = () => noStore.headers;

async function openDomains() {
  const policy = await effectiveSignupPolicy();
  return policy.mode === "request" ? policy.domains : null;
}

export async function loader() {
  const domains = await openDomains();
  if (!domains) throw redirect("/login");
  return data({ domains }, noStore);
}

export async function action({ request }: Route.ActionArgs) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    throw new Response(null, { status: 403 });
  }
  if (!(await openDomains())) return redirect("/login");
  const parsed = await safeParseForm(request, accessRequestSchema);
  if (!parsed.success) {
    return data({ fieldErrors: parsed.fieldErrors, formErrors: [] as string[] }, { status: 422 });
  }
  try {
    await requestAccess(parsed.data, request);
    return data({ sent: true }, noStore);
  } catch (error) {
    if (error instanceof NotFoundError) return redirect("/login");
    if (error instanceof ValidationError) {
      return data(
        { fieldErrors: error.fieldErrors, formErrors: error.formErrors },
        { status: 422 },
      );
    }
    throw error;
  }
}

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: t(metaLocale(matches), "signup.request.meta") }];
}

export default function RequestAccess({ loaderData, actionData }: Route.ComponentProps) {
  const t = useT();
  const busy = useNavigation().state !== "idle";
  const errors =
    actionData && "fieldErrors" in actionData
      ? (actionData.fieldErrors as Record<string, string[] | undefined>)
      : {};
  const formErrors = actionData && "formErrors" in actionData ? actionData.formErrors : [];
  const field = `${fieldClassName} h-control px-control`;
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <LanguageSwitcher className="absolute top-4 right-4" />
      <section className="bg-card text-card-foreground shadow-surface-3 w-full max-w-sm rounded-xl p-6">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="bg-foreground text-background flex size-8 items-center justify-center rounded-md text-base font-bold"
          >
            J
          </span>
          <h1 className="text-xl font-bold">Jiangtang</h1>
        </div>
        <h2 className="text-muted-foreground mt-1 text-sm font-normal">
          {t("signup.request.title")}
        </h2>
        {actionData && "sent" in actionData ? (
          <p role="status" className="bg-status-info/15 mt-4 rounded-md p-3 text-sm">
            {t("signup.request.sent")}
          </p>
        ) : (
          <Form method="post" className="mt-4 flex flex-col gap-4">
            <Field name="name" className="space-y-1">
              <FieldLabel className="text-sm">{t("signup.request.name")}</FieldLabel>
              <Input
                name="name"
                required
                maxLength={120}
                autoComplete="name"
                aria-invalid={errors.name?.[0] ? true : undefined}
                aria-describedby={errors.name?.[0] ? "request-name-error" : undefined}
                className={field}
              />
              {errors.name?.[0] ? (
                <p id="request-name-error" role="alert" className="text-destructive text-sm">
                  {errors.name[0]}
                </p>
              ) : null}
            </Field>
            <Field name="email" className="space-y-1">
              <FieldLabel className="text-sm">{t("signup.request.email")}</FieldLabel>
              <Input
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                spellCheck={false}
                aria-invalid={errors.email?.[0] ? true : undefined}
                aria-describedby={errors.email?.[0] ? "request-email-error" : undefined}
                className={field}
              />
              {errors.email?.[0] ? (
                <p id="request-email-error" role="alert" className="text-destructive text-sm">
                  {errors.email[0]}
                </p>
              ) : null}
            </Field>
            <Field name="note" className="space-y-1">
              <FieldLabel className="text-sm">{t("signup.request.note")}</FieldLabel>
              <Textarea name="note" rows={3} maxLength={1000} className={`${fieldClassName} p-2`} />
            </Field>
            <p className="text-muted-foreground text-xs">
              {t("signup.request.help", { domains: loaderData.domains.join(", ") })}
            </p>
            {formErrors.length ? (
              <p role="alert" className="text-destructive text-sm">
                {formErrors[0]}
              </p>
            ) : null}
            <Button type="submit" className={`${buttonVariants()} w-full`} disabled={busy}>
              {t("signup.request.submit")}
            </Button>
          </Form>
        )}
        <Link to="/login" className="mt-4 block text-center text-sm underline underline-offset-4">
          {t("signup.request.back")}
        </Link>
      </section>
    </main>
  );
}

export { RouteErrorBoundary as ErrorBoundary };
