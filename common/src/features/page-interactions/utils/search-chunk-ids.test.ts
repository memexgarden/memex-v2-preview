import { describe, expect, test } from "vitest";
import {
  mapChatThreadMessageSearchChunkIdDeterministic,
  mapContentSearchChunkIdDeterministic,
} from "./search-chunk-ids";

// Stored search chunks have these ids. Another id for the same input would
// leave the old chunk in the index and add a second one.
describe("the id of a search chunk", () => {
  const chunk = {
    contentEntityId: "entity",
    strategyKey: "markdown",
    strategyVersion: 2,
    chunkKind: "body",
    ordinal: 3,
  };
  const message = {
    contentEntityId: "entity",
    strategyKey: "chat",
    strategyVersion: 1,
    messageSequence: 12,
    partIndex: 0,
  };

  test("stays the same for the same chunk", async () => {
    await expect(mapContentSearchChunkIdDeterministic(chunk)).resolves.toBe(
      "2d710a52-b6ed-5bcd-af6c-24a40bd5e41c",
    );
    await expect(
      mapContentSearchChunkIdDeterministic({
        ...chunk,
        contentEntityId: " entity ",
        strategyKey: " markdown ",
        chunkKind: " body ",
      }),
    ).resolves.toBe("2d710a52-b6ed-5bcd-af6c-24a40bd5e41c");
  });

  test("stays the same for the same chat message part", async () => {
    await expect(
      mapChatThreadMessageSearchChunkIdDeterministic(message),
    ).resolves.toBe("244c87ea-ac81-5be3-984d-d6e90797bafe");
    await expect(
      mapChatThreadMessageSearchChunkIdDeterministic({
        ...message,
        messageSequence: " 12 ",
      }),
    ).resolves.toBe("244c87ea-ac81-5be3-984d-d6e90797bafe");
  });

  test.each([
    [{ contentEntityId: " " }, "contentEntityId is required"],
    [{ strategyKey: "" }, "strategyKey is required"],
    [{ strategyVersion: 0 }, "strategyVersion must be a positive integer"],
    [{ chunkKind: " " }, "chunkKind is required"],
    [{ ordinal: -1 }, "ordinal must be a non-negative integer"],
  ])("rejects a chunk with %o", async (change, message) => {
    await expect(
      mapContentSearchChunkIdDeterministic({ ...chunk, ...change }),
    ).rejects.toThrow(message);
  });

  test.each([
    [{ contentEntityId: " " }, "contentEntityId is required"],
    [{ strategyKey: "" }, "strategyKey is required"],
    [{ strategyVersion: 1.5 }, "strategyVersion must be a positive integer"],
    [{ messageSequence: "-1" }, "messageSequence must be a non-negative"],
    [{ partIndex: 0.5 }, "partIndex must be a non-negative integer"],
  ])("rejects a chat message part with %o", async (change, text) => {
    await expect(
      mapChatThreadMessageSearchChunkIdDeterministic({ ...message, ...change }),
    ).rejects.toThrow(text);
  });
});
