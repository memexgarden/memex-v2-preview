// The posts and the subreddit are captured Reddit3 responses.
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  loadRedditFixture,
  loadRedditVideoFixture,
  loadSubredditFixture,
} from "../testing/fixtures";
import {
  mapReddit3PostToEntity,
  parseReddit3RateLimitInfo,
} from "../utils/reddit-post-mapping";
import { mapSubredditAboutToEntity } from "../utils/subreddit-mapping";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { RedditService } from "./reddit-service";

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "151.101.1.140", family: 4 }],
}));

const shareUrl = "https://www.reddit.com/r/videos/s/abc123";
const postUrl = "https://www.reddit.com/r/videos/comments/1r46b4r/title/";
const createService = () =>
  new RedditService({
    outbound: new SafeOutboundRequestService((input, init) =>
      fetch(input, init),
    ),
  });
let requests: Array<{ url: string; redirect?: string }>;
let responses: Record<string, () => Response>;

function redirected(url: string, status = 200) {
  const response = new Response("", { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

beforeEach(() => {
  requests = [];
  responses = {};
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, redirect: init?.redirect });
    const answer = responses[`${init?.redirect} ${url}`] ?? responses[url];
    if (!answer) {
      throw new Error(`refused ${url}`);
    }
    return answer();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("maps a captured image post with its comment tree", () => {
  const entity = mapReddit3PostToEntity(loadRedditFixture().rawBody);
  const { comments, text, ...rest } = entity as typeof entity & {
    comments?: Array<{ replies: unknown[]; text: string }>;
    text?: string;
  };

  expect(rest).toMatchInlineSnapshot(`
    {
      "author_handle": "u/Calm-Doctor2578",
      "author_name": "Calm-Doctor2578",
      "comment_count": 142,
      "external_id": "reddit:Supplements:1n7e3n9",
      "id": "reddit:Supplements:1n7e3n9",
      "media": [
        {
          "original_url": "https://i.redd.it/vtskcjbg6ymf1.jpeg",
          "type": "image",
        },
      ],
      "permalink": "/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/",
      "published_at": 1756904282000,
      "subreddit_id": "t5_2qhb8",
      "subreddit_name": "Supplements",
      "tag_ids": [],
      "title": "Largest summary of supplements for depression",
      "type": "reddit",
    }
  `);
  expect(text?.length).toMatchInlineSnapshot(`0`);
  expect([
    comments?.length,
    comments?.map((comment) => comment.replies?.length),
    comments?.[0]?.text,
  ]).toMatchInlineSnapshot(`
    [
      55,
      [
        0,
        3,
        3,
        4,
        2,
        1,
        1,
        2,
        1,
        0,
        3,
        1,
        1,
        0,
        2,
        2,
        2,
        1,
        1,
        0,
        1,
        1,
        0,
        0,
        0,
        0,
        0,
        1,
        1,
        1,
        0,
        3,
        1,
        1,
        1,
        1,
        0,
        0,
        0,
        1,
        1,
        0,
        0,
        0,
        2,
        0,
        0,
        0,
        0,
        0,
        0,
        1,
        0,
        1,
        1,
      ],
      "Rules of r/supplements 

    1.
    Do Not Suggest Prescription Drugs
    Posts &amp; Comments
    Reported as: Do Not Suggest Prescription Drugs
    Prescription drugs are not Supplements; do not recommend prescription medication. 
    Sensible/Suggest talking to DR. can be allowable etc
                      

    2.
    Dangerous Grey Area Substance
    Posts &amp; Comments
    Reported as: Dangerous Grey Area Substance
    Potentially dangerous grey area substances can not be recommended.


    3.
    Be Polite
    Posts &amp; Comments
    Reported as: Rude/Personal Attacks
    You shouldn't ever be personally attacking another user in this subreddit.


    4.
    No Advertisements
    Posts &amp; Comments
    Reported as: Advertisement. No selling / buying / trading posts
    No advertisements. No selling/trading posts between users.”


    *I am a bot, and this action was performed automatically. Please [contact the moderators of this subreddit](/message/compose/?to=/r/Supplements) if you have any questions or concerns.*",
    ]
  `);
});

it("maps a captured video post", () => {
  const { comments, ...rest } = mapReddit3PostToEntity(
    loadRedditVideoFixture().rawBody,
  ) as ReturnType<typeof mapReddit3PostToEntity> & { comments?: unknown[] };

  expect(comments?.length).toMatchInlineSnapshot(`0`);
  expect(rest).toMatchInlineSnapshot(`
    {
      "author_handle": "u/_the_horses_mouth",
      "author_name": "_the_horses_mouth",
      "comment_count": 0,
      "external_id": "reddit:HubermanSerious:1r46b4r",
      "id": "reddit:HubermanSerious:1r46b4r",
      "media": [
        {
          "audio_file": {
            "original_url": "https://v.redd.it/2kd88if3wcjg1/HLSPlaylist.m3u8?a=1777180153%2COWU2NTc1MTE3OTY3NTZlM2UwYTQxZGZmNDg5MjkzNzhhNDdjZGI1YTMyM2M3NjViYjJiMWNlNDY1MmE5NzAzNA%3D%3D&v=1&f=sd",
          },
          "audio_url": "https://v.redd.it/2kd88if3wcjg1/HLSPlaylist.m3u8?a=1777180153%2COWU2NTc1MTE3OTY3NTZlM2UwYTQxZGZmNDg5MjkzNzhhNDdjZGI1YTMyM2M3NjViYjJiMWNlNDY1MmE5NzAzNA%3D%3D&v=1&f=sd",
          "duration": 55,
          "original_url": "https://v.redd.it/2kd88if3wcjg1/CMAF_1080.mp4?source=fallback",
          "thumbnail": {
            "original_url": "https://external-preview.redd.it/cXlxb3d1ZjN3Y2pnMUpi3xfstwKJM_nS4fCtwu2hxn5bTo9G3Pl1WKHAoaXh.png?width=140&height=140&crop=1:1,smart&format=jpg&auto=webp&s=0707f18b819cc4739ffaf00a840819d8787249cb",
            "type": "image",
          },
          "type": "video",
        },
      ],
      "permalink": "/r/HubermanSerious/comments/1r46b4r/feeling_like_sht_try_the_huberman_inspired/",
      "published_at": 1771029669000,
      "subreddit_id": "t5_amjyb5",
      "subreddit_name": "HubermanSerious",
      "tag_ids": [],
      "text": "What do you think?  
    App Store  
    [https://apps.apple.com/kz/app/first-morning-routine/id6757344123](https://apps.apple.com/kz/app/first-morning-routine/id6757344123)  
      
    Google Play  
    [https://play.google.com/store/apps/details?id=com.trickybusinessllc.first](https://play.google.com/store/apps/details?id=com.trickybusinessllc.first)",
      "title": "Feeling like sh*t? Try the Huberman inspired morning Routine - framed as perfect 10 gymnastics routine | FIRST: Morning Routine",
      "type": "reddit",
    }
  `);
});

it("adds the gallery images of a post once", () => {
  const response = structuredClone(loadRedditFixture().rawBody);
  const post = response.body?.post;
  if (!post) {
    throw new Error("The captured response has no post");
  }
  const image = { s: { u: "https://preview.redd.it/two.png?a=1&amp;b=2" } };
  post.media_metadata = { one: image, two: image } as never;

  expect(
    mapReddit3PostToEntity(response).media?.map((entry) => entry.original_url),
  ).toMatchInlineSnapshot(`
    [
      "https://i.redd.it/vtskcjbg6ymf1.jpeg",
      "https://preview.redd.it/two.png?a=1&b=2",
    ]
  `);
});

it("maps a captured subreddit and refuses an answer without one", () => {
  expect(mapSubredditAboutToEntity(loadSubredditFixture().rawBody))
    .toMatchInlineSnapshot(`
    {
      "description": "Personal Knowledge Management (PKM) includes methods and tools used for individuals to classify, store, and organize the information they learn and experience in their daily lives. There are a few objectives to this, including improving memory/recollection and creativity/idea creation.

    Personal Knowledge Management Systems (PKMS) include methods like the Zettlekasten System and digital tools such as [[Logseq]]. Mind mapping could also be considered a method of PKM.",
      "external_id": "subreddit:pkms",
      "id": "subreddit:pkms",
      "media": [
        {
          "asset_id": "t5_4fvq0f",
          "original_url": "https://styles.redditmedia.com/t5_4fvq0f/styles/communityIcon_cv7krf28ewz61.png",
          "type": "avatar",
        },
        {
          "asset_id": "t5_4fvq0f",
          "original_url": "https://styles.redditmedia.com/t5_4fvq0f/styles/bannerBackgroundImage_mckd6rmgykca1.png",
          "type": "banner",
        },
      ],
      "subreddit_id": "t5_4fvq0f",
      "subreddit_name": "PKMS",
      "subscribers": 66583,
      "tag_ids": [],
      "title": "PKMS",
      "type": "subreddit",
      "url": "https://www.reddit.com/r/PKMS/",
    }
  `);
  expect(() => mapSubredditAboutToEntity({} as never)).toThrow(
    "did not include subreddit info payload",
  );
});

it("reads the rate limit headers", () => {
  expect(
    parseReddit3RateLimitInfo(
      new Headers({
        "x-ratelimit-requests-limit": "100",
        "x-ratelimit-requests-remaining": "none",
      }),
    ),
  ).toMatchInlineSnapshot(`
    {
      "requestsLimit": 100,
      "requestsRemaining": undefined,
      "requestsReset": undefined,
    }
  `);
});

it("follows a share link to its post", async () => {
  responses[shareUrl] = () => redirected(postUrl);

  expect(await createService().resolveShareUrl(shareUrl)).toBe(postUrl);
  expect(await createService().resolveShareUrl(postUrl)).toBe(postUrl);
  expect(requests).toEqual([{ url: shareUrl, redirect: "follow" }]);
});

it("reads the redirect header when the followed share link stays a share link", async () => {
  responses[`follow ${shareUrl}`] = () => redirected(shareUrl, 403);
  responses[`manual ${shareUrl}`] = () =>
    new Response(null, {
      status: 302,
      headers: { location: "/r/videos/comments/1r46b4r/title/" },
    });

  expect(await createService().resolveShareUrl(shareUrl)).toBe(postUrl);
});

it("closes the pages of a share link, also when a close hangs or fails", async () => {
  const closed: string[] = [];
  const closes: Record<string, () => Promise<void>> = {
    follow: () => new Promise(() => undefined),
    manual: () => Promise.reject(new Error("The connection was reset")),
  };
  const openPage = (name: string, url: string, headers?: HeadersInit) => {
    const response = new Response(
      new ReadableStream({
        cancel: () => {
          closed.push(name);
          return closes[name]();
        },
      }),
      { headers },
    );
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
  responses[`follow ${shareUrl}`] = () => openPage("follow", shareUrl);
  responses[`manual ${shareUrl}`] = () =>
    openPage("manual", shareUrl, { location: postUrl });

  expect(await createService().resolveShareUrl(shareUrl)).toBe(postUrl);
  expect(closed).toEqual(["follow", "manual"]);
});

it("reports a share link that does not lead to a post", async () => {
  responses[shareUrl] = () => redirected("https://www.reddit.com/login", 200);

  await expect(createService().resolveShareUrl(shareUrl)).rejects.toThrow(
    `Reddit share URL did not resolve to a post URL: ${shareUrl}`,
  );
  responses = {};
  await expect(createService().resolveShareUrl(shareUrl)).rejects.toThrow(
    `Failed to resolve Reddit share URL: refused ${shareUrl}`,
  );
});

it("stops a share link that does not answer", async () => {
  vi.useFakeTimers();
  try {
    let request: AbortSignal | null | undefined;
    vi.stubGlobal("fetch", (_url: string, { signal }: RequestInit) => {
      request = signal;
      return new Promise((_resolve, reject) =>
        signal?.addEventListener("abort", () =>
          reject(new Error("This operation was aborted")),
        ),
      );
    });
    const expected = expect(
      createService().resolveShareUrl(shareUrl),
    ).rejects.toThrow(
      "Failed to resolve Reddit share URL: This operation was aborted",
    );
    await vi.advanceTimersByTimeAsync(15_000);
    await expected;
    expect(request?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("takes the audio with the highest bitrate from the video manifests", async () => {
  const service = createService();
  responses["https://v.redd.it/one/DASHPlaylist.mpd"] = () =>
    new Response(
      "<BaseURL>CMAF_AUDIO_64.mp4</BaseURL><BaseURL>CMAF_AUDIO_128.mp4</BaseURL>",
    );
  responses["https://v.redd.it/two/DASHPlaylist.mpd"] = () =>
    new Response("", { status: 403 });
  responses["https://v.redd.it/two/HLSPlaylist.m3u8"] = () =>
    new Response(
      '#EXT-X-MEDIA:URI="HLS_AUDIO_64.m3u8",TYPE=AUDIO\n#EXT-X-MEDIA:URI="HLS_AUDIO_160.m3u8",TYPE=AUDIO',
    );

  expect(
    await Promise.all(
      [
        "https://v.redd.it/one/DASH_720.mp4",
        "https://v.redd.it/two/DASH_720.mp4",
        "https://v.redd.it/three/DASH_720.mp4",
        "https://example.com/one.mp4",
        undefined,
      ].map((url) =>
        Effect.runPromise(service.resolveVideoAudioFileUrlEffect(url)),
      ),
    ),
  ).toEqual([
    "https://v.redd.it/one/CMAF_AUDIO_128.mp4",
    "https://v.redd.it/two/HLS_AUDIO_160.m3u8",
    undefined,
    undefined,
    undefined,
  ]);
});

it("takes the type of a remote asset from its bytes", async () => {
  const service = createService();
  const fetchAsset = (sourceUrl: string) =>
    Effect.runPromise(service.fetchRemoteAssetEffect(sourceUrl));
  const url = "https://i.redd.it/file";
  const mp4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 1]);
  responses[url] = () => new Response(mp4);
  expect(await fetchAsset(url)).toEqual({
    bytes: mp4,
    contentType: "video/mp4",
  });
  responses[url] = () => new Response(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]));
  expect((await fetchAsset(url)).contentType).toBe("video/webm");
  responses[url] = () => new Response("text");
  await expect(fetchAsset(url)).rejects.toThrow("not a supported media type");
  responses[url] = () => new Response("", { status: 404 });
  await expect(fetchAsset(url)).rejects.toThrow("status 404");
});
