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
    "“Request access” needs working email, because every address is confirmed first.",
  "signup.err.domainsRequired": "Add at least one allowed domain.",
  "signup.err.neverAdmin": "While new accounts are never admins, the default role is Member.",
  "signup.mail.verifySubject": "Confirm your access request",
  "signup.mail.verifyText":
    "Please confirm your address so your access request reaches an admin:\n{link}\n\nThe link is valid for 24 hours. If you didn't ask for access, ignore this email.",
  "signup.err.domainsInvalid":
    "At least one domain isn't valid. Enter domains like example.com, one per line.",
  "signup.admin.meta": "Sign-up and sign-in · Jiangtang",
  "signup.admin.title": "Sign-up and sign-in",
  "signup.admin.intro": "Decide who can get an account and what they start with.",
  "signup.admin.who": "Who can get an account",
  "signup.mode.invite": "Invite only",
  "signup.mode.invite.help": "Admins invite every new account.",
  "signup.mode.request": "Request access",
  "signup.mode.request.help":
    "People with an allowed address can ask for an account. An admin approves each request.",
  "signup.admin.noMail":
    "“Request access” needs working email, because every address is confirmed first. Set up email and send a test.",
  "signup.admin.noMailLink": "Go to email settings",
  "signup.admin.domains": "Allowed email domains",
  "signup.admin.domainsHelp": "One per line. Subdomains need their own line.",
  "signup.admin.defaultRole": "Default role for new accounts",
  "signup.admin.roleLocked": "Member, while new accounts are never admins.",
  "signup.admin.neverAdmin": "New accounts are never admins",
  "signup.admin.neverAdminHelp":
    "Invitations and approvals can't grant the admin role; promote people afterwards.",
  "signup.admin.save": "Save",
  "signup.admin.saved": "Saved.",
  "signup.queue.title": "Waiting for approval",
  "signup.queue.empty": "No open requests.",
  "signup.queue.meta": "{email} · confirmed {date}",
  "signup.queue.approve": "Approve",
  "signup.queue.decline": "Decline",
  "signup.queue.approveLabel": "Approve the request from {name}",
  "signup.queue.declineLabel": "Decline the request from {name}",
  "signup.queue.approved": "Approved. The person gets an invitation by email.",
  "signup.queue.approvedNoMail":
    "Approved, but the invitation couldn't be sent. Re-issue it under Invitations.",
  "signup.queue.declined": "Declined.",
  "signup.queue.resultFor": "Request from {name}:",
  "signup.queue.previous": "Previous requests",
  "signup.queue.next": "More requests",
  "signup.queue.range": "{from}–{to} of {total}",
  "signup.request.meta": "Request access · Jiangtang",
  "signup.request.title": "Request access",
  "signup.request.link": "No account yet? Request access",
  "signup.request.name": "Name",
  "signup.request.email": "Email address",
  "signup.request.note": "What you need access for (optional)",
  "signup.request.help":
    "Only addresses at {domains}. We'll email you a link to confirm; then an admin approves the request.",
  "signup.request.submit": "Send request",
  "signup.request.sent":
    "Thanks. If this address can request access, a confirmation link is on its way. It's valid for 24 hours.",
  "signup.request.back": "Back to sign-in",
  "signup.verify.meta": "Confirm your access request · Jiangtang",
  "signup.verify.title": "Confirm your access request",
  "signup.verify.intro": "Confirm your address so an admin can see your request.",
  "signup.verify.submit": "Confirm address",
  "signup.verify.done":
    "Confirmed. Once an admin approves the request, you'll get an invitation by email.",
  "signup.verify.used":
    "This address is already confirmed. There's nothing more to do here: an admin reviews your request, and if it's approved, you get an invitation by email.",
} satisfies Record<keyof typeof signupDe, string>;
