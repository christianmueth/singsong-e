/** Premium given by the server's PREMIUM_EMAILS list. Run: npm test */
import { test } from "node:test";
import assert from "node:assert/strict";

const premium = await import("../lib/premium");

test("listed, verified emails get Premium; others and unverified ones don't", () => {
  const env = { PREMIUM_EMAILS: " Owner@Example.com, friend@example.org ;" };
  assert.deepEqual([...premium.premiumEmails(env)], ["owner@example.com", "friend@example.org"]);
  const verified = (emailAddress: string) => ({ emailAddress, verification: { status: "verified" } });
  assert.equal(premium.emailsGrantPremium([verified("owner@example.com")], env), true);
  assert.equal(premium.emailsGrantPremium([verified("OWNER@example.com")], env), true, "case doesn't matter");
  assert.equal(premium.emailsGrantPremium([{ emailAddress: "owner@example.com", verification: { status: "unverified" } }], env), false, "only verified addresses");
  assert.equal(premium.emailsGrantPremium([verified("someone@example.com")], env), false);
  assert.equal(premium.emailsGrantPremium([verified("owner@example.com")], {}), false, "no list, no Premium");
});
