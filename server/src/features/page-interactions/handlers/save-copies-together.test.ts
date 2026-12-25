/**
 * A client can send a save again while the server still works on the first one.
 * The hosted save handler runs here in this process on the real backend,
 * because the server of the test stack is self-hosted and charges nothing.
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { beforeAll, expect, it } from "vitest";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { USAGE_LIST_PRICE_MICROS } from "@app/common/features/usage-pricing/types";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  saveContentEntityFunction,
  saveContentEntityOptions,
} from "./save-content-entity";

const CREDITS = 10_000_000;
const TEXT = "Feed the starter twice a day. ".repeat(20);
const HTML = `<html><body><article><h1>Sourdough</h1><p>${TEXT}</p></article></body></html>`;

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  return () => backend.close();
});

/** Each server process has a database session of its own for its locks. */
function createServer(connectionString = backend.stack.databaseUrl) {
  return new PostgresWorkOwnershipService({
    createClient: async () => new Client({ connectionString }),
    onError: () => {},
    idleCloseMs: 0,
  });
}

async function createPayingUser() {
  const user = await backend.createUser();
  const granted = await backend.serviceClient.rpc(
    "memex_patch_user_entitlements",
    {
      p_user_id: user.id,
      p_set_usage_balance_payg_micros: CREDITS,
      p_set_usage_balance_subscription_micros: 0,
    },
  );
  expect(granted.error).toBeNull();
  return user;
}

type Copy = { user: TestUser; server: PostgresWorkOwnershipService };

/** Sends all copies at the same moment and waits for the work after them. */
function saveTogether(data: Record<string, unknown>, copies: Copy[]) {
  const tasks: Promise<unknown>[] = [];
  const answered = Promise.withResolvers<void>();
  const save = ({ user, server }: Copy) => {
    const context = setupDatabaseDeps({
      services: { ...createTestBackendServices(), workOwnership: server },
    });
    return runFunctionHandler({
      handler: saveContentEntityFunction as never,
      options: saveContentEntityOptions,
      input: { data },
      deps: {
        ...context,
        // The processing lasts longer than the saves, as with a real provider.
        invokeRegisteredFunction: async (name, ...rest) => {
          if (name === "enrich-content") await answered.promise;
          return context.invokeRegisteredFunction!(name, ...rest);
        },
        userId: user.id,
        backgroundTaskTracker: {
          track: ({ promise }) => void tasks.push(promise),
        },
        request: new Request("https://memex.test/function", { method: "POST" }),
      } as FunctionHandlerDeps,
    }) as Promise<{ isNew: boolean; entity: { id: string } }>;
  };
  return withExpectedConsoleCalls({
    // This test has no AI provider for the enrichment after the save.
    expectations: [
      {
        method: "warn",
        messageIncludes: "enrich-content invocation failed",
        minCalls: 0,
      },
      {
        method: "error",
        messageMatches:
          /Failed to (summarize text for indexing|generate default summary)/,
        minCalls: 0,
      },
    ],
    run: async () => {
      const replies = await Promise.all(copies.map(save)).finally(
        answered.resolve,
      );
      while (tasks.length) await Promise.allSettled(tasks.splice(0));
      return replies;
    },
  });
}

async function readAccount(user: TestUser) {
  const { rows } = await backend.db.query(
    `select
       (select count(*)::int from public.user_content_entities
         where user_id = $1) as entries,
       (select (entitlements->>'usageBalancePaygMicros')::float8
          from public.user_profiles where id = $1) as credits`,
    [user.id],
  );
  return rows[0];
}

/** A copy that finds the processing of the first one skips its own. */
async function readContent(replies: { entity: { id: string } }[]) {
  const ids = [...new Set(replies.map(({ entity }) => entity.id))];
  const { rows } = await backend.db.query(
    `select count(*)::int as count from public.content_processing_requests
      where content_entity_id = any($1::uuid[])
        and enrichment_status <> 'skipped'`,
    [ids],
  );
  return { items: ids.length, processed: rows[0].count };
}

const SAVED_ONE_TIME = {
  entries: 1,
  credits: CREDITS - USAGE_LIST_PRICE_MICROS.SAVED_PAGE,
};

function createChat(type: "chatgpt" | "claude") {
  const url =
    type === "chatgpt"
      ? `https://chatgpt.com/c/${randomUUID()}`
      : `https://claude.ai/chat/${randomUUID()}`;
  const external_id = getContentIdForUrl(url);
  return { type, url, external_id, title: "Sourdough", html: HTML };
}

function createRedditPost() {
  const id = randomUUID().slice(0, 8);
  return {
    type: "reddit",
    url: `https://www.reddit.com/r/Sourdough/comments/${id}/starter/`,
  };
}

const ITEMS = [
  ["ChatGPT chat", () => createChat("chatgpt")],
  ["Claude chat", () => createChat("claude")],
  ["Reddit post", createRedditPost],
] as const;

it.each(ITEMS)(
  "stores and charges a %s one time when copies reach two servers together",
  { timeout: 60_000 },
  async (_name, createItem) => {
    const user = await createPayingUser();
    const servers = [createServer(), createServer()];

    const replies = await saveTogether(
      createItem(),
      [0, 1, 0, 1, 0, 1].map((index) => ({ user, server: servers[index]! })),
    );

    expect({
      ...(await readContent(replies)),
      ...(await readAccount(user)),
      newEntries: replies.filter(({ isNew }) => isNew).length,
    }).toEqual({ ...SAVED_ONE_TIME, items: 1, processed: 1, newEntries: 1 });
  },
);

