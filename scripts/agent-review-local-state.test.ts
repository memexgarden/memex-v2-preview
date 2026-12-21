import assert from "node:assert/strict";
import test from "node:test";
import {
  textChangedSince,
  type LocalState,
} from "./agent-review-local-state.ts";

const saved = (extra: Partial<LocalState> = {}): LocalState => ({
  head: "h1",
  reviewed: "h1",
  base: "b1",
  pull: 7,
  text: "old",
  issues: [],
  reviews: [],
  ...extra,
});
const input = { full: false, head: "h1", base: "b1", pull: 7, text: "new" };

test("textChangedSince is true when only the text changed", () => {
  assert.equal(textChangedSince({ saved: saved(), ...input }), true);
});

test("textChangedSince accepts a review from before the pull request", () => {
  assert.equal(
    textChangedSince({ saved: saved({ pull: null, text: null }), ...input }),
    true,
  );
});

for (const [name, args] of [
  ["no saved review", { saved: undefined }],
  ["--full", { saved: saved(), full: true }],
  ["another head", { saved: saved(), head: "h2" }],
  ["another reviewed head", { saved: saved({ reviewed: "h0" }) }],
  ["another base", { saved: saved(), base: "b2" }],
  ["the same text", { saved: saved({ text: "new" }) }],
  ["another pull request", { saved: saved({ pull: 8 }) }],
] as const) {
  test(`textChangedSince is false for ${name}`, () => {
    assert.equal(textChangedSince({ ...input, ...args }), false);
  });
}
