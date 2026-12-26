import { runInThisContext } from "node:vm";
import { buildWebViewPreloadScript } from "./webview-preload-script";

const root = document.documentElement;
const run = (shell: Parameters<typeof buildWebViewPreloadScript>[0]["shell"]) =>
  // The WebView evaluates this source in the page.
  runInThisContext(buildWebViewPreloadScript({ shell, storageStatements: "" }));

describe("buildWebViewPreloadScript", () => {
  beforeEach(() => {
    root.removeAttribute("style");
    delete root.dataset.memexTheme;
    document.body.removeAttribute("style");
  });

  it("leaves the colours of a website alone", () => {
    root.style.colorScheme = "dark";
    document.body.style.backgroundColor = "rgb(8, 9, 10)";

    run(null);
    window.dispatchEvent(new Event("load"));

    expect(root.style.colorScheme).toBe("dark");
    expect(root.style.backgroundColor).toBe("");
    expect(root.dataset.memexTheme).toBeUndefined();
    expect(document.body.style.backgroundColor).toBe("rgb(8, 9, 10)");
    expect(document.body.style.overflowX).toBe("hidden");
  });

  it("paints a Memex page before its own styles load", () => {
    run({ backgroundColor: "#111111", colorTheme: "dark" });

    expect(root.style.colorScheme).toBe("dark");
    expect(root.dataset.memexTheme).toBe("dark");
    expect(root.style.backgroundColor).toBe("#111111");
    expect(document.body.style.backgroundColor).toBe("#111111");
  });
});
