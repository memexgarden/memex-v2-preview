/**
 * Claims of an X bot account that stop at one of their writes or overlap, on
 * the isolated backend. Only the X identity of the sign-in is a test double.
 */
import { Effect } from "effect";
import { createClient } from "@supabase/supabase-js";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import type { BackendDatabase } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createTestBackendWorkflows } from "../../core/tests/test-workflows";
import { QdrantChunkIndexingLogicPlugin } from "../../search/logic/qdrant-chunk-indexing-logic-plugin";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";

type Phase = "sent" | "answered";
type Write = { method: string; path: string };
type OnWrite = (phase: Phase, write: Write) => Promise<void> | void;
type XAccount = { id: string; handle: string };

let backend: TestBackend;
const placeholderIds: string[] = [];

beforeAll(async () => {
  backend = await createTestBackend();
  vi.stubEnv("MEMEX_AUTH_KEY", backend.stack.serviceRoleKey);
  vi.stubEnv("MEMEX_ANON_KEY", backend.stack.publishableKey);
});

afterEach(async () => {
  await backend.db.query(
    `delete from memex_auth."user" where id = any($1::uuid[])`,
    [placeholderIds.splice(0)],
  );
});

afterAll(async () => {
  await backend.close();
  vi.unstubAllEnvs();
});

/** Memex Auth, for an account that signed in with X. */
class XSignInAuth extends AuthAdminService {
  constructor(
    private readonly xAccount: XAccount,
    fetchFromStack: typeof fetch,
  ) {
    super({ fetch: fetchFromStack });
  }

  override async getUserById(userId: string) {
    const result = await super.getUserById(userId);
    if (!result.user) return result;
    const { id, handle } = this.xAccount;
    return {
      user: {
        ...result.user,
        identities: [
          {
            id,
            identity_id: id,
            user_id: userId,
            provider: "x",
            identity_data: { username: handle },
          },
        ],
      },
      error: null,
    };
  }
}

function isWrite({ method, path }: Write): boolean {
  if (method === "GET" || method === "HEAD") return false;
  return !/\/rpc\/(find|get|list)_|\/points\/(scroll|query|search|count)/.test(
    path,
  );
}

function createWorkflow(
  xAccount: XAccount,
  options: { onWrite?: OnWrite; withoutSearch?: boolean } = {},
) {
  const { stack } = backend;
  const observedFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const write = {
      method: request.method,
      path: new URL(request.url).pathname,
    };
    const onWrite = isWrite(write) ? options.onWrite : undefined;
    await onWrite?.("sent", write);
    const response = await fetch(request);
    await onWrite?.("answered", write);
    return response;
  };
  const db = createClient<BackendDatabase>(
    stack.baseUrl,
    stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withMemexApiRequests(observedFetch, [stack.baseUrl]) },
    },
  );
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...openObjectStorage({
      publicOrigin: stack.baseUrl,
      serviceKey: stack.serviceRoleKey,
      fetch: observedFetch,
    }),
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
    searchQdrant: options.withoutSearch
      ? undefined
      : new QdrantSearchStorage({
          endpoint: stack.qdrantUrl,
          apiKey: stack.qdrantApiKey,
          collection: stack.qdrantCollection,
          fetch: observedFetch,
        }),
  });
  const authAdmin = new XSignInAuth(xAccount, (input, init) =>
    observedFetch(
      new URL(new URL(String(input)).pathname, stack.baseUrl),
      init,
    ),
  );
  const services = { ...createTestBackendServices({ db }), authAdmin };
  const { twitterBotWorkflow } = createTestBackendWorkflows({
    db,
    storage,
    services,
    getServerTimestamp: Date.now,
  });
  return {
    storage,
    backendSentry: services.backendSentry,
    getOrCreateUser: twitterBotWorkflow.getOrCreateUser,
    claim: (userId: string) =>
      Effect.runPromise(
        twitterBotWorkflow.claimAccount({ payload: {}, userId }),
      ),
  };
}

async function insertRow(query: string, values: unknown[]): Promise<string> {
  const { rows } = await backend.db.query<{ id: string }>(query, values);
  return rows[0]!.id;
}

/** A post in the library of the user. It is not in the search index. */
async function savePost(userId: string, text: string) {
  const contentId = await insertRow(
    `insert into public.content_entities (type, external_id, metadata)
     values ('twitter', $1, $2::jsonb) returning id`,
    [crypto.randomUUID(), JSON.stringify({ title: text })],
  );
  const libraryId = await insertRow(
    `insert into public.user_content_entities (user_id, content_id)
     values ($1, $2) returning id`,
    [userId, contentId],
  );
  return { contentId, libraryId };
}

