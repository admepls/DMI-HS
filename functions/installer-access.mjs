// Who may prepare firmware: the firmwareInstaller claim, a listed verified email, or,
// with open access on, any signed-in Google account whose email Google verified.
export function installerAccessAllowed(token, approvedEmails, openAccess) {
  if (token?.firmwareInstaller === true) return true;
  const email = typeof token?.email === "string" ? token.email.toLowerCase() : "";
  if (token?.email_verified !== true || email === "") return false;
  return openAccess === true || approvedEmails.has(email);
}
