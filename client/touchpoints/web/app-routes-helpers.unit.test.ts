// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { getRouteToastLayout } from "./app-routes-helpers";

const READER = { desktopPosition: "bottom-left", isAboveOverlays: true };
const SIGN_IN = { desktopPosition: "bottom-left", isAboveOverlays: false };
const OTHER = { desktopPosition: "bottom-right", isAboveOverlays: false };

it.each([
  ["/read/entry-1", READER],
  ["/read/https://example.com/post", READER],
  ["/ask/https://example.com/post", READER],
  ["/dashboard?mobileViewer=1&contentId=entry-1", READER],
  ["/dashboard?sharedResourceId=shared-1", READER],
  ["/auth", SIGN_IN],
  ["/login", SIGN_IN],
  ["/login/", SIGN_IN],
  // These show the dashboard, with its own rail at the left edge.
  ["/ask/thread-1", OTHER],
  ["/views/view-1", OTHER],
  ["/dashboard", OTHER],
])("keeps messages clear of the controls of %s", (path, layout) => {
  const { pathname, search, hash } = new URL(path, "https://memex.test");
  expect(
    getRouteToastLayout({ pathname, search, hash, state: null, key: "" }),
  ).toEqual(layout);
});
