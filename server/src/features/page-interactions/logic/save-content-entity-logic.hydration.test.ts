import { describe, expect, test, vi } from "vitest";
import { saveContentEntity } from "./save-content-entity-logic";
import {
  createTestSaveContentBackend,
  TEST_STORED_CONTENT_ID,
  TEST_USER_ID,
} from "./test-save-content-backend";

const STORED = "storage.pageInteractions.getContentEntityByExternalId";
const SAVE = "storage.pageInteractions.saveContentEntity";
const UPDATE = "storage.pageInteractions.updateContentEntity";
const storedId = "5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b";
const avatar = [{ type: "avatar", original_url: "https://example.com/a.png" }];

type Case = {
  type: string;
  url: string;
  provider: string;
  answer?: (entity: object) => unknown;
};

const post = (entity: object) => ({ entity });

const providers: Case[] = [
  {
    type: "twitter",
    url: "https://x.com/jack/status/20",
    provider: "social.getTweetSaveData",
    answer: post,
  },
  {
    type: "twitterProfile",
    url: "https://x.com/jack",
    provider: "social.getTwitterProfileData",
  },
  {
    type: "linkedin",
    url: "https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000/",
    provider: "social.getLinkedInPostSaveData",
    answer: post,
  },
  {
    type: "linkedinCompany",
    url: "https://www.linkedin.com/company/anthropicresearch/",
    provider: "social.getLinkedInCompanySaveData",
  },
  {
    type: "linkedinProfile",
    url: "https://www.linkedin.com/in/williamhgates/",
    provider: "social.getLinkedInProfileSaveData",
  },
  {
    type: "instagram",
    url: "https://www.instagram.com/p/CuZsgfKLyiX/",
    provider: "social.getInstagramPostData",
  },
  {
    type: "instagramProfile",
    url: "https://www.instagram.com/zuck/",
    provider: "social.getInstagramProfileData",
  },
  {
    type: "tiktok",
    url: "https://www.tiktok.com/@scout2015/video/6718335390845095173",
    provider: "tiktok.getTiktokVideoCoreData",
  },
  {
    type: "rumble",
    url: "https://rumble.com/v1abcd-title.html",
    provider: "social.getRumbleVideoSaveData",
  },
  {
    type: "rumbleChannel",
    url: "https://rumble.com/c/memex",
    provider: "social.getRumbleChannelSaveData",
  },
  {
    type: "reddit",
    url: "https://www.reddit.com/r/programming/comments/1abcde/title/",
    provider: "services.reddit.fetchPostByUrl",
    answer: post,
  },
  {
    type: "subreddit",
    url: "https://www.reddit.com/r/programming/",
    provider: "services.reddit.fetchSubredditByName",
    answer: post,
  },
  {
    type: "youtubeChannel",
    url: "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
    provider: "youtube.getYoutubeChannelData",
  },
];

const payload = (type: string, url: string, rest: object = {}) =>
  ({ data: { type, url, ...rest } }) as never;

