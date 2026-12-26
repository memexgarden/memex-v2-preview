/**
 * A sign-up whose outside services fail or do not answer, on the isolated
 * backend. The image server, Memex Auth, Featurebase and Sentry are test
 * doubles. The image is a recorded TikTok avatar.
 */
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { createClient, type User } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SPECIAL_TAG_TYPES } from "@app/common/features/content-tags/types";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { BackendDatabaseClient } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { failRequests } from "../../core/tests/failing-request";
import {
  createTestBackendServices,
  TestFeaturebaseService,
} from "../../core/tests/test-services";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { AuthAdminService } from "../services/auth-admin-service";
import { AuthService } from "../services/auth-service";
import { initializeUserEffect } from "./create-new-user";
import { registerFeaturebaseContact } from "./signup-follow-up";

const AVATAR_URL = "https://images.example.com/ada";
const AVATAR = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(() => backend.close());

/** Memex Auth: the provider of the account gave it an avatar. */
class ProviderAuth extends AuthAdminService {
  constructor(private readonly account: TestUser) {
    super({});
  }

  async getUserById() {
    const { id, email } = this.account;
    const user: User = {
      id,
      email,
      aud: "authenticated",
      app_metadata: {},
      user_metadata: { avatar_url: AVATAR_URL },
      created_at: new Date().toISOString(),
    };
    return { user, error: null };
  }
}

/** Tells which requests to the database fail. */
type DatabaseFault = Parameters<typeof failRequests>[0];

function openStorage(fault?: DatabaseFault) {
  const { stack } = backend;
  const db: BackendDatabaseClient = fault
    ? createClient(stack.baseUrl, stack.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: withMemexApiRequests(failRequests(fault), [stack.baseUrl]),
        },
      })
    : backend.serviceClient;
  const files = openObjectStorage({
    publicOrigin: stack.baseUrl,
    serviceKey: stack.serviceRoleKey,
    fetch,
  });
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...files,
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
  });
  return { db, storage, files };
}

async function signUp(
  account: TestUser,
  imageServer: typeof fetch,
  fault?: DatabaseFault,
) {
  const { db, storage } = openStorage(fault);
  await Effect.runPromise(
    initializeUserEffect({
      storage,
      services: {
        ...createTestBackendServices({ db }),
        authAdmin: new ProviderAuth(account),
        auth: new AuthService({
          fetch: imageServer,
        }),
      },
      email: account.email,
      userId: account.id,
      now: Date.now(),
      grantV1Subscriber: async () => ({ status: "not_eligible" }),
    }),
  );
  const { rows } = await backend.db.query(
    `select
       (select picture from public.user_profiles where id = $1) as picture,
       (select count(*)::int from public.user_tags where user_id = $1) as tags,
       (select count(*)::int from public.user_folders where user_id = $1) as folders`,
    [account.id],
  );
  return rows[0];
}

/** A request that gets no answer. It ends only when its signal ends it. */
const noAnswer = (signal?: AbortSignal | null) =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason));
  });

describe("the avatar of a sign-up", () => {
  it("is stored with the account", async () => {
    const account = await backend.createUser({ initialize: false });

    const stored = await signUp(
      account,
      async () =>
        new Response(AVATAR, { headers: { "content-type": "image/jpeg" } }),
    );

    const path = `images/avatars/memex/${account.id}/avatar`;
    expect(stored).toEqual({
      picture: expect.stringMatching(new RegExp(`/${path}$`)),
      tags: SPECIAL_TAG_TYPES.length,
      folders: 1,
    });
    const { data } = await openStorage().files.objectStorage.download({
      bucket: "images",
      path,
    });
    expect(Buffer.from(await data!.arrayBuffer()).equals(AVATAR)).toBe(true);
  });

  it("does not hold an account when the image server stops", async () => {
    const silentServer: typeof fetch = (_input, init) => noAnswer(init?.signal);
    const serverThatStopsInTheImage: typeof fetch = async (_input, init) =>
      new Response(
        new ReadableStream({
          start: (controller) =>
            void noAnswer(init?.signal).catch((error) =>
              controller.error(error),
            ),
        }),
        { headers: { "content-type": "image/jpeg" } },
      );

    const accounts = await withExpectedConsoleCalls({
      expectations: [
        { method: "error", messageIncludes: "Failed to store signup avatar" },
      ],
      run: () =>
        Promise.all(
          [silentServer, serverThatStopsInTheImage].map(async (imageServer) =>
            signUp(
              await backend.createUser({ initialize: false }),
              imageServer,
            ),
          ),
        ),
    });

    const complete = {
      picture: AVATAR_URL,
      tags: SPECIAL_TAG_TYPES.length,
      folders: 1,
    };
    expect(accounts).toEqual([complete, complete]);
  }, 30_000);
});

