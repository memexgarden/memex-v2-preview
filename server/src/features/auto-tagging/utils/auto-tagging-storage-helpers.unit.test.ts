import { describe, expect, it } from "vitest";
import { pickContentTitle } from "./auto-tagging-storage-helpers";

describe("pickContentTitle", () => {
  it.each([
    [{ url: "https://a.test", name: "Name", title: " Title " }, "Title"],
    [{ url: "https://a.test", title: " ", name: "Name" }, "Name"],
    [
      { canonicalUrl: "https://b.test", url: "https://a.test" },
      "https://a.test",
    ],
    [{ title: 4 }, "webpage content"],
  ])("picks the title of %j", (metadata, title) => {
    expect(pickContentTitle({ metadata, contentType: "webpage" })).toBe(title);
  });

  it("names content without a type", () => {
    expect(pickContentTitle({ metadata: {}, contentType: "" })).toBe(
      "Saved content",
    );
  });
});