function addTag(userId: string, name: string): Promise<string> {
  return insertRow(
    `insert into public.user_tags (user_id, name) values ($1, $2) returning id`,
    [userId, name],
  );
}

function linkTag(libraryId: string, tagId: string): Promise<string> {
  return insertRow(
    `insert into public.user_content_entity_tags (user_library_id, tag_id)
     values ($1, $2) returning id`,
    [libraryId, tagId],
  );
}

function addMention(
  userId: string,
  { target, reply }: { target: string; reply: string | null },
): Promise<string> {
  return insertRow(
    `insert into public.twitter_bot_mentions
       (tweet_id, mention_text, user_id, status,
        target_user_library_id, reply_user_library_id)
     values ($1, '@memexgarden save', $2, 'replied', $3, $4) returning id`,
    [crypto.randomUUID(), userId, target, reply],
  );
}

/**
 * An X user whom the bot knows and who now has an account. Both accounts have
 * a "papers" tag and the bookmark tag. Only the X bot account has "sourdough".
 */
async function createClaim() {
  const xAccount = {
    id: String(
      BigInt(`0x${crypto.randomUUID().slice(0, 13).replace("-", "")}`),
    ),
    handle: `x${crypto.randomUUID().slice(0, 8)}`,
  };
  const { getOrCreateUser, storage } = createWorkflow(xAccount);
  const user = await backend.createUser();
  const placeholder = await getOrCreateUser({
    twitterUserId: xAccount.id,
    twitterHandle: xAccount.handle,
  });
  placeholderIds.push(placeholder.id);

  const starter = await savePost(placeholder.id, "Feed the starter daily.");
  const paper = await savePost(placeholder.id, "Attention Is All You Need");
  const ownPaper = await savePost(user.id, "Deep Residual Learning");
  const indexing = new QdrantChunkIndexingLogicPlugin({
    storage,
    services: {},
  });
  await indexing.syncEntity({
    entityId: starter.contentId,
    chunks: [
      {
        id: crypto.randomUUID(),
        text: "Feed the starter daily.",
        chunk_type: "text",
      },
    ],
  });

  const sourdoughTagId = await addTag(placeholder.id, "sourdough");
  const papersTagId = await addTag(placeholder.id, "papers");
  const ownPapersTagId = await addTag(user.id, "papers");
  const readBookmarkTagId = (userId: string) =>
    insertRow(
      `select id from public.user_tags
        where user_id = $1 and special_type = 'bookmark'`,
      [userId],
    );
  const bookmarkTagId = await readBookmarkTagId(placeholder.id);
  const ownBookmarkTagId = await readBookmarkTagId(user.id);
  await linkTag(starter.libraryId, sourdoughTagId);
  await linkTag(starter.libraryId, bookmarkTagId);
  await linkTag(paper.libraryId, sourdoughTagId);
  await linkTag(paper.libraryId, papersTagId);
  await linkTag(ownPaper.libraryId, ownPapersTagId);
  const mentionId = await addMention(placeholder.id, {
    target: starter.libraryId,
    reply: paper.libraryId,
  });

  return {
    xAccount,
    user,
    placeholderId: placeholder.id,
    starterId: starter.contentId,
    complete: {
      library: [starter, paper, ownPaper].map((post) => post.contentId).sort(),
      tagLinks: [
        [starter.contentId, sourdoughTagId],
        [starter.contentId, ownBookmarkTagId],
        [paper.contentId, sourdoughTagId],
        [paper.contentId, ownPapersTagId],
        [ownPaper.contentId, ownPapersTagId],
      ]
        .map((link) => link.join(" "))
        .sort(),
      papersTags: 1,
      mentions: [
        { id: mentionId, target: starter.contentId, reply: paper.contentId },
      ],
      xUserId: xAccount.id,
      placeholderRows: 0,
    },
  };
}

