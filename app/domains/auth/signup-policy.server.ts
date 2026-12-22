import { z } from "zod";
import { accountMailReady } from "~/domains/auth/account-mail.server";
import type { AuditActor } from "~/lib/audit.server";
import type { Tx } from "~/lib/db.server";
import { ValidationError } from "~/lib/errors.server";
import { getSetting, updateSettings } from "~/lib/settings.server";
import { tr } from "~/i18n/request-locale.server";

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

export const signupPolicySchema = z.object({
  mode: z.enum(["invite", "request"]),
  domains: z.array(domain).max(50),
  defaultRole: z.enum(["MEMBER", "ADMIN"]),
  neverAdmin: z.boolean(),
});
export type SignupPolicy = z.infer<typeof signupPolicySchema>;

export const signupPolicySetting = {
  key: "auth.signupPolicy",
  schema: signupPolicySchema,
  defaultValue: {
    mode: "invite",
    domains: [],
    defaultRole: "MEMBER",
    neverAdmin: false,
  } satisfies SignupPolicy as SignupPolicy,
};

export async function getSignupPolicy(client?: Pick<Tx, "setting">): Promise<SignupPolicy> {
  return getSetting(signupPolicySetting, client);
}

/** The policy as it applies now: request access falls back to invite only without working e-mail. */
export async function effectiveSignupPolicy() {
  const [policy, mailReady] = await Promise.all([getSignupPolicy(), accountMailReady()]);
  return { ...policy, mode: mailReady ? policy.mode : ("invite" as const), mailReady };
}

export function newAccountRole(policy: SignupPolicy) {
  return policy.neverAdmin ? ("MEMBER" as const) : policy.defaultRole;
}

export function emailDomainAllowed(policy: SignupPolicy, email: string) {
  const at = email.lastIndexOf("@");
  return at > 0 && policy.domains.includes(email.slice(at + 1).toLowerCase());
}

export async function saveSignupPolicy(actor: AuditActor, input: SignupPolicy) {
  const parsed = signupPolicySchema.safeParse({
    ...input,
    domains: [...new Set(input.domains.map((d) => d.trim().toLowerCase()))],
  });
  if (!parsed.success) {
    throw new ValidationError({ domains: [tr("signup.err.domainsInvalid")] });
  }
  const policy = parsed.data;
  const current = await getSignupPolicy();
  if (policy.mode === "request" && current.mode !== "request" && !(await accountMailReady())) {
    throw new ValidationError({ mode: [tr("signup.err.mailRequired")] });
  }
  if (policy.mode === "request" && policy.domains.length === 0) {
    throw new ValidationError({ domains: [tr("signup.err.domainsRequired")] });
  }
  if (policy.neverAdmin && policy.defaultRole === "ADMIN") {
    throw new ValidationError({ defaultRole: [tr("signup.err.neverAdmin")] });
  }
  await updateSettings(actor, (write) => write.set(signupPolicySetting, policy));
  return policy;
}
