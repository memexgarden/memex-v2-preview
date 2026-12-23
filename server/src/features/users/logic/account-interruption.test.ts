/**
 * Account changes that are interrupted at each of their requests, on the
 * isolated backend. Only Stripe and Memex Auth are test doubles.
 */
import { Effect } from "effect";
import { createClient, type User } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SPECIAL_TAG_TYPES } from "@app/common/features/content-tags/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { MEMEX_API_KEY_HEADER } from "@app/common/features/core/utils/public-endpoints";
import { NEW_USER_TRIAL_USAGE_BALANCE_MICROS } from "@app/common/features/usage-pricing/types";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import { AuthStorage } from "../../auth/storage/auth-storage";
import { initializeUserEffect } from "../../auth/utils/create-new-user";
import type { BackendDatabase } from "../../core/database/database";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { TestStripeService } from "../../entitlements/services/test-stripe-service";
import { UsersService } from "../services/users-service";
import { DeleteUserAccountLogic } from "./delete-user-account-logic";
import { UnlinkXProfileLogic } from "./unlink-x-profile-logic";

type Phase = "sent" | "answered";

let backend: TestBackend;
let onRequest: ((phase: Phase) => void) | null = null;

async function send<T>(request: () => Promise<T>): Promise<T> {
  onRequest?.("sent");
  const answer = await request();
  onRequest?.("answered");
  return answer;
}

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(() => backend.close());

beforeEach(() => {
  onRequest = null;
});

/** Memex Auth: it knows two linked X identities and deletes the real account. */
class AccountAuth extends AuthAdminService {
  constructor(private readonly account: TestUser) {
    super({});
  }

  getUserById() {
    const { id, email } = this.account;
    const user: User = {
      id,
      email,
      aud: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: new Date().toISOString(),
      identities: ["x-1", "x-2"].map((identityId) => ({
        id: identityId,
        identity_id: identityId,
        user_id: id,
        provider: "x",
      })),
    };
    return send(async () => ({ user, error: null }));
  }

  deleteUser(userId: string) {
    const { authApiUrl, serviceRoleKey } = backend.stack;
    return send(async () => {
      const response = await fetch(`${authApiUrl}/admin/users/${userId}`, {
        method: "DELETE",
        headers: {
          [MEMEX_API_KEY_HEADER]: serviceRoleKey,
          authorization: `Bearer ${serviceRoleKey}`,
        },
      });
      expect(response.status).toBe(200);
    });
  }
}

function createStorage() {
  const db = createClient<BackendDatabase>(
    backend.stack.baseUrl,
    backend.stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: withMemexApiRequests(
          (input, init) => send(() => fetch(input, init)),
          [backend.stack.baseUrl],
        ),
      },
    },
  );
  return {
    db,
    user: new UsersStorage({ storage: db }),
    auth: new AuthStorage({ db, uploadObject: async () => ({ error: null }) }),
  };
}

/** Runs the work for a new account until no request is left to interrupt. */
async function interruptEachRequest(
  runCase: (
    interrupt: (work: Effect.Effect<unknown, unknown>) => Promise<void>,
  ) => Promise<void>,
): Promise<number> {
  let interruptions = 0;
  for (let request = 1; ; request += 1) {
    for (const phase of ["sent", "answered"] as const) {
      const caller = new AbortController();
      await runCase(async (work) => {
        const seen = { sent: 0, answered: 0 };
        onRequest = (current) => {
          seen[current] += 1;
          if (current === phase && seen[current] === request) caller.abort();
        };
        await Effect.runPromiseExit(work, { signal: caller.signal });
        onRequest = null;
      });
      if (!caller.signal.aborted) return interruptions;
      interruptions += 1;
    }
  }
}

