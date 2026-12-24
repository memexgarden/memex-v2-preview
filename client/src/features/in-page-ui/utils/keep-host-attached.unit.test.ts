// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepHostAttached } from "./keep-host-attached";

const cleanups: (() => void)[] = [];

function attachHost(id = "memex-host") {
  const host = document.createElement("div");
  host.id = id;
  host.attachShadow({ mode: "open" }).append("Memex");
  document.documentElement.appendChild(host);
  const stop = keepHostAttached(host);
  cleanups.push(() => {
    stop();
    host.remove();
  });
  return { host, stop };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("keepHostAttached", () => {
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  it("puts the same host back when the page renders its whole document again", async () => {
    const { host } = attachHost();

    document.documentElement.replaceChildren(
      document.createElement("head"),
      document.createElement("body"),
    );

    await vi.waitFor(() => expect(host.isConnected).toBe(true));
    expect(host.shadowRoot?.textContent).toBe("Memex");
  });

  it("follows the page to a new root element", async () => {
    const { host } = attachHost();
    const previousRoot = document.documentElement;
    const nextRoot = document.createElement("html");

    previousRoot.replaceWith(nextRoot);
    await vi.waitFor(() => expect(host.parentElement).toBe(nextRoot));
    host.remove();

    await vi.waitFor(() => expect(host.parentElement).toBe(nextRoot));
  });

  it("stays away after it was stopped", async () => {
    const { host, stop } = attachHost();

    stop();
    host.remove();
    await settle();

    expect(host.isConnected).toBe(false);
  });

  it("makes room for a newer host with the same id", async () => {
    const { host: previous } = attachHost();

    previous.remove();
    const { host: next } = attachHost();
    await settle();

    expect(previous.isConnected).toBe(false);
    expect(next.isConnected).toBe(true);
  });

  it("gives up on a page that takes the host out every time", async () => {
    const { host } = attachHost();
    let removals = 0;
    const page = new MutationObserver(() => {
      if (!host.isConnected) return;
      removals += 1;
      host.remove();
    });
    page.observe(document.documentElement, { childList: true });
    cleanups.push(() => page.disconnect());

    host.remove();
    await settle();
    await settle();

    expect(host.isConnected).toBe(false);
    expect(removals).toBeLessThan(50);
  });
});
