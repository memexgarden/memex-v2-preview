import { describe, expect, it } from "vitest";
import {
  getMobileBrowserUserAgent,
  getMobileBrowserUserAgentForUrl,
} from "./browser-user-agent";

describe("getMobileBrowserUserAgent", () => {
  it("reports the host iOS version in phone and tablet Safari user agents", () => {
    expect(getMobileBrowserUserAgent("phone", "ios", "26.5")).toContain(
      "CPU iPhone OS 26_5 like Mac OS X",
    );
    expect(getMobileBrowserUserAgent("phone", "ios", "26.5")).toContain(
      "Version/26.5",
    );
    expect(getMobileBrowserUserAgent("tablet", "ios", "27.0")).toContain(
      "Version/27.0",
    );
    expect(getMobileBrowserUserAgent("phone", "ios", "18.4.1")).toContain(
      "CPU iPhone OS 18_4 like Mac OS X",
    );
    expect(getMobileBrowserUserAgent("phone", "ios", "18.4.1")).toContain(
      "Version/18.4",
    );
  });

  it("falls back to 17.0 when iOS version is absent and keeps default UA on YouTube", () => {
    expect(getMobileBrowserUserAgent("phone", "ios")).toContain(
      "CPU iPhone OS 17_0 like Mac OS X",
    );
    expect(
      getMobileBrowserUserAgentForUrl(
        "https://www.youtube.com/watch?v=1",
        "phone",
        {
          platform: "ios",
          osVersion: "26.5",
        },
      ),
    ).toBeUndefined();
    expect(
      getMobileBrowserUserAgentForUrl(
        "https://developer.mozilla.org/",
        "phone",
        {
          platform: "ios",
          osVersion: "26.5",
        },
      ),
    ).toContain("Version/26.5");
  });
});
