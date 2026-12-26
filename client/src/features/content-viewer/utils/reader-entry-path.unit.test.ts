import { describe, expect, it } from "vitest";
import { ANONYMOUS_LANDING_DEMO_QUERY_PARAM } from "@app/common/features/demo-mode/types";
import { buildReaderEntryPath } from "./reader-entry-path";

describe("buildReaderEntryPath", () => {
  it("keeps the demo and host query parameters and drops the others", () => {
    const path = buildReaderEntryPath({
      contentId: "entry-1",
      mode: "notes",
      inviteToken: undefined,
      sharedResourceId: undefined,
      locationSearch: `?${ANONYMOUS_LANDING_DEMO_QUERY_PARAM}=1&hostTitle=Hello&other=1`,
      hostQueryParams: ["hostTitle", "hostSubtitle"],
    });
    const url = new URL(path, "https://memex.test");

    expect(url.pathname).toContain("entry-1");
    expect(url.searchParams.get(ANONYMOUS_LANDING_DEMO_QUERY_PARAM)).toBe("1");
    expect(url.searchParams.get("hostTitle")).toBe("Hello");
    expect(url.searchParams.has("hostSubtitle")).toBe(false);
    expect(url.searchParams.has("other")).toBe(false);
  });
});
