import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import { beforeAll, expect, it } from "vitest";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  getSharedResource,
  getSharedResourceOptions,
} from "./get-shared-resource";
import {
  getSharedSearchScope,
  getSharedSearchScopeOptions,
} from "./get-shared-search-scope";
import {
  createSharingCaller,
  meetAfter,
  statementTimeout,
  type QueryStep,
} from "./test-sharing-caller";

/** One finished turn from `testing/e2e/captures/agent-chat-completed-turn.json`. */
const chatTurn = {
  title: "Name one animal that can survive in outer space. One sentence.",
  question: "Name one animal that can survive in outer space. One sentence.",
  answer:
    "Tardigrades, or water bears, can survive the vacuum and radiation of outer space.",
};

const hashToken = (token: string) =>
  hashSecretToken(new CryptoService(globalThis.crypto), token);

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  return () => backend.close();
});

/** A search that its owner shares with a guest. */
async function createSharedSearch(accessMode: "public_link" | "granted") {
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  const sharedResourceId = crypto.randomUUID();
  const token = crypto.randomUUID();
  await backend.db.query(
    `insert into public.shared_resources
       (id, owner_user_id, resource_type, access_mode, public_token,
        public_token_hash, metadata)
     values ($1, $2, 'search_scope', $3, $4, $5, '{}')`,
    [sharedResourceId, owner.id, accessMode, token, await hashToken(token)],
  );
  const openAs = (userId: string, step?: QueryStep) =>
    createSharingCaller({ backend, userId, step });
  const readVisits = async () => {
    const { rows } = await backend.db.query(
      `select user_id, view_count from public.shared_resource_visits
        where shared_resource_id = $1`,
      [sharedResourceId],
    );
    return rows;
  };
  return { guest, sharedResourceId, token, openAs, readVisits };
}

const VISITS = "shared_resource_visits";

it("counts each of the parallel visits of one guest", async () => {
  const { guest, sharedResourceId, token, openAs, readVisits } =
    await createSharedSearch("public_link");
  const openThreeTimes = () => {
    const guestCaller = openAs(guest.id, meetAfter(`GET ${VISITS}`, 3));
    return Promise.all([
      guestCaller.call(getSharedResource, { token }, getSharedResourceOptions),
      guestCaller.call(getSharedResource, { token }, getSharedResourceOptions),
      guestCaller.call(
        getSharedSearchScope,
        { token },
        getSharedSearchScopeOptions,
      ),
    ]);
  };

  const opened = { resourceType: "search_scope", sharedResourceId };
  expect(await openThreeTimes()).toMatchObject([opened, opened, opened]);
  expect(await readVisits()).toEqual([{ user_id: guest.id, view_count: 3 }]);

  expect(await openThreeTimes()).toMatchObject([opened, opened, opened]);
  expect(await readVisits()).toEqual([{ user_id: guest.id, view_count: 6 }]);
});

it("records the visit of a guest who leaves while the search link opens", async () => {
  const { guest, token, openAs, readVisits } =
    await createSharedSearch("public_link");
  const caller = openAs(guest.id);
  const left = await caller.leaveDuringFirstAnswer(() =>
    caller.call(getSharedSearchScope, { token }, getSharedSearchScopeOptions),
  );
  left.release();
  expect(await left.outcome).toBe("answered");
  expect(await readVisits()).toEqual([{ user_id: guest.id, view_count: 1 }]);
});

it("does not open a search when the access cannot be read", async () => {
  const { guest, sharedResourceId, openAs, readVisits } =
    await createSharedSearch("granted");
  const open = (step?: QueryStep) =>
    openAs(guest.id, step).call(
      getSharedSearchScope,
      { sharedResourceId },
      getSharedSearchScopeOptions,
    );
  await expect(
    open(async (query, send) =>
      query === "GET shared_resource_grants" ? statementTimeout() : send(),
    ),
  ).rejects.toMatchObject({ code: "57014" });
  await expect(open()).rejects.toThrow("Shared search access not granted");
  expect(await readVisits()).toEqual([]);
});

it("shows a stored chat thread without its internal messages and metadata", async () => {
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  const threadId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  const token = crypto.randomUUID();
  const createdAt = "2026-12-08T10:18:15.812Z";
  const aiChat = new AIChatStorage({ storage: owner.client });
  await aiChat.persistThreadState({
    userId: owner.id,
    threadId,
    metadata: { title: chatTurn.title, agent_state: { revision: 0 } },
    expectedRevision: 0,
    createdAt,
    idempotencyKey: runId,
  });
  const message = (role: "user" | "assistant" | "signal", text: string) => ({
    id: `${runId}:${role}`,
    role,
    type: role === "signal" ? "signal" : "text",
    createdAt,
    content: {
      format: 2,
      parts: [{ type: "text", text }],
      metadata: {
        memex: {
          visibility: role === "signal" ? "internal" : "conversation",
          agent_run_id: runId,
          llm_message: { role, content: text },
          reference_content_entity_ids: [],
        },
      },
    },
  });
  await aiChat.persistThreadMessages({
    userId: owner.id,
    threadId,
    messages: [
      message("user", chatTurn.question),
      message("signal", ""),
      message("assistant", chatTurn.answer),
    ],
  });
  await backend.db.query(
    `insert into public.shared_resources
       (owner_user_id, resource_type, resource_id, access_mode, public_token,
        public_token_hash, metadata)
     values ($1, 'library_entry', $2, 'public_link', $3, $4, '{}')`,
    [owner.id, threadId, token, await hashToken(token)],
  );

  const shown = (text: string) => ({
    format: 2,
    parts: [{ type: "text", text }],
    metadata: {
      memex: { visibility: "conversation", reference_content_entity_ids: [] },
    },
  });
  for (const userId of [guest.id, null]) {
    const opened = await createSharingCaller({ backend, userId }).call(
      getSharedResource,
      { token },
      getSharedResourceOptions,
    );
    expect(opened).toMatchObject({
      contentType: "chatThread",
      entities: [{ id: threadId, title: chatTurn.title, tag_ids: [] }],
    });
    const [thread] = "entities" in opened ? opened.entities : [];
    expect(thread).toMatchObject({
      messages: [
        { role: "user", content: shown(chatTurn.question) },
        { role: "assistant", content: shown(chatTurn.answer) },
      ],
    });
    expect(JSON.stringify(opened)).not.toMatch(/llm_message|agent_run_id/);
  }
});