it(
  "stores a Reddit post one time when several users save it together",
  { timeout: 60_000 },
  async () => {
    const users = await Promise.all(
      [1, 2, 3, 4, 5, 6].map(() => createPayingUser()),
    );
    const server = createServer();

    const replies = await saveTogether(
      createRedditPost(),
      users.map((user) => ({ user, server })),
    );

    expect(await readContent(replies)).toEqual({ items: 1, processed: 1 });
    expect(replies.every(({ isNew }) => isNew)).toBe(true);
    for (const user of users) {
      expect(await readAccount(user)).toEqual(SAVED_ONE_TIME);
    }
  },
);

it(
  "refuses a save without its lock, and stores the repeated save one time",
  { timeout: 60_000 },
  async () => {
    const user = await createPayingUser();
    const chat = createChat("chatgpt");
    // Nothing listens on this port.
    const server = createServer("postgres://localhost:1/none");

    await expect(saveTogether(chat, [{ user, server }])).rejects.toMatchObject({
      httpStatus: 503,
    });

    expect(await readAccount(user)).toEqual({ entries: 0, credits: CREDITS });
    const stored = await backend.db.query(
      "select id from public.content_entities where external_id = $1",
      [chat.external_id],
    );
    expect(stored.rows).toEqual([]);

    await saveTogether(chat, [{ user, server: createServer() }]);
    expect(await readAccount(user)).toEqual(SAVED_ONE_TIME);
  },
);

/** Stores the chat two times, as an earlier error did. */
async function storeTwice(
  user: TestUser,
  chat: ReturnType<typeof createChat>,
  inLibrary: { older: boolean; newer: boolean },
) {
  const ids = { older: randomUUID(), newer: randomUUID() };
  for (const [name, created] of [
    ["newer", "2026-02-01"],
    ["older", "2026-01-01"],
  ] as const) {
    await backend.db.query(
      `insert into public.content_entities
         (id, type, external_id, user_id, metadata, created_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        ids[name],
        chat.type,
        chat.external_id,
        user.id,
        { url: chat.url, title: name },
        created,
      ],
    );
    if (!inLibrary[name]) continue;
    await backend.db.query(
      `insert into public.user_content_entities (id, user_id, content_id)
       values ($1, $2, $1)`,
      [ids[name], user.id],
    );
  }
  return ids;
}

const STORED_TWICE = [
  ["the oldest of two saved entries", true, true, "older"],
  ["the entry in the library", false, true, "newer"],
  ["the oldest entry when none is in the library", false, false, "older"],
] as const;

it.each(
  (["chatgpt", "claude"] as const).flatMap((type) =>
    STORED_TWICE.map((state) => [type, ...state] as const),
  ),
)(
  "saves and charges a %s chat that was stored twice, with %s",
  { timeout: 60_000 },
  async (type, _name, older, newer, expected) => {
    const user = await createPayingUser();
    const chat = createChat(type);
    const ids = await storeTwice(user, chat, { older, newer });
    const saved = Number(older) + Number(newer);

    const [reply] = await saveTogether(chat, [
      { user, server: createServer() },
    ]);

    expect(reply!.entity.id).toBe(ids[expected]);
    expect(await readAccount(user)).toEqual(
      saved ? { entries: saved, credits: CREDITS } : SAVED_ONE_TIME,
    );
    const { rows } = await backend.db.query(
      `select id, metadata->>'title' as title from public.content_entities
        where external_id = $1 and type = $2`,
      [chat.external_id, chat.type],
    );
    const other = expected === "older" ? "newer" : "older";
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({ id: ids[other], title: other });
  },
);

const NOTE_WITH_A_NEW_PAGE = {
  data: { type: "annotation", id: randomUUID(), text: "Feed it twice" },
  unsavedReferences: [
    {
      clientReferenceId: "page",
      data: { url: "https://example.com/sourdough" },
    },
  ],
};

it.each([
  ["page", { data: { url: `https://example.com/${randomUUID()}` } }],
  ["note with a new page", NOTE_WITH_A_NEW_PAGE],
])(
  "does not accept a %s while the lock is down",
  { timeout: 60_000 },
  async (_name, payload) => {
    const user = await createPayingUser();
    const receipt = runFunctionHandler({
      handler: saveContentEntityFunction as never,
      options: saveContentEntityOptions,
      input: { ...payload, responseMode: "receipt" },
      deps: {
        ...setupDatabaseDeps({
          services: {
            ...createTestBackendServices(),
            workOwnership: createServer("postgres://localhost:1/none"),
          },
        }),
        userId: user.id,
        request: new Request("https://memex.test/function", { method: "POST" }),
      } as FunctionHandlerDeps,
    });

    await expect(receipt).rejects.toMatchObject({ httpStatus: 503 });

    const { rows } = await backend.db.query(
      "select id from public.content_processing_requests where user_id = $1",
      [user.id],
    );
    expect(rows).toEqual([]);
  },
);