/** What the claiming account has, and what is left of the X bot account. */
async function readAccount(user: TestUser, placeholderId: string) {
  const { rows } = await backend.db.query<{ state: Record<string, unknown> }>(
    `select jsonb_build_object(
       'library', (select coalesce(jsonb_agg(content_id::text), '[]')
          from public.user_content_entities where user_id = $1),
       'tagLinks', (select coalesce(jsonb_agg(
            link.content_entity_id || ' ' || link.tag_id), '[]')
          from public.user_content_entity_tags link
          join public.user_tags tag
            on tag.id = link.tag_id and tag.user_id = link.user_id
          where link.user_id = $1),
       'papersTags', (select count(*) from public.user_tags
          where user_id = $1 and name = 'papers'),
       'mentions', (select coalesce(jsonb_agg(jsonb_build_object(
            'id', mention.id, 'target', target.content_id,
            'reply', reply.content_id) order by mention.created_at), '[]')
          from public.twitter_bot_mentions mention
          left join public.user_content_entities target
            on target.id = mention.target_user_library_id
           and target.user_id = $1
          left join public.user_content_entities reply
            on reply.id = mention.reply_user_library_id and reply.user_id = $1
          where mention.user_id = $1),
       'xUserId', (select twitter_user_id
          from public.user_profiles where id = $1),
       'placeholderRows',
         (select count(*) from memex_auth."user" where id = $2)
         + (select count(*) from public.user_profiles where id = $2)
         + (select count(*) from public.user_content_entities
             where user_id = $2)
         + (select count(*) from public.user_tags where user_id = $2)
     ) as state`,
    [user.id, placeholderId],
  );
  const state = rows[0]!.state;
  return {
    ...state,
    library: (state.library as string[]).sort(),
    tagLinks: (state.tagLinks as string[]).sort(),
  };
}

async function readSearchUsers(contentId: string) {
  const points = await backend.qdrantPoints({
    must: [{ key: "content_id", match: { value: contentId } }],
  });
  return points.map(({ payload }) => payload.user_ids);
}

const CASES_AT_ONCE = 3;

/**
 * Calls `runCase` for each write of a claim, before and after it lands. Each
 * case has its own accounts, so a few run at the same time.
 */
async function atEachWrite(
  runCase: (params: {
    /** Calls `act` at this write. Returns nothing for the other writes. */
    at: (act: (write: Write) => Promise<void> | void) => OnWrite;
    phase: Phase;
  }) => Promise<void>,
): Promise<number> {
  const runAt = async (position: number, phase: Phase): Promise<boolean> => {
    let seen = 0;
    await runCase({
      phase,
      at: (act) => async (current, write) => {
        if (current !== phase) return;
        seen += 1;
        if (seen === position) await act(write);
      },
    });
    return seen >= position;
  };
  let reached = 0;
  for (let first = 1; ; first += CASES_AT_ONCE) {
    const results = await Promise.all(
      Array.from(
        { length: CASES_AT_ONCE },
        (_, index) => first + index,
      ).flatMap((position) => [
        runAt(position, "sent"),
        runAt(position, "answered"),
      ]),
    );
    reached += results.filter(Boolean).length;
    if (results.includes(false)) return reached;
  }
}