describe("the content that a save fetches", () => {
  test.each(providers)(
    "stores what the provider returns for a new $type",
    async ({ type, url, provider, answer = (entity) => entity }) => {
      const fetched = { type, external_id: "from-provider", title: "Fetched" };
      const backend = createTestSaveContentBackend({
        respond: { [provider]: async () => answer(fetched) },
      });

      const saved = await saveContentEntity(payload(type, url), backend.deps);

      expect(backend.inputsOf(provider)).toHaveLength(1);
      expect(backend.inputsOf(SAVE)).toEqual([
        {
          data: expect.objectContaining({ type, title: "Fetched" }),
          userId: TEST_USER_ID,
        },
      ]);
      expect(saved.entity).toMatchObject({
        type,
        title: "Fetched",
        contentEntityId: TEST_STORED_CONTENT_ID,
        isNew: true,
      });
    },
  );

  test("stores the Facebook post under the ID that the provider found", async () => {
    const existing = { id: storedId, type: "facebook", external_id: "found" };
    const backend = createTestSaveContentBackend({
      respond: {
        [STORED]: async (externalId) =>
          (externalId as unknown as string) === "found" ? existing : null,
        "social.resolveFacebookSourceUrl": () => "https://facebook.com/source",
        "social.getFacebookPostData": async () => ({
          type: "facebook",
          external_id: "found",
        }),
        "social.mergeFacebookEntityForSave": ({
          existingEntity,
          incomingEntity,
        }) => ({ ...existingEntity, ...incomingEntity, text: "merged" }),
      },
    });

    await saveContentEntity(
      payload(
        "facebook",
        "https://www.facebook.com/zuck/posts/10102577175875681",
      ),
      backend.deps,
    );

    expect(backend.inputsOf(SAVE)[0].data).toMatchObject({
      id: storedId,
      text: "merged",
    });
  });

  test.each([
    ["instagram", "https://www.instagram.com/p/CuZsgfKLyiX/"],
    ["tiktok", "https://www.tiktok.com/@scout2015/video/6718335390845095173"],
    ["rumble", "https://rumble.com/v1abcd-title.html"],
    ["rumbleChannel", "https://rumble.com/c/memex"],
  ])("saves a stored %s without a provider call", async (type, url) => {
    const backend = createTestSaveContentBackend({
      respond: {
        [STORED]: async () => ({ id: storedId, type, title: "Stored" }),
      },
    });

    const { entity } = await saveContentEntity(
      payload(type, url),
      backend.deps,
    );

    expect(entity).toMatchObject({
      contentEntityId: storedId,
      title: "Stored",
    });
  });

  test.each([
    {
      type: "twitterProfile",
      url: "https://x.com/jack",
      provider: "social.getTwitterProfileData",
    },
    {
      type: "instagramProfile",
      url: "https://www.instagram.com/zuck/",
      provider: "social.getInstagramProfileData",
    },
    {
      type: "linkedinProfile",
      url: "https://www.linkedin.com/in/williamhgates/",
      provider: "social.getLinkedInProfileSaveData",
    },
    {
      type: "youtubeChannel",
      url: "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
      provider: "youtube.getYoutubeChannelData",
    },
  ])(
    "refreshes the metadata of a stored $type that is not complete",
    async ({ type, url, provider }) => {
      const backend = createTestSaveContentBackend({
        respond: {
          [STORED]: async () => ({ id: storedId, type, external_id: "same" }),
          [provider]: async () => ({
            type,
            external_id: "same",
            description: "New",
          }),
        },
      });

      await saveContentEntity(payload(type, url), backend.deps);

      expect(backend.inputsOf(UPDATE)).toEqual([
        {
          userId: TEST_USER_ID,
          contentEntityId: storedId,
          data: expect.objectContaining({ description: "New" }),
        },
      ]);
    },
  );

  test("refreshes a stored X post without media and keeps the media of the page", async () => {
    const photo = { type: "image", original_url: "https://example.com/p.png" };
    const backend = createTestSaveContentBackend({
      respond: {
        [STORED]: async () => ({ id: storedId, type: "twitter", media: [] }),
        "social.getTweetSaveData": async () => ({
          entity: {
            type: "twitter",
            external_id: "20",
            text: "New text",
            media: [],
          },
        }),
      },
    });

    await saveContentEntity(
      payload("twitter", "https://x.com/jack/status/20", { media: [photo] }),
      backend.deps,
    );

    expect(backend.inputsOf(UPDATE).map(({ data }) => data)).toEqual([
      expect.objectContaining({ text: "New text" }),
      { media: [expect.objectContaining(photo)] },
    ]);
  });

  test("keeps a complete stored X profile as it is", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [STORED]: async () => ({
          id: storedId,
          type: "twitterProfile",
          author_name: "jack",
          author_handle: "jack",
          author_id: "12",
          description: "",
          url: "https://x.com/jack",
          media: avatar,
        }),
      },
    });

    await saveContentEntity(
      payload("twitterProfile", "https://x.com/jack"),
      backend.deps,
    );

    expect(backend.inputsOf(UPDATE)).toEqual([]);
  });

  test("uses the stored LinkedIn post when the provider returns its canonical ID", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        [STORED]: async (externalId) =>
          (externalId as unknown as string) === "linkedIn:canonical"
            ? { id: storedId, type: "linkedin", author_name: "Stored author" }
            : null,
        "social.getLinkedInPostSaveData": async () => ({
          entity: {
            type: "linkedin",
            external_id: "linkedIn:canonical",
            text: "Post",
          },
        }),
      },
    });

    await saveContentEntity(
      payload(
        "linkedin",
        "https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000/",
      ),
      backend.deps,
    );

    expect(backend.inputsOf(STORED).at(-1)).toEqual([
      "linkedIn:canonical",
      TEST_USER_ID,
    ]);
    expect(backend.inputsOf(SAVE)[0].data).toMatchObject({
      id: storedId,
      author_name: "Stored author",
      text: "Post",
    });
  });

  test("returns the quoted X post with the post that quotes it", async () => {
    const quoted = { id: storedId, type: "twitter", external_id: "19" };
    const backend = createTestSaveContentBackend({
      respond: {
        "social.getTweetSaveData": async () => ({
          entity: { type: "twitter", external_id: "20", text: "Post" },
          quotedTweetExternalId: "19",
        }),
        "workflow.saveQuotedTweetViaSaveFlow": () => ({
          contentEntityId: storedId,
          saved: Promise.resolve({ entity: quoted, entities: [] }),
        }),
      },
    });

    const saved = await saveContentEntity(
      payload("twitter", "https://x.com/jack/status/20"),
      backend.deps,
    );

    expect(backend.inputsOf(SAVE)[0].data).toMatchObject({
      quote_tweet: storedId,
    });
    expect(saved.entities).toEqual([saved.entity, quoted]);
  });

  test("fails the save when the quoted X post fails", async () => {
    const saved = Promise.reject(new Error("Quoted post failed"));
    saved.catch(() => undefined);
    const backend = createTestSaveContentBackend({
      respond: {
        "social.getTweetSaveData": async () => ({
          entity: { type: "twitter", external_id: "20" },
          quotedTweetExternalId: "19",
        }),
        "workflow.saveQuotedTweetViaSaveFlow": () => ({
          contentEntityId: storedId,
          saved,
        }),
      },
    });

    await expect(
      saveContentEntity(
        payload("twitter", "https://x.com/jack/status/20"),
        backend.deps,
      ),
    ).rejects.toThrow("Quoted post failed");
  });

  test("hides the provider details of a failed YouTube fetch from the user", async () => {
    const failure = new Error("Provider account key-1234 is blocked");
    const captured = vi.fn();
    const backend = createTestSaveContentBackend({
      respond: {
        "youtube.getYoutubeMetadataAndTranscriptForSave": async () => {
          throw failure;
        },
        "services.backendSentry.captureException": captured,
      },
    });

    await expect(
      saveContentEntity(
        payload("youtube", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        backend.deps,
      ),
    ).rejects.toThrow(
      "Couldn't save this video right now. Please try again later.",
    );
    expect(captured).toHaveBeenCalledExactlyOnceWith(
      failure,
      expect.objectContaining({
        extras: { externalId: "dQw4w9WgXcQ", userId: TEST_USER_ID },
      }),
    );
  });

  test("saves a subreddit from its URL when Reddit does not answer", async () => {
    const backend = createTestSaveContentBackend({
      respond: {
        "services.reddit.fetchSubredditByName": async () => {
          throw new Error("Reddit is down");
        },
      },
    });

    await saveContentEntity(
      payload("subreddit", "https://www.reddit.com/r/programming/"),
      backend.deps,
    );

    expect(
      backend.inputsOf("services.backendSentry.captureException"),
    ).toHaveLength(1);
    expect(backend.inputsOf(SAVE)[0].data).toMatchObject({ type: "subreddit" });
  });

  test("does not fetch when the caller skips the hydration", async () => {
    const backend = createTestSaveContentBackend();

    await saveContentEntity(
      {
        data: { type: "twitter", url: "https://x.com/jack/status/20" },
        skipFetchHydration: true,
      } as never,
      backend.deps,
    );

    expect(backend.namesOf(/^social\.get/)).toEqual([]);
    expect(backend.inputsOf(SAVE)).toHaveLength(1);
  });
});
