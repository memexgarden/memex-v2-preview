import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import { TestStripeService } from "../../entitlements/services/test-stripe-service";
import { UsersService } from "../services/users-service";
import { DeleteUserAccountLogic } from "./delete-user-account-logic";
import { UnlinkXProfileLogic } from "./unlink-x-profile-logic";

const USER_ID = "user-1";

/** Runs the work and interrupts it when the named step starts. */
async function runInterrupted(
  at: string,
  createWork: (
    step: (name: string) => Promise<void>,
  ) => Effect.Effect<unknown, unknown>,
) {
  const caller = new AbortController();
  const steps: string[] = [];
  const work = createWork(async (name) => {
    if (name === at) caller.abort();
    await Promise.resolve();
    steps.push(name);
  });
  await Effect.runPromiseExit(work, { signal: caller.signal });
  return steps;
}

describe("account changes whose caller leaves", () => {
  const deletion = [
    "read account",
    "cancel subscription",
    "delete data",
    "delete sign-in",
  ];

  it.each(deletion)("finishes a deletion that stops at: %s", async (at) => {
    const steps = await runInterrupted(at, (step) => {
      const stripe = new TestStripeService();
      vi.spyOn(stripe, "cancelUserSubscriptions").mockImplementation(() =>
        step("cancel subscription"),
      );
      const authAdmin = new AuthAdminService({});
      vi.spyOn(authAdmin, "deleteUser").mockImplementation(() =>
        step("delete sign-in"),
      );
      return new DeleteUserAccountLogic({
        services: {
          stripe,
          authAdmin,
          backendSentry: {
            captureException: vi.fn(),
            captureExceptionAndFlush: vi.fn(async () => true),
          },
          logger: new MemoryLoggerService(),
        },
        storage: {
          user: {
            getUserEffect: () =>
              Effect.promise(() => step("read account")).pipe(Effect.as(null)),
            deleteUserData: () => step("delete data"),
          },
        },
        searchIndex: {
          collectTargets: async () => ({
            ownedContentIds: [],
            libraryContentIds: [],
          }),
          syncAfterDeletion: async () => {},
        },
      }).execute(USER_ID);
    });

    expect(steps).toEqual(deletion);
  });

  const unlinking = ["unlink x-1", "unlink x-2", "clear profile"];

  it.each(unlinking)("finishes an X unlink that stops at: %s", async (at) => {
    const steps = await runInterrupted(at, (step) => {
      const authAdmin = new AuthAdminService({});
      vi.spyOn(authAdmin, "getUserById").mockResolvedValue({
        user: {
          id: USER_ID,
          app_metadata: {},
          user_metadata: {},
          aud: "authenticated",
          created_at: "2026-01-01T00:00:00.000Z",
          identities: ["x-1", "x-2"].map((id) => ({
            id,
            identity_id: id,
            user_id: USER_ID,
            provider: "x",
          })),
        },
        error: null,
      });
      const users = new UsersService({ fetch });
      vi.spyOn(users, "unlinkAuthIdentity").mockImplementation(
        ({ identityId }) => step(`unlink ${identityId}`),
      );
      return new UnlinkXProfileLogic({
        services: { authAdmin, users },
        storage: { user: { updateUser: () => step("clear profile") } },
      }).execute({
        userId: USER_ID,
        request: new Request("https://memex.test", {
          headers: { authorization: "Bearer token" },
        }),
        getApiUrl: () => "https://memex.test",
      });
    });

    expect(steps).toEqual(unlinking);
  });
});
