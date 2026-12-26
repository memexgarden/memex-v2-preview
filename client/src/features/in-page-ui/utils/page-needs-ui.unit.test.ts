import { expect, it } from "vitest";
import { pageNeedsUi } from "./page-needs-ui";

const needsUi = (url: string, document: object = {}) =>
  pageNeedsUi({
    location: new URL(url) as unknown as Location,
    document: document as Document,
  });

it.each([
  "https://x.com/vannevar",
  "https://www.youtube.com/watch?v=c539cK58ees",
  "https://www.youtube.com/shorts/c539cK58ees",
  "https://old.reddit.com/r/hypertext",
  "https://www.instagram.com/reels/",
  "https://www.linkedin.com/feed/",
  "https://www.facebook.com/",
  "https://www.tiktok.com/foryou",
  "https://arxiv.org/abs/1706.03762",
  "https://read.amazon.com/notebook",
  "https://read.amazon.co.uk/notebook",
  "https://memex.garden/tutorial",
  "http://192.168.1.20:7410/auth/extension-pairing?code=1",
])("needs the UI from the start on %s", (url) => {
  expect(needsUi(url)).toBe(true);
});

it.each([
  "https://en.wikipedia.org/wiki/Hypertext",
  "https://www.netflix.com/browse",
  "https://www.amazon.com/dp/0262133563",
  "https://example.com/?next=https://x.com/",
])("can wait on %s", (url) => {
  expect(needsUi(url)).toBe(false);
});

it("needs the UI on a page that takes tools from extensions", () => {
  const url = "https://en.wikipedia.org/wiki/Hypertext";
  expect(needsUi(url, { modelContext: {} })).toBe(true);
  expect(needsUi(url, { modelContext: undefined })).toBe(false);
});
