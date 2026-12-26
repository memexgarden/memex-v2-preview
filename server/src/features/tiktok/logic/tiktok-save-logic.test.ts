import { Effect } from "effect";
import { expect, it } from "vitest";
import { TestTiktokService } from "../../core/tests/test-tiktok-service";
import { TiktokSaveLogic } from "./tiktok-save-logic";

it("fails with an error that the save can handle when TikTok gives no playable video URL", async () => {
  const tiktok = new TestTiktokService({
    postsById: {
      "1": {
        itemInfo: {
          itemStruct: {
            video: { originCover: "https://example.com/cover.jpg" },
          },
        },
      },
    },
  });

  const handled = await Effect.runPromise(
    new TiktokSaveLogic({ tiktok })
      .getTiktokVideoCoreData("1")
      .pipe(Effect.catch((error) => Effect.succeed(error))),
  );

  expect(handled).toEqual(
    new Error("TikTok API response missing playable video URL"),
  );
});
