/**
 * The background part of an enrichment when the record of its required part
 * fails. Logic, Storage, the database and the object storage are real. The
 * only double is the download from Facebook.
 */
import {
  loadFacebookAssetFixture,
  loadFacebookPostFixture,
} from "@app/common/features/testing/utils/facebook-fixtures";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { openObjectStorage } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getFacebookMediaAssetPath } from "../../facebook/utils/facebook-assets";
import { enrichContent } from "../handlers/enrich-content";

const post = loadFacebookPostFixture();
const imageUrl = post.expected.imageUrls[0]!;

test("the background part keeps an owner and its result", async () => {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  onTestFinished(() => backend.close());
  const user = await backend.createUser({ initialize: false });
  const assetId = crypto.randomUUID();
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('facebook', $1, $2::jsonb) returning id`,
    [
      user.id,
      JSON.stringify({
        text: post.expected.text,
        post_id: post.expected.postId,
        media: [
          {
            type: "image",
            asset_id: assetId,
            original_url: imageUrl,
            description: post.derived.imageDescriptionsByUrl[imageUrl],
          },
        ],
      }),
    ],
  );
  const contentId = rows[0]!.id;

  const download = Promise.withResolvers<{
    bytes: Uint8Array;
    contentType: string;
  }>();
  const tracked: { contextLabel: string; promise: Promise<unknown> }[] = [];
  const deps = {
    ...setupDatabaseDeps({
      services: createTestBackendServices({
        overrides: { facebook: { fetchRemoteAsset: () => download.promise } },
      }),
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const isStatusWrite =
          request.method === "PATCH" &&
          request.url.includes("/content_entities") &&
          (await request.clone().text()).includes("enrichment-done");
        return isStatusWrite
          ? Response.json({ message: "connection lost" }, { status: 500 })
          : fetch(request);
      },
    }),
    userId: user.id,
    isServiceRequest: true,
    backgroundTaskTracker: {
      track: (task: (typeof tracked)[number]) => tracked.push(task),
    },
  } as unknown as FunctionHandlerDeps;

  await expect(
    runBoundaryEffect(
      enrichContent(
        { entity_id: contentId, type: "facebook", skipBilling: true },
        deps,
      ),
    ),
  ).rejects.toMatchObject({ message: "connection lost" });

  expect(tracked.map(({ contextLabel }) => contextLabel)).toEqual([
    "enrich-content:facebook:background",
  ]);
  const image = loadFacebookAssetFixture(imageUrl);
  download.resolve({ bytes: image.bytes, contentType: image.mimeType });
  await tracked[0]!.promise;

  const { objectStorage } = openObjectStorage({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch,
  });
  const path = `images/${getFacebookMediaAssetPath(assetId)}`;
  const { data } = await objectStorage.download({ bucket: "images", path });
  expect(new Uint8Array(await data!.arrayBuffer())).toEqual(image.bytes);
  await objectStorage.remove({ bucket: "images", paths: [path] });
}, 60_000);