describe("account changes that are interrupted at each request", () => {
  it("makes one complete account from a sign-up", async () => {
    const interruptions = await interruptEachRequest(async (interrupt) => {
      const account = await backend.createUser({ initialize: false });
      const { db, ...storage } = createStorage();
      let grants = 0;
      const signUp = initializeUserEffect({
        storage,
        services: {
          ...createTestBackendServices({ db }),
          authAdmin: new AccountAuth(account),
        },
        email: account.email,
        userId: account.id,
        now: Date.now(),
        grantV1Subscriber: async () => {
          grants += 1;
          return { status: "not_eligible" };
        },
      });
      const readAccount = async () => {
        const { rows } = await backend.db.query(
          `select
             (select count(*)::int from public.user_profiles where id = $1) as profiles,
             (select (entitlements->>'usageBalancePaygMicros')::bigint::int
                from public.user_profiles where id = $1) as credits,
             (select count(*)::int from public.user_tags where user_id = $1) as tags,
             (select count(*)::int from public.user_folders where user_id = $1) as folders`,
          [account.id],
        );
        return rows[0];
      };
      const complete = {
        profiles: 1,
        credits: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
        tags: SPECIAL_TAG_TYPES.length,
        folders: 1,
      };

      await interrupt(signUp);
      expect(await readAccount()).toEqual(complete);
      expect(grants).toBe(1);

      await Effect.runPromise(signUp);
      expect(await readAccount()).toEqual(complete);
    });

    expect(interruptions).toBeGreaterThan(0);
  });

  it("deletes the whole account and cancels its subscription once", async () => {
    const interruptions = await interruptEachRequest(async (interrupt) => {
      const account = await backend.createUser();
      const cancelled: string[] = [];
      const logic = new DeleteUserAccountLogic({
        storage: createStorage(),
        services: {
          ...createTestBackendServices({ db: backend.serviceClient }),
          authAdmin: new AccountAuth(account),
          stripe: new TestStripeService({
            cancelUserSubscriptions: ({ userId }) =>
              send(async () => {
                cancelled.push(userId);
              }),
          }),
          logger: new MemoryLoggerService(),
        },
        searchIndex: {
          collectTargets: async () => ({
            ownedContentIds: [],
            libraryContentIds: [],
          }),
          syncAfterDeletion: async () => {},
        },
      });

      await interrupt(logic.execute(account.id));

      const { rows } = await backend.db.query(
        `select
           (select count(*)::int from memex_auth."user" where id = $1) as sign_ins,
           (select count(*)::int from public.user_profiles where id = $1) as profiles`,
        [account.id],
      );
      expect(rows[0]).toEqual({ sign_ins: 0, profiles: 0 });
      expect(cancelled).toEqual([account.id]);
    });

    expect(interruptions).toBeGreaterThan(0);
  });

  it("clears the X profile when it unlinks an identity", async () => {
    const interruptions = await interruptEachRequest(async (interrupt) => {
      const account = await backend.createUser();
      const { user } = createStorage();
      await user.updateUser(account.id, {
        twitterHandle: "reader",
        twitterProfile: {
          handle: "reader",
          displayName: null,
          userId: null,
          bio: null,
          profilePictureUrl: null,
        },
      });
      const unlinked: string[] = [];
      const logic = new UnlinkXProfileLogic({
        storage: { user },
        services: {
          authAdmin: new AccountAuth(account),
          users: new UsersService({
            fetch: (url) =>
              send(async () => {
                unlinked.push(String(url).split("/").at(-1)!);
                return new Response(null, { status: 204 });
              }),
          }),
        },
      });

      await interrupt(
        logic.execute({
          userId: account.id,
          request: new Request(backend.stack.baseUrl, {
            headers: { authorization: `Bearer ${account.accessToken}` },
          }),
          getApiUrl: () => backend.stack.baseUrl,
        }),
      );

      const stored = await createStorage().user.getUserWithPublicProfile(
        account.id,
      );
      if (unlinked.length === 0) {
        expect(stored?.twitterHandle).toBe("reader");
        return;
      }
      expect(unlinked).toEqual(["x-1", "x-2"]);
      expect(stored?.twitterHandle).toBeNull();
    });

    expect(interruptions).toBeGreaterThan(2);
  });
});
