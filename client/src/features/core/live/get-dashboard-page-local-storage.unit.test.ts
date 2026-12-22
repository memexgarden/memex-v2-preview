// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { getDashboardPageLocalStorage } from "./get-dashboard-page-local-storage";

afterEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("getDashboardPageLocalStorage", () => {
  it("reads at once what the web app's storage area saved", async () => {
    await new WebChromeLocalStorage({
      storage: window.localStorage,
    }).set({
      layout: { columns: 2 },
    });

    expect(getDashboardPageLocalStorage()?.getItem("layout")).toEqual({
      columns: 2,
    });
    expect(getDashboardPageLocalStorage()?.getItem("missing")).toBeNull();
  });

  it("gives the landing page preview no stored values", () => {
    window.history.replaceState(null, "", "/dashboard?demo=hero-preview");

    expect(getDashboardPageLocalStorage()).toBeNull();
  });
});
