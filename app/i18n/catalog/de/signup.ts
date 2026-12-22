/** Sign-up policy, access requests and the approval queue. */
export const signupDe = {
  "signup.err.closed": "Zugangsanfragen sind gerade nicht möglich.",
  "signup.err.domain": "Diese Adresse gehört zu keiner erlaubten Domain.",
  "signup.err.tooMany": "Zu viele Anfragen. Bitte versuche es später noch einmal.",
  "signup.err.linkInvalid": "Dieser Bestätigungslink ist ungültig oder abgelaufen.",
  "signup.err.notFound": "Diese Zugangsanfrage gibt es nicht mehr.",
  "signup.err.adminOnly": "Nur aktive Admins können über Zugangsanfragen entscheiden.",
  "signup.err.decided": "Über diese Anfrage wurde schon entschieden.",
  "signup.err.initials":
    "Für diese Person waren keine freien Initialen zu finden. Lade sie bitte von Hand ein.",
  "signup.err.mailRequired":
    "„Zugang anfragen“ braucht einen funktionierenden E-Mail-Versand, weil jede Adresse zuerst bestätigt wird.",
  "signup.err.domainsRequired": "Trage mindestens eine erlaubte Domain ein.",
  "signup.err.neverAdmin": "Solange neue Konten nie Admins sind, ist die Standardrolle Mitglied.",
  "signup.mail.verifySubject": "Bestätige deine Zugangsanfrage",
  "signup.mail.verifyText":
    "Bitte bestätige deine Adresse, damit deine Zugangsanfrage einen Admin erreicht:\n{link}\n\nDer Link gilt 24 Stunden. Wenn du keinen Zugang angefragt hast, ignoriere diese E-Mail.",
  "signup.err.domainsInvalid":
    "Mindestens eine Domain ist ungültig. Trage Domains wie beispiel.de ein, eine pro Zeile.",
  "signup.admin.meta": "Registrierung und Anmeldung · Jiangtang",
  "signup.admin.title": "Registrierung und Anmeldung",
  "signup.admin.intro": "Lege fest, wer ein Konto bekommt und womit es startet.",
  "signup.admin.who": "Wer ein Konto bekommt",
  "signup.mode.invite": "Nur auf Einladung",
  "signup.mode.invite.help": "Admins laden jedes neue Konto ein.",
  "signup.mode.request": "Zugang anfragen",
  "signup.mode.request.help":
    "Personen mit erlaubter Adresse können ein Konto anfragen. Ein Admin gibt jede Anfrage frei.",
  "signup.admin.noMail":
    "„Zugang anfragen“ braucht einen funktionierenden E-Mail-Versand, weil jede Adresse zuerst bestätigt wird. Richte E-Mail ein und sende einen Test.",
  "signup.admin.noMailLink": "Zu den E-Mail-Einstellungen",
  "signup.admin.domains": "Erlaubte E-Mail-Domains",
  "signup.admin.domainsHelp": "Eine pro Zeile. Subdomains brauchen eine eigene Zeile.",
  "signup.admin.defaultRole": "Standardrolle für neue Konten",
  "signup.admin.roleLocked": "Mitglied, solange neue Konten nie Admins sind.",
  "signup.admin.neverAdmin": "Neue Konten sind nie Admins",
  "signup.admin.neverAdminHelp":
    "Einladungen und Freigaben vergeben keine Admin-Rolle; ernenne Personen erst danach zu Admins.",
  "signup.admin.save": "Speichern",
  "signup.admin.saved": "Gespeichert.",
  "signup.queue.title": "Wartet auf Freigabe",
  "signup.queue.empty": "Keine offenen Anfragen.",
  "signup.queue.meta": "{email} · bestätigt {date}",
  "signup.queue.approve": "Freigeben",
  "signup.queue.decline": "Ablehnen",
  "signup.queue.approveLabel": "Anfrage von {name} freigeben",
  "signup.queue.declineLabel": "Anfrage von {name} ablehnen",
  "signup.queue.approved": "Freigegeben. Die Person bekommt eine Einladung per E-Mail.",
  "signup.queue.approvedNoMail":
    "Freigegeben, aber die Einladung ließ sich nicht senden. Erneuere den Link unter Einladungen und gib ihn weiter.",
  "signup.queue.declined": "Abgelehnt.",
  "signup.queue.resultFor": "Anfrage von {name}:",
  "signup.queue.previous": "Vorherige Anfragen",
  "signup.queue.next": "Weitere Anfragen",
  "signup.queue.range": "{from}–{to} von {total}",
  "signup.request.meta": "Zugang anfragen · Jiangtang",
  "signup.request.title": "Zugang anfragen",
  "signup.request.link": "Noch kein Konto? Zugang anfragen",
  "signup.request.name": "Name",
  "signup.request.email": "E-Mail-Adresse",
  "signup.request.note": "Wofür du Zugang brauchst (optional)",
  "signup.request.help":
    "Nur Adressen bei {domains}. Wir senden dir einen Link zur Bestätigung; danach gibt ein Admin die Anfrage frei.",
  "signup.request.submit": "Anfrage senden",
  "signup.request.sent":
    "Danke. Wenn du mit dieser Adresse Zugang anfragen kannst, ist ein Bestätigungslink unterwegs. Er gilt 24 Stunden.",
  "signup.request.back": "Zurück zur Anmeldung",
  "signup.verify.meta": "Zugangsanfrage bestätigen · Jiangtang",
  "signup.verify.title": "Zugangsanfrage bestätigen",
  "signup.verify.intro": "Bestätige deine Adresse, damit ein Admin deine Anfrage sieht.",
  "signup.verify.submit": "Adresse bestätigen",
  "signup.verify.done":
    "Bestätigt. Sobald ein Admin die Anfrage freigibt, bekommst du eine Einladung per E-Mail.",
  "signup.verify.used":
    "Diese Adresse ist schon bestätigt. Du musst hier nichts mehr tun: Ein Admin prüft deine Anfrage; wird sie freigegeben, bekommst du eine Einladung per E-Mail.",
};
