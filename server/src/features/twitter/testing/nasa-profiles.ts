import { readFileSync } from "node:fs";
import path from "node:path";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { TestBackend, TestUser } from "../../core/tests/api";
import { getTwitterProfileAvatarAssetPath } from "../utils/image-assets";

const readRecording = (file: string) =>
  JSON.parse(readFileSync(path.resolve(__dirname, "../..", file), "utf8"));

const xUser = JSON.parse(
  readRecording("twitter/testing/captures/x-api-user-NASA.json").outcome.body,
).data;
const instagram = readRecording(
  "instagram/testing/instagram-profile-nasa.derived-fixture.json",
);

/** NASA has the same handle on X and on Instagram. */
const EXTERNAL_ID = "nasa";
const xProfileId = mapSharedContentIdDeterministicSync({
  type: "twitterProfile",
  externalId: EXTERNAL_ID,
});

export const nasaProfiles = {
  twitterProfile: {
    id: xProfileId,
    metadata: {
      url: "https://x.com/nasa",
      author_id: xUser.id,
      author_name: xUser.name,
      author_handle: xUser.username,
      description: xUser.description,
      // Without the address of the picture, which a save would download.
      media: [
        {
          type: "avatar",
          asset_id: getTwitterProfileAvatarAssetPath(xProfileId),
          description: `Profile picture of @${xUser.username}`,
        },
      ],
    },
  },
  instagramProfile: {
    id: mapSharedContentIdDeterministicSync({
      type: "instagramProfile",
      externalId: EXTERNAL_ID,
    }),
    metadata: {
      url: instagram.sourceUrl,
      author_name: instagram.owner.full_name,
      author_handle: instagram.owner.username,
      description: instagram.owner.biography,
    },
  },
};

/** All users share a profile, so its row stays for the other tests. */
export async function addNasaProfile({
  backend,
  user,
  type,
  savedAt,
}: {
  backend: TestBackend;
  user: TestUser;
  type: keyof typeof nasaProfiles;
  savedAt: string;
}): Promise<void> {
  const { id, metadata } = nasaProfiles[type];
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, metadata)
     values ($1, $2, $3, $4) on conflict do nothing`,
    [id, type, EXTERNAL_ID, metadata],
  );
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id, created_at)
     values ($1, $2, $3)`,
    [user.id, id, savedAt],
  );
}
