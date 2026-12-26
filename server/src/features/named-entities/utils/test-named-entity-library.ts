import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import type { TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { loadYoutubeTweetReferenceFixture } from "../../youtube/testing/fixtures";

const { videoInfo } = loadYoutubeTweetReferenceFixture();
const { text: postText } = loadFacebookTomBilyeuPostFixture().expected;
/**
 * A recorded video and a recorded post. Both name Claude. They are saved without
 * an external ID, because tests that run together cannot save the same ID.
 */
const recordedItems = [
  {
    type: "youtube",
    metadata: { title: videoInfo.title, description: videoInfo.description },
    text: videoInfo.description,
  },
  {
    type: "facebook",
    metadata: { text: postText },
    text: postText,
  },
];
const recordedNames = [
  { name: "Claude", kind: "product" },
  // Only the post names it.
  { name: "Quest Nutrition", kind: "organization" },
];

/**
 * A proxy to the real gateway and the real Qdrant. It never sends the answer to
 * the request that `holdRead` names, so only the caller can end that request.
 */
export async function startGatedProxy(backend: TestBackend) {
  const requests: string[] = [];
  let heldRead: string | undefined;
  const readHeld = Promise.withResolvers<void>();
  const readClosed = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { stack } = backend;
    const toQdrant = request.url!.startsWith("/collections/");
    const upstreamUrl = new URL(
      request.url!,
      toQdrant ? stack.qdrantUrl : stack.baseUrl,
    );
    const target = upstreamUrl.pathname.split("/").at(-1)!;
    requests.push(target);
    const headers = new Headers(request.headers as Record<string, string>);
    for (const name of ["host", "connection", "content-length"])
      headers.delete(name);
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const body = Buffer.from(await upstream.arrayBuffer());
    if (target === heldRead) {
      response.on("close", () => readClosed.resolve());
      readHeld.resolve();
      return;
    }
    const contentType = upstream.headers.get("content-type");
    response.writeHead(
      upstream.status,
      contentType ? { "content-type": contentType } : {},
    );
    response.end(body);
  }).listen(0, "127.0.0.1");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    holdRead: (target: string) => {
      heldRead = target;
    },
    readHeld: readHeld.promise,
    readClosed: readClosed.promise,
  };
}

export async function createNamedEntityLibrary(backend: TestBackend) {
  const user = await backend.createUser();
  const proxy = await startGatedProxy(backend);
  pointBackendCodeAtNamespace(backend);
  Object.assign(process.env, {
    MEMEX_API_URL: proxy.origin,
    MEMEX_PUBLIC_ORIGIN: proxy.origin,
    MEMEX_PUBLIC_API_URL: proxy.origin,
    QDRANT_URL: proxy.origin,
  });
  const depsOf = (signal?: AbortSignal): FunctionHandlerDeps => ({
    ...setupDatabaseDeps({ services: createTestBackendServices() }),
    userId: user.id,
    request: new Request(proxy.origin, { method: "POST", signal }),
    getApiUrl: () => proxy.origin,
  });

  const { namedEntities, namedEntitiesQdrant } = depsOf().storage;
  if (!namedEntitiesQdrant) throw new Error("Qdrant is not configured");
  const entities = recordedNames.map((entity) => ({
    ...entity,
    id: crypto.randomUUID(),
  }));
  const ids = entities.map(({ id }) => id);
  onTestFinished(async () => {
    await runBoundaryEffect(namedEntitiesQdrant.deleteByNamedEntityIds(ids));
    await backend.db.query(
      "delete from public.named_entities where id = any($1)",
      [ids],
    );
  });
  for (const { id, name, kind } of entities) {
    await backend.db.query(
      "insert into public.named_entities (id, canonical_name, kind) values ($1, $2, $3)",
      [id, name, kind],
    );
  }
  for (const { type, metadata, text } of recordedItems) {
    const contentEntityId = crypto.randomUUID();
    const namedEntityIds = entities
      .filter(({ name }) => text.includes(name))
      .map(({ id }) => id);
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, $2, $3, $4::jsonb)`,
      [contentEntityId, type, user.id, JSON.stringify(metadata)],
    );
    await backend.db.query(
      "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
      [user.id, contentEntityId],
    );
    await backend.db.query(
      `insert into public.content_entity_named_entities (content_entity_id, named_entity_id)
       select $1, unnest($2::uuid[])`,
      [contentEntityId, namedEntityIds],
    );
    await namedEntities.refreshUserRollupsForContent({
      contentEntityId,
      namedEntityIds,
    });
  }
  await runBoundaryEffect(
    namedEntitiesQdrant.upsertAliases(
      entities.map(({ id, name, kind }) => ({
        id: crypto.randomUUID(),
        namedEntityId: id,
        alias: name,
        normalizedAlias: name.toLowerCase(),
        kind,
        extractionCertainty: "likely",
        isPrimary: true,
      })),
    ),
  );
  proxy.requests.length = 0;

  return { ...proxy, depsOf, entities, userId: user.id };
}
