/**
 * Account changes that are interrupted at each of their requests, on the
 * isolated backend. Stripe, Memex Auth, X and the servers of the X images are
 * test doubles. X answers with a recorded profile, and each image is a small PNG.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { createClient, type User } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SPECIAL_TAG_TYPES } from "@app/common/features/content-tags/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { MEMEX_API_KEY_HEADER } from "@app/common/features/core/utils/public-endpoints";
import { NEW_USER_TRIAL_USAGE_BALANCE_MICROS } from "@app/common/features/usage-pricing/types";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import { initializeUserEffect } from "../../auth/utils/create-new-user";
import type { BackendDatabase } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { createV1SubscriberGrant } from "../../core/live/create-user-initialization-workflows";
import { openObjectStorage } from "../../core/live/object-storage";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createTestBackendWorkflows } from "../../core/tests/test-workflows";
import { TestStripeService } from "../../entitlements/services/test-stripe-service";
import { QdrantChunkIndexingLogicPlugin } from "../../search/logic/qdrant-chunk-indexing-logic-plugin";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { TestTwitterService } from "../../core/tests/test-twitter-services";
import { parseTwitterProfilePayload } from "../../twitter/utils/parse-twitter-profile-payload";
import {
  getMemexUserAvatarAssetPath,
  getMemexUserBannerAssetPath,
} from "../utils/user-avatar-url";
import { UsersService } from "../services/users-service";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

/** A recorded answer for a public X profile. */
const X_PROFILE = path.join(
  import.meta.dirname,
  "../../twitter/testing/profile-andrewyang.json",
);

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

/** Stripe: each email belongs to a Memex v1 customer. */
class V1CustomerStripe extends TestStripeService {
  hasCustomerWithEmail() {
    return Effect.promise(() => send(async () => true));
  }
}

function createStorage() {
  const { stack } = backend;
  const countedFetch: typeof fetch = (input, init) =>
    send(() => fetch(input, init));
  const db = createClient<BackendDatabase>(
    stack.baseUrl,
    stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withMemexApiRequests(countedFetch, [stack.baseUrl]) },
    },
  );
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...openObjectStorage({
      publicOrigin: stack.baseUrl,
      serviceKey: stack.serviceRoleKey,
      fetch: countedFetch,
    }),
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
    searchQdrant: new QdrantSearchStorage({
      endpoint: stack.qdrantUrl,
      apiKey: stack.qdrantApiKey,
      collection: stack.qdrantCollection,
      fetch: countedFetch,
    }),
  });
  return { db, storage };
}

function createUsersWorkflow(
  overrides: Partial<ReturnType<typeof createTestBackendServices>>,
) {
  const { db, storage } = createStorage();
  return createTestBackendWorkflows({
    db,
    storage,
    services: { ...createTestBackendServices({ db }), ...overrides },
    getServerTimestamp: Date.now,
  }).usersWorkflow;
}

/** The smallest PNG, with a name after its end that tells images apart. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const png = (name: string) => Buffer.concat([PNG, Buffer.from(name)]);

async function readImage(path: string): Promise<string | null> {
  const { objectStorage } = openObjectStorage({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch,
  });
  const { data } = await objectStorage.download({ bucket: "images", path });
  if (!data) return null;
  const bytes = Buffer.from(await data.arrayBuffer());
  return bytes.subarray(PNG.length).toString();
}

/** A page that two accounts saved, and a note of the first account. */
async function addSearchablePageAndNote(account: TestUser, other: TestUser) {
  const { storage } = createStorage();
  const indexing = new QdrantChunkIndexingLogicPlugin({
    storage,
    services: {},
  });
  const addContent = async ({
    type,
    userId,
    members,
    text,
  }: {
    type: "web" | "annotation";
    userId: string | null;
    members: TestUser[];
    text: string;
  }) => {
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_entities (type, user_id, metadata)
       values ($1, $2, $3::jsonb) returning id`,
      [type, userId, JSON.stringify({ title: text })],
    );
    const contentId = rows[0]!.id;
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id)
       select unnest($1::uuid[]), $2 on conflict do nothing`,
      [members.map(({ id }) => id), contentId],
    );
    await runBoundaryEffect(
      indexing.syncEntity({
        entityId: contentId,
        chunks: [{ id: crypto.randomUUID(), text, chunk_type: "text" }],
      }),
    );
    return contentId;
  };
  return {
    pageId: await addContent({
      type: "web",
      userId: null,
      members: [account, other],
      text: "Attention Is All You Need",
    }),
    noteId: await addContent({
      type: "annotation",
      userId: account.id,
      members: [account],
      text: "Compare this with recurrent models.",
    }),
  };
}

