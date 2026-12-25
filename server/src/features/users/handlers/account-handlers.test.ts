/** Backend entry: the account functions, from sign-up to deletion. */
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";

/** The smallest PNG: one transparent pixel. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

it("serves the account functions from sign-up to deletion", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser({ initialize: false });
  const call = async (name: string, body: object = {}) => {
    const response = await backend.callFunction(name, { as: user, body });
    return { status: response.status, body: response.body };
  };

  expect(await call("initialize-user")).toEqual({
    status: 200,
    body: { ok: true },
  });
  const memexHandle = `reader-${user.id}`;
  expect(
    await call("update-user-profile", {
      displayName: " Reader ",
      bio: "Reads a lot",
      memexHandle,
    }),
  ).toMatchObject({
    status: 200,
    body: { profile: { name: "Reader", bio: "Reads a lot", memexHandle } },
  });
  for (const name of ["upload-user-avatar", "upload-user-banner"]) {
    expect(
      await call(name, { bytesBase64: PNG_BASE64, mimeType: "image/png" }),
    ).toMatchObject({ status: 200, body: { mimeType: "image/png" } });
  }
  expect(await call("complete-onboarding")).toMatchObject({
    status: 200,
    body: { alreadyGranted: false },
  });
  expect(await call("complete-onboarding")).toMatchObject({
    status: 200,
    body: { alreadyGranted: true },
  });
  expect(
    await call("get-user-profiles-by-ids", { userIds: [user.id] }),
  ).toMatchObject({
    status: 200,
    body: {
      profilesByUserId: { [user.id]: { userId: user.id, name: "Reader" } },
    },
  });
  // Clients open the X window for the code, and older ones for the text.
  expect(await call("sync-x-profile")).toEqual({
    status: 409,
    body: {
      error: "Missing linked X profile metadata",
      message: "Missing linked X profile metadata",
      errorCode: "X_PROFILE_NOT_LINKED",
    },
  });
  expect(await call("unlink-x-profile")).toEqual({
    status: 200,
    body: { unlinkedIdentityIds: [] },
  });
  expect(await call("delete-user-account")).toEqual({
    status: 200,
    body: { success: true },
  });
});
