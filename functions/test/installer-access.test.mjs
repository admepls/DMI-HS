import assert from "node:assert/strict";
import test from "node:test";
import { installerAccessAllowed } from "../installer-access.mjs";

const listed = new Set(["owner@example.com"]);
const google = (email, verified = true) => ({ email, email_verified: verified });

test("approved list only: listed verified email or installer claim", () => {
  assert.equal(installerAccessAllowed(google("Owner@Example.com"), listed, false), true);
  assert.equal(installerAccessAllowed(google("someone@gmail.com"), listed, false), false);
  assert.equal(installerAccessAllowed({ firmwareInstaller: true }, listed, false), true);
});

test("open access admits any verified Google email, never unverified or missing ones", () => {
  assert.equal(installerAccessAllowed(google("someone@gmail.com"), listed, true), true);
  assert.equal(installerAccessAllowed(google("someone@gmail.com", false), listed, true), false);
  assert.equal(installerAccessAllowed({ email_verified: true }, listed, true), false);
  assert.equal(installerAccessAllowed(undefined, listed, true), false);
});
