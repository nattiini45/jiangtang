import type { signupDe } from "../de/signup";

export const signupEn = {
  "signup.err.closed": "Access requests aren't open right now.",
  "signup.err.domain": "This address isn't on an allowed domain.",
  "signup.err.tooMany": "Too many requests. Please try again later.",
  "signup.err.linkInvalid": "This confirmation link is invalid or has expired.",
  "signup.err.notFound": "This access request no longer exists.",
  "signup.err.adminOnly": "Only active admins can decide on access requests.",
  "signup.err.decided": "This request has already been decided.",
  "signup.err.initials": "No free initials were found for this person. Please invite them by hand.",
  "signup.err.mailRequired":
    "Request access needs working e-mail, because every address is confirmed first.",
  "signup.err.domainsRequired": "Add at least one allowed domain.",
  "signup.err.neverAdmin": "While new accounts are never admins, the default role is Member.",
  "signup.mail.verifySubject": "Confirm your access request",
  "signup.mail.verifyText":
    "Please confirm your address so your access request reaches an admin:\n{link}\n\nThe link is valid for 24 hours. If you didn't ask for access, ignore this e-mail.",
} satisfies Record<keyof typeof signupDe, string>;