async function readSearchUsers(contentId: string) {
  const points = await backend.qdrantPoints({
    must: [{ key: "content_id", match: { value: contentId } }],
  });
  return points.map(({ payload }) => payload.user_ids);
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
      const { db, storage } = createStorage();
      const services = {
        ...createTestBackendServices({ db }),
        authAdmin: new AccountAuth(account),
        stripe: new V1CustomerStripe(),
      };
      const subscriberGrant = createV1SubscriberGrant({ storage, services });
      const now = Date.now();
      const signUp = initializeUserEffect({
        storage,
        services,
        email: account.email,
        userId: account.id,
        now,
        grantV1Subscriber: (params) =>
          Effect.runPromise(subscriberGrant.grantIfEligible(params)),
      });
      const readAccount = async () => {
        const { rows } = await backend.db.query(
          `select
             (select count(*)::int from public.user_profiles where id = $1) as profiles,
             (select (entitlements->>'usageBalancePaygMicros')::float8
                from public.user_profiles where id = $1) as credits,
             (select (entitlements->>'v1CustomerFreeYearGrantedAt')::float8
                from public.user_profiles where id = $1) as granted_at,
             (select count(*)::int from public.user_tags where user_id = $1) as tags,
             (select count(*)::int from public.user_folders where user_id = $1) as folders`,
          [account.id],
        );
        return rows[0];
      };
      const complete = {
        profiles: 1,
        credits: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
        granted_at: now,
        tags: SPECIAL_TAG_TYPES.length,
        folders: 1,
      };

      await interrupt(signUp);
      expect(await readAccount()).toEqual(complete);

      await Effect.runPromise(signUp);
      expect(await readAccount()).toEqual(complete);
    });

    expect(interruptions).toBeGreaterThan(0);
  });

  it("deletes the whole account and cancels its subscription once", async () => {
    const other = await backend.createUser();
    const interruptions = await interruptEachRequest(async (interrupt) => {
      const account = await backend.createUser();
      const { pageId, noteId } = await addSearchablePageAndNote(account, other);
      expect(await readSearchUsers(pageId)).toEqual([
        [account.id, other.id].sort(),
      ]);
      expect(await readSearchUsers(noteId)).toEqual([[account.id]]);
      const cancelled: string[] = [];
      const { deleteUserAccount } = createUsersWorkflow({
        authAdmin: new AccountAuth(account),
        stripe: new TestStripeService({
          cancelUserSubscriptions: ({ userId }) =>
            send(async () => {
              cancelled.push(userId);
            }),
        }),
        logger: new MemoryLoggerService(),
      });

      await interrupt(deleteUserAccount.execute(account.id));

      const { rows } = await backend.db.query(
        `select
           (select count(*)::int from memex_auth."user" where id = $1) as sign_ins,
           (select count(*)::int from public.user_profiles where id = $1) as profiles`,
        [account.id],
      );
      expect(rows[0]).toEqual({ sign_ins: 0, profiles: 0 });
      expect(cancelled).toEqual([account.id]);
      expect(await readSearchUsers(noteId)).toEqual([]);
      expect(await readSearchUsers(pageId)).toEqual([[other.id]]);
    });

    expect(interruptions).toBeGreaterThan(0);
  }, 180_000);

  it("clears the X profile when it unlinks an identity", async () => {
    const interruptions = await interruptEachRequest(async (interrupt) => {
      const account = await backend.createUser();
      await createStorage().storage.user.updateUser(account.id, {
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
      const { unlinkXProfile } = createUsersWorkflow({
        authAdmin: new AccountAuth(account),
        users: new UsersService({
          fetch: (url) =>
            send(async () => {
              unlinked.push(String(url).split("/").at(-1)!);
              return new Response(null, { status: 204 });
            }),
        }),
      });

      await interrupt(
        unlinkXProfile.execute({
          userId: account.id,
          request: new Request(backend.stack.baseUrl, {
            headers: { authorization: `Bearer ${account.accessToken}` },
          }),
          getApiUrl: () => backend.stack.baseUrl,
        }),
      );

      const { rows } = await backend.db.query(
        `select metadata->'x_com'->>'handle' as handle
           from public.user_public_profiles where user_id = $1`,
        [account.id],
      );
      if (unlinked.length === 0) {
        expect(rows).toEqual([{ handle: "reader" }]);
        return;
      }
      expect(unlinked).toEqual(["x-1", "x-2"]);
      expect(rows).toEqual([{ handle: null }]);
    });

    expect(interruptions).toBeGreaterThan(2);
  });

  it("replaces the avatar and the banner with the images of an X profile", async () => {
    const parsed = parseTwitterProfilePayload(
      JSON.parse(readFileSync(X_PROFILE, "utf8")),
    );
    const imageUrl = (type: string) =>
      parsed.media.find((entry) => entry.type === type)!.original_url!;
    const xProfile = {
      name: parsed.author_name,
      username: parsed.author_handle,
      description: parsed.description,
      profileImageUrl: imageUrl("avatar"),
      profileBannerUrl: imageUrl("banner"),
    };
    const interruptions = await interruptEachRequest(async (interrupt) => {
      const account = await backend.createUser();
      const downloads: string[] = [];
      const { uploadUserAvatar, xProfileSetup } = createUsersWorkflow({
        twitter: new TestTwitterService({
          // One X user belongs to one account.
          fetchPublicXUserProfileByUsername: () =>
            send(async () => ({ ...xProfile, id: account.id })),
          resolveTcoUrl: async (url) => url,
        }),
        users: new UsersService({
          fetch: (url) =>
            send(async () => {
              downloads.push(String(url));
              return new Response(png(`image ${downloads.length}`), {
                headers: { "content-type": "image/png" },
              });
            }),
        }),
      });
      await Effect.runPromise(
        uploadUserAvatar.execute({
          userId: account.id,
          input: {
            bytesBase64: png("own avatar").toString("base64"),
            mimeType: "image/png",
          },
        }),
      );

      await interrupt(
        xProfileSetup.apply({
          userId: account.id,
          twitterHandle: xProfile.username,
        }),
      );

      const avatar = getMemexUserAvatarAssetPath(account.id);
      const images = await Promise.all(
        [avatar, `${avatar}_1`, getMemexUserBannerAssetPath(account.id)].map(
          readImage,
        ),
      );
      if (downloads.length === 0) {
        expect(images).toEqual(["own avatar", null, null]);
        return;
      }
      expect(downloads).toHaveLength(2);
      expect(images).toEqual(["image 1", "own avatar", "image 2"]);
    });

    expect(interruptions).toBeGreaterThan(8);
  }, 60_000);
});
