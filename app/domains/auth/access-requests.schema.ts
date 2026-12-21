import { msgKey } from "~/i18n";
import { z } from "~/lib/validation.server";

export const accessRequestSchema = z.object({
  name: z.string().trim().min(1, msgKey("places.err.auth.nameRequired")).max(120),
  email: z
    .email(msgKey("places.err.auth.emailRequired"))
    .max(254)
    .transform((email) => email.toLowerCase()),
  note: z.string().trim().max(1000).optional(),
});
export type AccessRequestInput = z.input<typeof accessRequestSchema>;

export const accessDecisionSchema = z.object({
  id: z.string().min(1),
  decision: z.enum(["approve", "decline"]),
});
