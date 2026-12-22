import { describe, expect, test } from "vitest";
import {
  ASSET_ID,
  buildChunks,
  describeChunks,
  post,
  segment,
  videoMedia,
} from "./test-canonical-chunks";

describe("chunks of social posts", () => {
  test("a tweet has its text, its images, its video summary and one transcript run for each speaker", async () => {
    expect(await describeChunks("twitter", post)).toMatchInlineSnapshot(`
      [
        "chunk/text_chunk | textChunk | Author: Ada Baker (@adabakes)

      My first sourdough",
        "imageDescription/image_description | imageDescription@media-0 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      A loaf on a table | {"media_index":0,"image_description_source":"referenced_image_asset"}",
        "imageDescription/image_description | imageDescription@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      Hands in dough | {"media_index":1}",
        "videoSummary/summary | videoSummary@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      How to shape a loaf | {"media_index":1}",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:00-0:30

      Flour the bench. | {"media_index":0,"language":"en","speaker_id":0} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:30-1:30

      Now fold it. Then wait. | {"media_index":0,"language":"en","speaker_id":1} | 30s to 90s",
      ]
    `);
  });

  test("a LinkedIn post has no chunk for its video summary", async () => {
    expect(await describeChunks("linkedin", post)).toMatchInlineSnapshot(`
      [
        "main/text_chunk | main | Author: Ada Baker (@adabakes)

      My first sourdough",
        "imageDescription/image_description | imageDescription@media-0 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      A loaf on a table | {"media_index":0,"image_description_source":"referenced_image_asset"}",
        "imageDescription/image_description | imageDescription@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      Hands in dough | {"media_index":1}",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:00-0:30

      Flour the bench. | {"media_index":1,"language":"en"} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:30-1:00

      Now fold it. | {"media_index":1,"language":"en"} | 30s to 60s",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 1:00-1:30

      Then wait. | {"media_index":1,"language":"en"} | 60s to 90s",
      ]
    `);
  });

  test("a Facebook post keeps the place of its video in all its media", async () => {
    expect(await describeChunks("facebook", post)).toMatchInlineSnapshot(`
      [
        "text/text_chunk | textChunk | Author: Ada Baker (@adabakes)

      My first sourdough",
        "imageDescription/image_description | imageDescription@media-0 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      A loaf on a table | {"media_index":0,"image_description_source":"referenced_image_asset"}",
        "imageDescription/image_description | imageDescription@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      Hands in dough | {"media_index":1}",
        "videoSummary/summary | videoSummary@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      How to shape a loaf | {"media_index":1}",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:00-0:30

      Flour the bench. | {"media_index":1,"language":"en"} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:30-1:00

      Now fold it. | {"media_index":1,"language":"en"} | 30s to 60s",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 1:00-1:30

      Then wait. | {"media_index":1,"language":"en"} | 60s to 90s",
      ]
    `);
  });

  test("an Instagram post also has its author as identity chunks", async () => {
    expect(await describeChunks("instagram", { ...post, caption: post.text }))
      .toMatchInlineSnapshot(`
      [
        "text/text_chunk | captionChunk | Author: Ada Baker (@adabakes)

      My first sourdough",
        "imageDescription/image_description | imageDescription@media-0 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      A loaf on a table | {"media_index":0,"image_description_source":"referenced_image_asset"}",
        "imageDescription/image_description | imageDescription@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      Hands in dough | {"media_index":1}",
        "videoSummary/summary | videoSummary@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough

      How to shape a loaf | {"media_index":1}",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:00-0:30

      Flour the bench. | {"media_index":1,"language":"en"} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:30-1:00

      Now fold it. | {"media_index":1,"language":"en"} | 30s to 60s",
        "video_transcript/transcript_chunk | transcriptSegment@media-1 | Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 1:00-1:30

      Then wait. | {"media_index":1,"language":"en"} | 60s to 90s",
        "social_handle/social_handle | socialHandle | adabakes | {"source_field":"author_handle"}",
        "social_handle_text/social_handle_text | socialHandleText | adabakes | {"source_field":"author_handle"}",
        "social_name_text/social_name_text | socialNameText | ada baker | {"source_field":"author_name"}",
        "social_name_part/social_name_part | socialNamePart@ada | ada | {"source_field":"author_name"}",
        "social_name_part/social_name_part | socialNamePart@baker | baker | {"source_field":"author_name"}",
      ]
    `);
  });

  test("a TikTok video names its author from the author record", async () => {
    expect(
      await describeChunks("tiktok", {
        description: "Bread in 60 seconds",
        author: { nickname: "Ada Baker", uniqueId: "adabakes" },
        media: [videoMedia],
      }),
    ).toMatchInlineSnapshot(`
      [
        "description/description | description | Author: Ada Baker (@adabakes)

      Bread in 60 seconds",
        "imageDescription/image_description | imageDescription@media-0 | Author: Ada Baker (@adabakes)
      Post: Bread in 60 seconds

      Hands in dough | {"media_index":0}",
        "videoSummary/summary | videoSummary@media-0 | Author: Ada Baker (@adabakes)
      Post: Bread in 60 seconds

      How to shape a loaf | {"media_index":0}",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Author: Ada Baker (@adabakes)
      Post: Bread in 60 seconds
      Time: 0:00-0:30

      Flour the bench. | {"media_index":0,"language":"en","speaker_id":0} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Author: Ada Baker (@adabakes)
      Post: Bread in 60 seconds
      Time: 0:30-1:30

      Now fold it. Then wait. | {"media_index":0,"language":"en","speaker_id":1} | 30s to 90s",
      ]
    `);
  });

  test("a Reddit post does not repeat its title as text", async () => {
    const reddit = {
      ...post,
      title: "Crumb shot",
      subreddit_name: "Sourdough",
    };
    expect(await describeChunks("reddit", reddit)).toMatchInlineSnapshot(`
      [
        "title/title | title | Crumb shot",
        "chunk/text_chunk | textChunk | Title: Crumb shot
      Subreddit: Sourdough
      Author: Ada Baker (@adabakes)

      My first sourdough",
        "imageDescription/image_description | imageDescription@media-0 | Title: Crumb shot
      Subreddit: Sourdough
      Author: Ada Baker (@adabakes)
      Post: My first sourdough

      A loaf on a table | {"media_index":0,"image_description_source":"referenced_image_asset"}",
        "imageDescription/image_description | imageDescription@media-1 | Title: Crumb shot
      Subreddit: Sourdough
      Author: Ada Baker (@adabakes)
      Post: My first sourdough

      Hands in dough | {"media_index":1}",
        "videoSummary/summary | videoSummary@media-1 | Title: Crumb shot
      Subreddit: Sourdough
      Author: Ada Baker (@adabakes)
      Post: My first sourdough

      How to shape a loaf | {"media_index":1}",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Title: Crumb shot
      Subreddit: Sourdough
      Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:00-0:30

      Flour the bench. | {"media_index":0,"language":"en","speaker_id":0} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Title: Crumb shot
      Subreddit: Sourdough
      Author: Ada Baker (@adabakes)
      Post: My first sourdough
      Time: 0:30-1:30

      Now fold it. Then wait. | {"media_index":0,"language":"en","speaker_id":1} | 30s to 90s",
      ]
    `);
    expect(
      await describeChunks("reddit", {
        title: "Crumb shot",
        text: " Crumb shot ",
      }),
    ).toMatchInlineSnapshot(`
      [
        "title/title | title | Crumb shot",
      ]
    `);
  });

  test("a transcript without speakers is one run", async () => {
    expect(
      await describeChunks("rumble", {
        title: "Bread live",
        author_name: "Ada Baker",
        media: [
          {
            ...videoMedia,
            transcript: { en: [segment("Hello.", 0), segment("Bye.", 3600)] },
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      [
        "title/title | title | Bread live",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Title: Bread live
      Channel: Ada Baker
      Time: 0:00-0:30

      Hello. | {"media_index":0,"language":"en"} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Title: Bread live
      Channel: Ada Baker
      Time: 1:00:00-1:00:30

      Bye. | {"media_index":0,"language":"en"} | 3600s to 3630s",
      ]
    `);
  });

  test("the last short part of a long speaker turn joins the part before it", async () => {
    const chunks = await buildChunks("twitter", {
      media: [
        {
          ...videoMedia,
          transcript: {
            en: [
              ...Array.from({ length: 2 }, (_, index) =>
                segment(
                  `Part ${index} ${"dough ".repeat(300)}`,
                  index * 60,
                  "a",
                ),
              ),
              segment("The end.", 120, "a"),
            ],
          },
        },
      ],
    });
    const transcript = chunks.filter(
      (chunk) => chunk.chunkRole === "video_transcript",
    );
    expect(
      transcript.map((chunk) => ({
        first: chunk.text.slice(0, 80),
        last: chunk.text.slice(-24),
        end: chunk.endTime,
        metadata: chunk.metadata,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "end": 69.96126175982292,
          "first": "Time: 0:00-1:09

      Part 0 dough dough dough dough dough dough dough dough dough do",
          "last": " dough dough dough dough",
          "metadata": {
            "language": "en",
            "media_index": 0,
            "speaker_id": "a",
          },
        },
        {
          "end": 150,
          "first": "Time: 1:09-2:30

      dough dough dough dough dough dough dough dough dough dough dou",
          "last": "ugh dough dough The end.",
          "metadata": {
            "language": "en",
            "media_index": 0,
            "speaker_id": "a",
          },
        },
      ]
    `);
  });
});

describe("chunks of profiles, channels and communities", () => {
  const profiles: Array<[string, Record<string, unknown>]> = [
    [
      "twitterProfile",
      {
        author_name: "Ada Baker 🍞",
        author_handle: "@AdaBakes",
        description: "Bread and books",
        media: [
          { description: "A smiling baker", asset_id: ASSET_ID },
          { description: "A wheat field" },
        ],
      },
    ],
    [
      "instagramProfile",
      {
        author_name: "Ada Baker",
        author_handle: "adabakes",
        description: "Bread and books",
        bio_links: ["https://example.com"],
        media: [{ description: "A smiling baker", asset_id: ASSET_ID }],
      },
    ],
    [
      "linkedinProfile",
      {
        author_name: "Ada Baker",
        author_handle: "ada-baker",
        description: "Head baker",
      },
    ],
    [
      "linkedinCompany",
      {
        name: "Baker & Co",
        slogan: "Good bread",
        industry: "Food",
        headquarters: "Leeds",
      },
    ],
    [
      "youtubeChannel",
      {
        title: "Bread Channel",
        channel_handle: "@breadchannel",
        description: "Weekly bakes",
      },
    ],
    ["rumbleChannel", { title: "Bread Channel", channel_path: "/c/BreadTV" }],
    [
      "subreddit",
      {
        title: "All about sourdough",
        subreddit_name: "Sourdough",
        description: "Share your loaves",
      },
    ],
    [
      "substackPublication",
      {
        title: "The Loaf",
        author_name: "Ada Baker",
        description: "A letter about bread",
      },
    ],
  ];

  test("have a title, a description and the identity of the owner", async () => {
    const chunks: Record<string, string[]> = {};
    for (const [contentType, row] of profiles) {
      chunks[contentType] = await describeChunks(contentType, row);
    }
    expect(chunks).toMatchInlineSnapshot(`
      {
        "instagramProfile": [
          "title/title | title | Ada Baker
      adabakes",
          "summary/summary | summary | Profile: Ada Baker (@adabakes)

      Bread and books
      https://example.com",
          "imageDescription/image_description | avatarDescription@media-0 | Profile: Ada Baker (@adabakes)

      A smiling baker | {"media_index":0,"image_description_source":"referenced_image_asset"}",
          "social_handle/social_handle | socialHandle | adabakes | {"source_field":"author_handle"}",
          "social_handle_text/social_handle_text | socialHandleText | adabakes | {"source_field":"author_handle"}",
          "social_name_text/social_name_text | socialNameText | ada baker adabakes | {"source_field":"author_name"}",
          "social_name_part/social_name_part | socialNamePart@ada | ada | {"source_field":"author_name"}",
          "social_name_part/social_name_part | socialNamePart@baker | baker | {"source_field":"author_name"}",
          "social_name_part/social_name_part | socialNamePart@adabakes | adabakes | {"source_field":"author_name"}",
        ],
        "linkedinCompany": [
          "title/title | title | Baker & Co",
          "summary/summary | summary | Company: Baker & Co

      Good bread",
          "metadata/text_chunk | companyFacts | Company: Baker & Co

      Industry: Food
      Headquarters: Leeds",
        ],
        "linkedinProfile": [
          "title/title | title | Ada Baker",
          "summary/summary | summary | Profile: Ada Baker (@ada-baker)

      Head baker",
          "social_handle/social_handle | socialHandle | ada-baker | {"source_field":"author_handle"}",
          "social_handle_text/social_handle_text | socialHandleText | ada-baker | {"source_field":"author_handle"}",
          "social_name_text/social_name_text | socialNameText | ada baker | {"source_field":"author_name"}",
          "social_name_part/social_name_part | socialNamePart@ada | ada | {"source_field":"author_name"}",
          "social_name_part/social_name_part | socialNamePart@baker | baker | {"source_field":"author_name"}",
        ],
        "rumbleChannel": [
          "title/title | title | Bread Channel",
          "social_handle/social_handle | socialHandle | breadtv | {"source_field":"channel_path"}",
          "social_handle_text/social_handle_text | socialHandleText | breadtv | {"source_field":"channel_path"}",
          "social_name_text/social_name_text | socialNameText | bread channel | {"source_field":"title"}",
          "social_name_part/social_name_part | socialNamePart@bread | bread | {"source_field":"title"}",
          "social_name_part/social_name_part | socialNamePart@channel | channel | {"source_field":"title"}",
        ],
        "subreddit": [
          "title/title | title | All about sourdough",
          "main/text_chunk | main | Title: All about sourdough
      Subreddit: Sourdough

      Sourdough",
          "summary/summary | summary | Title: All about sourdough
      Subreddit: Sourdough

      Share your loaves",
        ],
        "substackPublication": [
          "title/title | title | The Loaf
      Ada Baker",
          "summary/summary | summary | Publication: The Loaf
      Author: Ada Baker

      A letter about bread",
        ],
        "twitterProfile": [
          "title/title | title | Ada Baker 🍞",
          "summary/summary | summary | Bread and books",
          "imageDescription/image_description | avatarDescription@media-0 | A smiling baker | {"media_index":0,"image_description_source":"referenced_image_asset"}",
          "imageDescription/image_description | bannerDescription@media-1 | A wheat field | {"media_index":1}",
          "social_handle/social_handle | socialHandle | adabakes | {"source_field":"author_handle"}",
          "social_handle_text/social_handle_text | socialHandleText | adabakes | {"source_field":"author_handle"}",
          "social_name_text/social_name_text | socialNameText | ada baker | {"source_field":"author_name"}",
          "social_name_part/social_name_part | socialNamePart@ada | ada | {"source_field":"author_name"}",
          "social_name_part/social_name_part | socialNamePart@baker | baker | {"source_field":"author_name"}",
        ],
        "youtubeChannel": [
          "title/title | title | Bread Channel",
          "summary/summary | summary | Channel: Bread Channel
      Handle: @breadchannel

      Weekly bakes",
          "social_handle/social_handle | socialHandle | breadchannel | {"source_field":"channel_handle"}",
          "social_handle_text/social_handle_text | socialHandleText | breadchannel | {"source_field":"channel_handle"}",
          "social_name_text/social_name_text | socialNameText | bread channel | {"source_field":"title"}",
          "social_name_part/social_name_part | socialNamePart@bread | bread | {"source_field":"title"}",
          "social_name_part/social_name_part | socialNamePart@channel | channel | {"source_field":"title"}",
        ],
      }
    `);
  });
});
