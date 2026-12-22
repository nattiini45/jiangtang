import { data, Form, Link, useNavigation } from "react-router";
import { Button } from "@ui-sdk/react/button";
import type { Route } from "./+types/route";
import { buttonVariants } from "~/components/ui/button";
import { LanguageSwitcher } from "~/components/i18n/language-switcher";
import { RouteErrorBoundary } from "~/components/route-error-boundary";
import {
  isAccessRequestConfirmed,
  verifyAccessRequest,
} from "~/domains/auth/access-requests.server";
import { NotFoundError } from "~/lib/errors.server";
import { t } from "~/i18n";
import { metaLocale } from "~/i18n/meta";
import { useT } from "~/i18n/use-t";

// Not "no-referrer": that sends "Origin: null" with a plain form post, which the action refuses.
const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "strict-origin" };
export const headers = () => noStore;

export async function loader({ params }: Route.LoaderArgs) {
  return data({ used: await isAccessRequestConfirmed(params.token) }, { headers: noStore });
}

// Confirming takes a button press so that mail scanners following the link don't confirm it.
export async function action({ params, request }: Route.ActionArgs) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    throw new Response(null, { status: 403 });
  }
  try {
    await verifyAccessRequest(params.token);
    return data({ result: "done" as const }, { headers: noStore });
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    if (await isAccessRequestConfirmed(params.token)) {
      return data({ result: "used" as const }, { headers: noStore });
    }
    return data({ result: "invalid" as const }, { status: 404 });
  }
}

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: t(metaLocale(matches), "signup.verify.meta") }];
}

const messages = {
  done: "signup.verify.done",
  used: "signup.verify.used",
  invalid: "signup.err.linkInvalid",
} as const;

export default function VerifyAccessRequest({ loaderData, actionData }: Route.ComponentProps) {
  const t = useT();
  const busy = useNavigation().state !== "idle";
  const result = actionData?.result ?? (loaderData.used ? "used" : null);
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <LanguageSwitcher className="absolute top-4 right-4" />
      <section className="bg-card text-card-foreground shadow-surface-3 w-full max-w-sm rounded-xl p-6">
        <h1 className="text-xl font-bold">{t("signup.verify.title")}</h1>
        {result ? (
          <p role="status" className="mt-3 text-sm">
            {t(messages[result])}
          </p>
        ) : (
          <Form method="post" className="mt-3 flex flex-col gap-4">
            <p className="text-sm">{t("signup.verify.intro")}</p>
            <Button type="submit" className={`${buttonVariants()} w-full`} disabled={busy}>
              {t("signup.verify.submit")}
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
