import { createClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import type { CommonDatabase } from "../../core/database/database-client-types";
import { ProviderCredentialCryptoService } from "../services/provider-credential-crypto-service";
import { ProviderCredentialStorage } from "../storage/provider-credential-storage";
import { ProviderCredentialLogic } from "./provider-credential-logic";

test("cleanup finishes a submitted key save but stops reads from the old run", async () => {
  const userId = crypto.randomUUID();
  const credential = crypto.randomUUID();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let row: Record<string, unknown> | undefined;
  const db = createClient<CommonDatabase>(
    "http://localhost",
    crypto.randomUUID(),
    {
      auth: { persistSession: false },
      global: {
        fetch: async (input, init) => {
          if (init?.method === "POST") {
            row = JSON.parse(String(init.body));
            return new Response(null, { status: 201 });
          }
          started.resolve();
          await release.promise;
          const id = new URL(String(input)).searchParams.get("user_id");
          return Response.json(id === "eq." + row?.user_id ? [row] : []);
        },
      },
    },
  );
  const logic = new ProviderCredentialLogic({
    storage: new ProviderCredentialStorage({ db, provider: "openrouter" }),
    crypto: new ProviderCredentialCryptoService({
      encryptionKey: crypto.randomUUID(),
      encryptionKeyName: "ENCRYPTION_KEY",
    }),
    createKeyHint: (key) => key.slice(-4),
  });
  await logic.initialize();
  const saving = logic.saveValidCredential({ userId, credential });
  await logic.cleanup();
  const status = await saving;
  expect(row).toMatchObject({
    user_id: userId,
    key_hint: credential.slice(-4),
  });
  await logic.initialize();
  const dispatch = logic.getCredentialForDispatch(userId);
  const reading = logic.getCredentialStatus(userId);
  const results = Promise.allSettled([dispatch, reading]);
  await started.promise;
  await logic.cleanup();
  await logic.initialize();
  release.resolve();
  expect((await results).map((result) => result.status)).toEqual([
    "rejected",
    "rejected",
  ]);
  await expect(logic.getCredentialForDispatch(userId)).resolves.toMatchObject({
    credential,
    status,
  });
  await expect(
    logic.getCredentialForDispatch(crypto.randomUUID()),
  ).resolves.toMatchObject({ credential: null });
  await logic.cleanup();
});
