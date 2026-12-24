import { inspect } from "node:util";
import { beforeAll, expect, it } from "vitest";
import { InstanceAuthError } from "../../auth/types";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  createSharedSearchScope,
  createSharedSearchScopeOptions,
} from "./create-shared-search-scope";
import { createSharingCaller } from "./test-sharing-caller";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

type Email = { email: string; emailRedirectTo: string };

/** Shares a search with three addresses. The second email fails. */
async function shareWithFailedEmail(fail: (email: Email) => Promise<never>) {
  const owner = await backend.createUser();
  const granteeEmails = [1, 2, 3].map(
    (number) => `${crypto.randomUUID()}-${number}@example.com`,
  );
  const sent: Email[] = [];
  const error: unknown = await createSharingCaller({
    backend,
    userId: owner.id,
    overrides: {
      sharingInvites: {
        sendInviteSignInOtp: async (email) => {
          sent.push(email);
          if (sent.length === 2) await fail(email);
        },
      },
    },
  })
    .call(
      createSharedSearchScope,
      { accessMode: "granted", granteeEmails, definition: { query: "" } },
      createSharedSearchScopeOptions,
    )
    .catch((reason: unknown) => reason);
  const { rows } = await backend.db.query(
    "select id from public.shared_resources where owner_user_id = $1",
    [owner.id],
  );
  // The functions runtime prints the error in this form.
  return { error, report: inspect(error), granteeEmails, sent, rows };
}

it("stops at the first failed email and keeps its reason in the report", async () => {
  // The answer of `POST /otp` of the Memex sign-in server.
  const refusal = {
    status: 422,
    code: "email_delivery_disabled",
    message: "Email sign-in links are unavailable on this instance.",
  };
  const { error, report, granteeEmails, sent, rows } =
    await shareWithFailedEmail(async () => {
      throw new InstanceAuthError(
        refusal.message,
        refusal.status,
        refusal.code,
      );
    });

  expect(error).toMatchObject({
    message: "Failed to send share invite",
    cause: refusal,
  });
  expect(report).toContain(refusal.message);
  expect(report).toContain(refusal.code);
  expect(sent.map(({ email }) => email)).toEqual(granteeEmails.slice(0, 2));
  expect(rows).toEqual([]);
});

it("reports a failed email without its address and its link", async () => {
  const { error, report, sent } = await shareWithFailedEmail(
    async ({ email, emailRedirectTo }) => {
      // Node puts the full address of a bad request in the error and its cause.
      const query = new URLSearchParams({ email, redirect: emailRedirectTo });
      await fetch(`/otp?${query}`);
      throw new Error("The request must fail");
    },
  );

  expect(error).toMatchObject({
    message: "Failed to send share invite",
    cause: { message: expect.stringContaining("Failed to parse URL") },
  });
  expect(report).toContain("ERR_INVALID_URL");
  const [address] = sent[1]!.email.split("@");
  const inviteId = new URL(sent[1]!.emailRedirectTo).searchParams.get("key");
  expect(report).not.toContain(address);
  expect(report).not.toContain(inviteId);
});