describe("a sign-up that stops while it stores the account", () => {
  const isProfileRequest = (url: string) =>
    new URL(url).pathname.endsWith("/user_profiles");
  const readsProfileByEmail: DatabaseFault = ({ method, url }) =>
    method === "GET" && isProfileRequest(url) && url.includes("email=eq.");
  const storesProfile: DatabaseFault = ({ method, url }) =>
    method === "POST" && isProfileRequest(url);

  /** Another account keeps the email address of the new one in its profile. */
  async function createAccounts() {
    const account = await backend.createUser({ initialize: false });
    const other = await backend.createUser();
    await backend.db.query(
      "update public.user_profiles set email = $1 where id = $2",
      [account.email, other.id],
    );
    return account;
  }

  /** Another sign-up of the same account was faster, so its tags exist. */
  async function addTagsOfFasterSignUp({ id }: TestUser) {
    await backend.db.query(
      "insert into public.user_tags (user_id, name, special_type) select $1, type, type from unnest($2::text[]) as type",
      [id, SPECIAL_TAG_TYPES],
    );
  }

  const noAvatar = async () => new Response(null, { status: 404 });
  const signUpWithFault = (account: TestUser, fault: DatabaseFault) =>
    withExpectedConsoleCalls({
      expectations: [
        { method: "error", messageIncludes: "Failed", maxCalls: 2 },
      ],
      run: () => signUp(account, noAvatar, fault),
    });

  const FAILURE = "Memex could not set up the account. Try again.";

  it("fails when it cannot check who has the email address", async () => {
    const account = await createAccounts();
    await addTagsOfFasterSignUp(account);

    await expect(
      signUpWithFault(account, readsProfileByEmail),
    ).rejects.toMatchObject({ message: FAILURE });
  });

  it("does not answer with the text of the database", async () => {
    const account = await createAccounts();

    await expect(
      signUpWithFault(
        account,
        (request) => readsProfileByEmail(request) || storesProfile(request),
      ),
    ).rejects.toMatchObject({ message: FAILURE });
  });

  it("names the email address when another account has it", async () => {
    const account = await createAccounts();

    await expect(signUpWithFault(account, storesProfile)).rejects.toThrow(
      "This email address has already been registered.",
    );
  });
});

describe("the Featurebase contact of a new account", () => {
  async function register(upsertContact: () => Promise<void>) {
    const account = await backend.createUser();
    const { db, storage } = openStorage();
    const services = createTestBackendServices({ db });
    const reported: unknown[] = [];
    await Effect.runPromise(
      registerFeaturebaseContact({
        services: {
          ...services,
          featurebase: new TestFeaturebaseService({ upsertContact }),
          backendSentry: Object.assign(services.backendSentry, {
            captureException: (error: unknown) => void reported.push(error),
          }),
        },
        storage,
        userId: account.id,
        email: account.email,
        name: null,
        picture: null,
      }),
    );
    const { rows } = await backend.db.query(
      "select featurebase_signed_up from public.user_profiles where id = $1",
      [account.id],
    );
    return {
      isSignedUp: rows[0]!.featurebase_signed_up,
      reported,
    };
  }

  it("marks the account only after Featurebase has the contact", async () => {
    const refusal = new Error("Featurebase refused the contact");

    expect(await register(async () => undefined)).toEqual({
      isSignedUp: true,
      reported: [],
    });
    expect(await register(() => Promise.reject(refusal))).toEqual({
      isSignedUp: false,
      reported: [refusal],
    });
  });
});
