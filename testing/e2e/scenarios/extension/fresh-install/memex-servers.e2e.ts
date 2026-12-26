import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionServersPageObject } from "../../../page-objects/extension-servers-page-object.ts";

test("the Memex servers page shows the extension's server as active and compatible", async ({
  browser,
  screen,
  extension,
}) => {
  await extension.openOptions(browser, "instances");
  const servers = new ExtensionServersPageObject(screen);
  await expect(servers.heading).toBeVisible();
  await expect(servers.server(extension.namespace.serverOrigin)).toBeVisible();
  await expect(
    screen.getByText(/The Memex extension and server are compatible\.$/),
  ).toBeVisible();
  await servers.check.tap();
  await expect(
    screen.getByText(/The Memex extension and server are compatible\.$/),
  ).toBeVisible();
});

test("adding a self-hosted server that cannot be reached is refused and the server is not listed", async ({
  browser,
  screen,
  extension,
}) => {
  // Nothing listens on this port (outside every namespace's port block).
  const unreachable = "http://localhost:5999";
  await extension.openOptions(browser, "instances");
  const servers = new ExtensionServersPageObject(screen);
  await expect(servers.heading).toBeVisible();
  await expect(servers.addServer).toBeDisabled();
  await servers.add(unreachable);

  await expect(servers.error).toBeVisible();
  await expect(servers.error).not.toContainText(/failed to fetch/i);
  await expect(servers.server(unreachable)).toBeHidden();
  // After reopening the page, only the extension's own server is listed.
  await extension.openOptions(browser, "instances");
  await expect(servers.server(extension.namespace.serverOrigin)).toBeVisible();
  await expect(servers.server(unreachable)).toBeHidden();
});

test("adding a server address that is not a web address is refused", async ({
  browser,
  screen,
  extension,
}) => {
  await extension.openOptions(browser, "instances");
  const servers = new ExtensionServersPageObject(screen);
  await expect(servers.heading).toBeVisible();
  await servers.add("not a server address");
  await expect(servers.error).toBeVisible();
  await expect(servers.error).not.toContainText(/failed to fetch/i);
  await expect(servers.server("not a server address")).toBeHidden();
});

for (const status of [401, 403]) {
  test(`adding a server that answers with HTTP ${status} says that it did not allow access`, async ({
    browser,
    screen,
    extension,
    evidence,
  }) => {
    // A password page or a proxy before the server refuses every request.
    const guarded = createServer((_request, response) => {
      response.writeHead(status, {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": "text/plain",
      });
      response.end("Refused");
    });
    guarded.listen(0, "localhost");
    await once(guarded, "listening");
    try {
      const { port } = guarded.address() as AddressInfo;
      const address = `http://localhost:${port}`;
      await extension.openOptions(browser, "instances");
      const servers = new ExtensionServersPageObject(screen);
      await expect(servers.heading).toBeVisible();
      await servers.add(address);

      await expect(servers.error).toBeVisible();
      await evidence.capture(`server-refused-${status}`, servers.error);
      await expect(servers.error).toContainText(
        `localhost:${port} did not allow access.`,
      );
      await expect(servers.server(address)).toBeHidden();
    } finally {
      guarded.closeAllConnections();
      guarded.close();
    }
  });
}
