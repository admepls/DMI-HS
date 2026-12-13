// App tester registrations. Only the caller's Google-verified email is stored; nothing
// from the request body is trusted. Starting with a letter/digit also keeps the CSV
// export safe to open in a spreadsheet (no leading = + - @).
const EMAIL = /^[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export const TESTER_REQUESTS_PATH = "appTesterRequests";

export function testerRequestEmail(token) {
  const email = typeof token?.email === "string" ? token.email.trim().toLowerCase() : "";
  return token?.email_verified === true && email.length <= 254 && EMAIL.test(email) ? email : "";
}

// Transaction body: keep an existing request (and its first date) unchanged.
export function applyTesterRequest(current, email, nowMs) {
  return current?.email === email ? undefined : { email, requestedAtMs: nowMs };
}

// Play Console accepts a CSV of emails, one per line. Accepts a full Realtime
// Database export or just its appTesterRequests node; oldest request first.
export function testerCsv(exported) {
  const root = exported?.[TESTER_REQUESTS_PATH] ?? exported;
  const rows = Object.values(root && typeof root === "object" ? root : {})
    .filter((row) => typeof row?.email === "string" && EMAIL.test(row.email))
    .sort((a, b) => (Number(a.requestedAtMs) || 0) - (Number(b.requestedAtMs) || 0));
  const emails = [...new Set(rows.map((row) => row.email))];
  return emails.length ? emails.join("\n") + "\n" : "";
}
