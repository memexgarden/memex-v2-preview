import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import {
  mapPublicWebContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

it("finds the user's own copy of a web page before a newer shared copy", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const [reader, stranger] = [
    await backend.createUser(),
    await backend.createUser(),
  ];
  const { storage } = setupDatabaseDeps({
    services: createTestBackendServices(),
  });
  // Only the IDs count here. A new address keeps the shared row out of other tests.
  const externalId = `example.com--${randomUUID()}`;
  const add = async (id: string, ownerId: string | null, savedAt: string) => {
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, user_id)
       values ($1, 'web', $2, $3)`,
      [id, externalId, ownerId],
    );
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.content_entities where id = $1",
        [id],
      );
    });
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id, created_at)
       values ($1, $2, $3)`,
      [reader.id, id, savedAt],
    );
    return id;
  };
  const find = () =>
    runBoundaryEffect(
      storage.search.findLibraryContentId({
        userId: reader.id,
        types: ["web", "substack"],
        externalId,
      }),
    );

  await add(randomUUID(), stranger.id, "2026-01-03");
  expect(await find()).toBeUndefined();

  const shared = await add(
    await mapPublicWebContentIdDeterministic({ externalId }),
    null,
    "2026-01-02",
  );
  expect(await find()).toBe(shared);

  const own = await add(
    await mapUserOwnedContentIdDeterministic({
      userId: reader.id,
      type: "web",
      externalId,
    }),
    reader.id,
    "2026-01-01",
  );
  expect(await find()).toBe(own);
}, 60_000);
