import { generateKeyPairSync } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  MEMEX_V1_SOURCE_COLLECTIONS,
} from "./contracts";
import {
  createServiceAccountAccessToken,
  MemexV1FirestoreSource,
} from "./source";

afterEach(() => vi.restoreAllMocks());

it("ends a token request that takes too long", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const requestToken = () =>
    createServiceAccountAccessToken(
      {
        projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
        clientEmail: "reader@example.com",
        privateKey: privateKey
          .export({ format: "pem", type: "pkcs8" })
          .toString(),
      },
      async (_url, init) => {
        init?.signal?.throwIfAborted();
        return Response.json({ access_token: "token" });
      },
    );
  await expect(requestToken()).resolves.toBe("token");

  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => AbortSignal.abort(new Error("Too slow")));
  await expect(requestToken()).rejects.toThrow("Too slow");
  expect(limit).toHaveBeenCalledWith(30_000);
});

function createSource(fetchImpl: typeof fetch): MemexV1FirestoreSource {
  return new MemexV1FirestoreSource({
    projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
    getAccessToken: async () => "token",
    fetchImpl,
  });
}

it("refuses a page that arrives incomplete, instead of an import without it", async () => {
  const empty = createSource(async () => Response.json({}));
  const { readCounts } = await empty.readSnapshot("legacy");
  expect(new Set(Object.values(readCounts))).toEqual(new Set([0]));

  const cutOff = createSource(async () => new Response('{"documents":[{'));
  await expect(cutOff.readSnapshot("legacy")).rejects.toThrow(
    "the answer is not complete",
  );
});

it("keeps the documents of a page that follows an empty one", async () => {
  const source = createSource(async (url) => {
    const { pathname, searchParams } = new URL(String(url));
    return Response.json(
      searchParams.get("pageToken") === "next"
        ? { documents: [{ name: `${pathname}/last` }] }
        : { nextPageToken: "next" },
    );
  });
  const { documentsByCollection } = await source.readSnapshot("legacy");
  const ids = Object.values(documentsByCollection).map((documents) =>
    documents.map(({ id }) => id),
  );
  expect(ids).toEqual(MEMEX_V1_SOURCE_COLLECTIONS.map(() => ["last"]));
});

it("ends a page request that takes too long", async () => {
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
    AbortSignal.abort(new Error("Too slow")),
  );
  const source = createSource(async (_url, init) => {
    init?.signal?.throwIfAborted();
    return Response.json({});
  });
  await expect(source.readSnapshot("legacy")).rejects.toThrow("Too slow");
});
