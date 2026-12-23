/**
 * A sign-up that is interrupted at each of its database requests, on the
 * isolated backend.
 */
import { Effect } from "effect";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SPECIAL_TAG_TYPES } from "@app/common/features/content-tags/types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { NEW_USER_TRIAL_USAGE_BALANCE_MICROS } from "@app/common/features/usage-pricing/types";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import type { BackendDatabase } from "../../core/database/database";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { AuthAdminService } from "../services/auth-admin-service";
import type { AuthAdminUserResult } from "../services/types";
import { AuthStorage } from "../storage/auth-storage";
import { initializeUserEffect } from "./create-new-user";

type Phase = "sent" | "answered";

let backend: TestBackend;

class SignedInUser extends AuthAdminService {
  constructor(
    private readonly userId: string,
    private readonly email: string,
  ) {
    super({});
  }

  async getUserById(): Promise<AuthAdminUserResult> {
    return {
      user: {
        id: this.userId,
        email: this.email,
        aud: "authenticated",
        app_metadata: {},
        user_metadata: {},
        created_at: new Date().toISOString(),
      },
      error: null,
    };
  }
}

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(() => backend.close());

async function readAccount(userId: string) {
  const { rows } = await backend.db.query(
    `select
       (select count(*)::int from public.user_profiles where id = $1) as profiles,
       (select (entitlements->>'usageBalancePaygMicros')::bigint::int
          from public.user_profiles where id = $1) as credits,
       (select count(*)::int from public.user_tags where user_id = $1) as tags,
       (select count(*)::int from public.user_folders where user_id = $1) as folders`,
    [userId],
  );
  return rows[0];
}

/** Interrupts the sign-up of a new user at one phase of one request. */
async function signUpInterrupted(at: { request: number; phase: Phase }) {
  const { id: userId, email } = await backend.createUser({
    initialize: false,
  });
  const caller = new AbortController();
  const seen = { sent: 0, answered: 0 };
  const report = (phase: Phase) => {
    seen[phase] += 1;
    if (phase === at.phase && seen[phase] === at.request) caller.abort();
  };
  const db = createClient<BackendDatabase>(
    backend.stack.baseUrl,
    backend.stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: withMemexApiRequests(
          async (input, init) => {
            report("sent");
            const answer = await fetch(input, init);
            report("answered");
            return answer;
          },
          [backend.stack.baseUrl],
        ),
      },
    },
  );
  let grants = 0;
  const signUp = initializeUserEffect({
    storage: {
      user: new UsersStorage({ storage: db }),
      auth: new AuthStorage({
        db,
        uploadObject: async () => ({ error: null }),
      }),
    },
    services: {
      ...createTestBackendServices({ db }),
      authAdmin: new SignedInUser(userId, email),
    },
    email,
    userId,
    now: Date.now(),
    grantV1Subscriber: async () => {
      grants += 1;
      return { status: "not_eligible" };
    },
  });

  await Effect.runPromiseExit(signUp, { signal: caller.signal });
  return {
    userId,
    signUp,
    grants,
    reached: caller.signal.aborted,
  };
}

describe("a sign-up that is interrupted at each request", () => {
  it("makes one complete account", async () => {
    let interruptions = 0;
    for (let request = 1, reached = true; reached; request += 1) {
      for (const phase of ["sent", "answered"] as const) {
        const attempt = await signUpInterrupted({ request, phase });
        reached = attempt.reached;
        if (!reached) break;
        interruptions += 1;

        const account = {
          profiles: 1,
          credits: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
          tags: SPECIAL_TAG_TYPES.length,
          folders: 1,
        };
        expect(await readAccount(attempt.userId)).toEqual(account);
        expect(attempt.grants).toBe(1);

        await Effect.runPromise(attempt.signUp);
        expect(await readAccount(attempt.userId)).toEqual(account);
      }
    }

    expect(interruptions).toBeGreaterThan(0);
  });
});
