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
    "Zugang anfragen braucht funktionierende E-Mail, weil jede Adresse zuerst bestätigt wird.",
  "signup.err.domainsRequired": "Trage mindestens eine erlaubte Domain ein.",
  "signup.err.neverAdmin": "Solange neue Konten nie Admins sind, ist die Standardrolle Mitglied.",
  "signup.mail.verifySubject": "Bestätige deine Zugangsanfrage",
  "signup.mail.verifyText":
    "Bitte bestätige deine Adresse, damit deine Zugangsanfrage ein Admin erreicht:\n{link}\n\nDer Link gilt 24 Stunden. Wenn du keinen Zugang angefragt hast, ignoriere diese E-Mail.",
};