describe("claim of an X bot account", () => {
  it("moves the library, tags and mentions", async () => {
    const claim = await createClaim();
    expect(await readSearchUsers(claim.starterId)).toEqual([
      [claim.placeholderId],
    ]);

    const result = await createWorkflow(claim.xAccount).claim(claim.user.id);

    expect(result).toEqual({
      claimed: true,
      twitterUserId: claim.xAccount.id,
      twitterHandle: claim.xAccount.handle,
      placeholderUserId: claim.placeholderId,
    });
    expect(await readAccount(claim.user, claim.placeholderId)).toEqual(
      claim.complete,
    );
    expect(await readSearchUsers(claim.starterId)).toEqual([[claim.user.id]]);
  });

  it("keeps the tags when the write of the tag links fails one time", async () => {
    const claim = await createClaim();
    let failed = false;
    const first = createWorkflow(claim.xAccount, {
      onWrite: (phase, { path }) => {
        if (failed || phase !== "sent") return;
        if (!path.endsWith("/user_content_entity_tags")) return;
        failed = true;
        throw new TypeError("fetch failed");
      },
    });
    await expect(first.claim(claim.user.id)).rejects.toThrow("fetch failed");

    await createWorkflow(claim.xAccount).claim(claim.user.id);

    expect(await readAccount(claim.user, claim.placeholderId)).toEqual(
      claim.complete,
    );
  });

  it("completes on a retry after a stop at each write", async () => {
    const stops = await atEachWrite(async ({ at, phase }) => {
      const claim = await createClaim();
      let stoppedAt = "no write";
      let stopped = false;
      const stopAtWrite = at(({ method, path }) => {
        stopped = true;
        stoppedAt = `${phase} ${method} ${path}`;
      });
      const first = createWorkflow(claim.xAccount, {
        // The process is gone after the stop, so no later write starts.
        onWrite: async (current, write) => {
          if (!stopped) await stopAtWrite(current, write);
          if (stopped) throw new TypeError("fetch failed");
        },
      });
      await first.claim(claim.user.id).catch(() => undefined);

      await createWorkflow(claim.xAccount).claim(claim.user.id);

      expect(
        await readAccount(claim.user, claim.placeholderId),
        `after a stop at: ${stoppedAt}`,
      ).toEqual(claim.complete);
      expect(
        (await readSearchUsers(claim.starterId)).flat(),
        `search after a stop at: ${stoppedAt}`,
      ).toContain(claim.user.id);
    });

    expect(stops).toBeGreaterThan(30);
  }, 300_000);

  it("completes when a second claim runs at each write of the first", async () => {
    const overlaps = await atEachWrite(async ({ at, phase }) => {
      const claim = await createClaim();
      let overlapAt = "no write";
      const first = createWorkflow(claim.xAccount, {
        onWrite: at(async ({ method, path }) => {
          overlapAt = `${phase} ${method} ${path}`;
          await createWorkflow(claim.xAccount).claim(claim.user.id);
        }),
      });

      const outcome = await first.claim(claim.user.id).then(
        () => "done",
        (error: unknown) => error,
      );

      expect(outcome, `overlap at: ${overlapAt}`).toBe("done");
      expect(
        await readAccount(claim.user, claim.placeholderId),
        `overlap at: ${overlapAt}`,
      ).toEqual(claim.complete);
      expect(
        await readSearchUsers(claim.starterId),
        `search after an overlap at: ${overlapAt}`,
      ).toEqual([[claim.user.id]]);
    });

    expect(overlaps).toBeGreaterThan(30);
  }, 300_000);

  it("reports a search index failure after the deletion and completes", async () => {
    const claim = await createClaim();
    let deleted = false;
    const workflow = createWorkflow(claim.xAccount, {
      onWrite: (phase, { method, path }) => {
        if (deleted && path.includes("/points/")) {
          throw new TypeError("search is down");
        }
        deleted ||=
          phase === "answered" &&
          method === "DELETE" &&
          path.endsWith(`/admin/users/${claim.placeholderId}`);
      },
    });
    const report = vi.spyOn(workflow.backendSentry, "captureException");

    const result = await workflow.claim(claim.user.id);

    expect(result.claimed).toBe(true);
    expect(report).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        context: "claim-twitter-bot-account:qdrant-sync",
      }),
    );
    expect(await readAccount(claim.user, claim.placeholderId)).toEqual(
      claim.complete,
    );
    expect((await readSearchUsers(claim.starterId)).flat()).toContain(
      claim.user.id,
    );
  });

  it("keeps a post that the bot saves during the claim", async () => {
    const claim = await createClaim();
    let late: { contentId: string; mentionId: string } | undefined;
    const first = createWorkflow(claim.xAccount, {
      onWrite: async (phase, { path }) => {
        if (late || phase !== "answered") return;
        if (!path.endsWith("/twitter_bot_mentions")) return;
        const { contentId, libraryId } = await savePost(
          claim.placeholderId,
          "Bake with steam.",
        );
        const mentionId = await addMention(claim.placeholderId, {
          target: libraryId,
          reply: null,
        });
        late = { contentId, mentionId };
      },
    });
    await first.claim(claim.user.id).catch(() => undefined);

    await createWorkflow(claim.xAccount).claim(claim.user.id);

    expect(await readAccount(claim.user, claim.placeholderId)).toEqual({
      ...claim.complete,
      library: [...claim.complete.library, late!.contentId].sort(),
      mentions: [
        ...claim.complete.mentions,
        { id: late!.mentionId, target: late!.contentId, reply: null },
      ],
    });
  });

  it("moves a library that is larger than one page of the database", async () => {
    const claim = await createClaim();
    await backend.db.query(
      `with posts as (
         insert into public.content_entities (type, external_id, metadata)
         select 'twitter', gen_random_uuid()::text, '{}'::jsonb
           from generate_series(1, 1000) returning id
       )
       insert into public.user_content_entities (user_id, content_id)
       select $1, id from posts`,
      [claim.placeholderId],
    );

    await createWorkflow(claim.xAccount, { withoutSearch: true }).claim(
      claim.user.id,
    );

    const account = await readAccount(claim.user, claim.placeholderId);
    expect(account.library).toHaveLength(claim.complete.library.length + 1000);
    expect({ ...account, library: claim.complete.library }).toEqual(
      claim.complete,
    );
  }, 120_000);
});
