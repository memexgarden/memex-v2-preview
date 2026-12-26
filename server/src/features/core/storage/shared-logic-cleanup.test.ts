import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { PageInteractionsLogic } from "@app/common/features/page-interactions/logic/page-interactions-logic";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { ProviderCredentialLogic } from "@app/common/features/provider-credentials/logic/provider-credential-logic";
import { ProviderCredentialCryptoService } from "@app/common/features/provider-credentials/services/provider-credential-crypto-service";
import { ProviderCredentialStorage } from "@app/common/features/provider-credentials/storage/provider-credential-storage";
import { createTestBackend } from "../tests/api";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const { baseUrl, serviceRoleKey } = backend.stack;
  const request = withMemexApiRequests(fetch, [baseUrl]);
  const pending: {
    method: "GET" | "POST";
    reached: PromiseWithResolvers<AbortSignal | null | undefined>;
    release: PromiseWithResolvers<void>;
  }[] = [];
  function hold(method: "GET" | "POST") {
    const reached = Promise.withResolvers<AbortSignal | null | undefined>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    const gate = { method, reached, release };
    pending.push(gate);
    return gate;
  }
  const db = createClient<CommonDatabase>(baseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const index = pending.findIndex((gate) => gate.method === init?.method);
        if (index < 0) return request(input, init);
        const [gate] = pending.splice(index, 1);
        if (!gate) throw new Error("Missing request gate");
        if (gate.method === "POST") {
          gate.reached.resolve(init?.signal);
          await gate.release.promise;
          return request(input, init);
        }
        // Keep a real database response pending even if the caller stops waiting.
        const response = await request(input, init);
        if (!response.ok)
          throw new Error(`Credential read failed with ${response.status}`);
        gate.reached.resolve(init?.signal);
        await gate.release.promise;
        return response;
      },
    },
  });
  return { backend, userId: user.id, db, hold };
}

test("cleanup keeps the encrypted key but cancels both credential reads", async () => {
  const { backend, userId, db, hold } = await setup();
  const other = await backend.createUser();
  const credential = randomUUID();
  const storage = new ProviderCredentialStorage({ db, provider: "elevenlabs" });
  const read = storage.getCredential(userId);
  await expect(Effect.runPromise(read)).resolves.toBeNull();
  const logic = new ProviderCredentialLogic({
    storage,
    crypto: new ProviderCredentialCryptoService({
      encryptionKey: randomUUID(),
      encryptionKeyName: "ENCRYPTION_KEY",
    }),
    createKeyHint: (key) => key.slice(-4),
  });
  await logic.initialize();
  const write = hold("POST");
  const saving = logic.saveValidCredential({ userId, credential });
  await write.reached.promise;
  await logic.cleanup();
  write.release.resolve();
  const status = await saving;
  const { rows } = await backend.db.query(
    "select user_id, key_hint, api_key_ciphertext, api_key_iv from public.model_provider_credentials where user_id in ($1,$2) and provider = 'elevenlabs'",
    [userId, other.id],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    user_id: userId,
    key_hint: credential.slice(-4),
  });
  expect(rows[0].api_key_ciphertext).not.toBe(credential);
  await logic.initialize();
  const dispatch = hold("GET");
  const reading = hold("GET");
  const results = Promise.allSettled([
    logic.getCredentialForDispatch(userId),
    logic.getCredentialStatus(userId),
  ]);
  const signals = await Promise.all([
    dispatch.reached.promise,
    reading.reached.promise,
  ]);
  expect(signals.map((signal) => signal?.aborted)).toEqual([false, false]);
  await logic.cleanup();
  expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
  expect((await results).map((result) => result.status)).toEqual([
    "rejected",
    "rejected",
  ]);
  dispatch.release.resolve();
  reading.release.resolve();
  await logic.initialize();
  const saved = await logic.getCredentialForDispatch(userId);
  expect(saved).toEqual({
    credential,
    status: { ...status, validatedAt: saved.status.validatedAt },
    credentialIv: rows[0].api_key_iv,
  });
  expect(Date.parse(saved.status.validatedAt!)).toBe(
    Date.parse(status.validatedAt!),
  );
  await expect(logic.getCredentialForDispatch(other.id)).resolves.toMatchObject(
    { credential: null },
  );
  await logic.cleanup();
  // Running the same Effect again must read the newly stored row.
  await expect(Effect.runPromise(read)).resolves.toMatchObject({
    status: saved.status,
  });
});

test("submitted page saves and metadata patches persist after cleanup", async () => {
  const { backend, userId, db, hold } = await setup();
  const logic = new PageInteractionsLogic({
    storage: new PageInteractionsStorage({ storage: db }),
  });
  const url = "https://en.wikipedia.org/wiki/Sourdough";
  const now = Date.now();
  await logic.initialize();
  const write = hold("POST");
  const saving = logic.saveContentEntity({
    userId,
    data: {
      id: randomUUID(),
      type: "web",
      external_id: url,
      url,
      normalized_url: url,
      public_web_scope: "user-scoped-web",
      title: "Sourdough",
      created_at: now,
      updated_at: now,
    },
  });
  await write.reached.promise;
  await logic.cleanup();
  write.release.resolve();
  const { contentEntityId } = await saving;
  const page = async () =>
    (
      await backend.db.query(
        "select user_id, external_id, metadata from public.content_entities where id=$1",
        [contentEntityId],
      )
    ).rows[0];
  const before = await page();
  expect(before).toMatchObject({
    user_id: userId,
    external_id: url,
    metadata: { url },
  });
  expect(before.metadata.canonical_url).toBeUndefined();
  await logic.initialize();
  const update = hold("POST");
  const patching = logic.patchContentEntityMetadata({
    contentEntityId,
    patch: { canonical_url: url },
  });
  await update.reached.promise;
  await logic.cleanup();
  update.release.resolve();
  await patching;
  expect(await page()).toEqual({
    ...before,
    metadata: { ...before.metadata, canonical_url: url },
  });
});

test("another account cannot change a private selector by row ID", async () => {
  const { backend, userId, db } = await setup();
  const other = await backend.createUser();
  const logic = new PageInteractionsLogic({
    storage: new PageInteractionsStorage({ storage: db }),
  });
  const now = Date.now();
  const data = {
    id: randomUUID(),
    type: "selector",
    selector_type: "image",
    color: 1,
    target_id: randomUUID(),
    external_id: randomUUID(),
    created_at: now,
    updated_at: now,
  } as const;
  await logic.initialize();
  await logic.saveContentEntity({ data, userId });
  const selector = async () =>
    (
      await backend.db.query(
        "select user_id,metadata from public.content_entities where id=$1",
        [data.id],
      )
    ).rows[0];
  const before = await selector();
  expect(before).toMatchObject({
    user_id: userId,
    metadata: { color: data.color },
  });
  const saving = logic.saveContentEntity({
    data: { ...data, color: 2 },
    userId: other.id,
  });
  await logic.cleanup();
  await expect(saving).rejects.toThrow(
    `Content entity ${data.id} cannot be saved`,
  );
  expect(await selector()).toEqual(before);
});
