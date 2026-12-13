import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyTesterRequest, testerCsv, testerRequestEmail } from "../tester-requests.mjs";

test("only a Google-verified, spreadsheet-safe email is accepted", () => {
  assert.equal(testerRequestEmail({ email: " Ana@Gmail.com ", email_verified: true }), "ana@gmail.com");
  assert.equal(testerRequestEmail({ email: "ana@gmail.com", email_verified: false }), "");
  assert.equal(testerRequestEmail({ email: "=cmd@x.com", email_verified: true }), "");
  assert.equal(testerRequestEmail({ email: "a,b@x.com", email_verified: true }), "");
  assert.equal(testerRequestEmail({}), "");
});

test("a repeat request keeps the first one; a changed email replaces it", () => {
  assert.equal(applyTesterRequest({ email: "a@x.com", requestedAtMs: 1 }, "a@x.com", 9), undefined);
  assert.deepEqual(applyTesterRequest(null, "a@x.com", 9), { email: "a@x.com", requestedAtMs: 9 });
  assert.deepEqual(applyTesterRequest({ email: "old@x.com" }, "a@x.com", 9), { email: "a@x.com", requestedAtMs: 9 });
});

test("CSV export lists unique valid emails, oldest first, from a full export or the node", () => {
  const node = {
    k1: { email: "b@x.com", requestedAtMs: 2 },
    k2: { email: "a@x.com", requestedAtMs: 1 },
    k3: { email: "b@x.com", requestedAtMs: 3 },
    k4: { email: "=bad@x.com", requestedAtMs: 0 },
    k5: "junk"
  };
  assert.equal(testerCsv({ appTesterRequests: node, other: {} }), "a@x.com\nb@x.com\n");
  assert.equal(testerCsv(node), "a@x.com\nb@x.com\n");
  assert.equal(testerCsv(null), "");
});

test("tester callable sits behind the shared IP guard and stores only the verified email", () => {
  const backend = readFileSync(new URL("../index.mjs", import.meta.url), "utf8");
  const code = backend.slice(backend.indexOf("export const requestTesterAccess"));
  assert.ok(code.indexOf("withIpRequestLimit(enforceIpRequests") >= 0);
  assert.ok(code.indexOf("withIpRequestLimit(enforceIpRequests") < code.indexOf("testerRequestEmail(request.auth.token)"));
  assert.doesNotMatch(code, /request\.data/);
});
