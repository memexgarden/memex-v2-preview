import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import type { TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";

/**
 * A proxy to the real gateway and the real Qdrant. It never sends the answer to
 * the request that `holdRead` names, so only the caller can end that request.
 */
async function startGatedProxy(backend: TestBackend) {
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

/**
 * A user with saved items that name people. The first name is in every item,
 * and each later name is in one item less.
 */
export async function createNamedEntityLibrary(
  backend: TestBackend,
  names: string[],
) {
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
  const people = names.map((name) => ({ id: crypto.randomUUID(), name }));
  const ids = people.map(({ id }) => id);
  onTestFinished(async () => {
    await namedEntitiesQdrant.deleteByNamedEntityIds(ids);
    await backend.db.query(
      "delete from public.named_entities where id = any($1)",
      [ids],
    );
  });
  await backend.db.query(
    `insert into public.named_entities (id, canonical_name, kind)
     select id, name, 'person' from unnest($1::uuid[], $2::text[]) as t(id, name)`,
    [ids, names],
  );
  for (const index of people.keys()) {
    const contentEntityId = crypto.randomUUID();
    const namedEntityIds = ids.slice(0, index + 1);
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, external_id, metadata)
       values ($1, 'youtube', $2, $3, '{}')`,
      [contentEntityId, user.id, crypto.randomUUID()],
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
  await namedEntitiesQdrant.upsertAliases(
    people.map(({ id, name }) => ({
      id: crypto.randomUUID(),
      namedEntityId: id,
      alias: name,
      normalizedAlias: name.toLowerCase(),
      kind: "person",
      extractionCertainty: "likely",
      isPrimary: true,
    })),
  );
  proxy.requests.length = 0;

  return { ...proxy, depsOf, people, userId: user.id };
}
