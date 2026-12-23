import { describe, expect, it } from "vitest";
import { addPageIntent, takePageIntent, type PageIntent } from "./page-intents";

const intentAt = (at: number): PageIntent => ({ at, isAccepted: true });

describe("page intents", () => {
  it("gives a command the oldest event of the last three seconds", () => {
    const intents = [intentAt(0), intentAt(1_000), intentAt(2_000)];
    expect(takePageIntent(intents, 2_999)).toEqual({
      intent: intentAt(0),
      rest: [intentAt(1_000), intentAt(2_000)],
    });
    expect(takePageIntent(intents, 3_000)).toEqual({
      intent: intentAt(1_000),
      rest: [intentAt(2_000)],
    });
    expect(takePageIntent(intents, 9_000)).toEqual({ intent: null, rest: [] });
  });

  it("keeps the last ten events", () => {
    let intents: PageIntent[] = [];
    for (let at = 0; at < 12; at += 1) {
      intents = addPageIntent(intents, intentAt(at));
    }
    expect(intents.map(({ at }) => at)).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
  });
});
