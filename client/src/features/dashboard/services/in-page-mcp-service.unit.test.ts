// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { InPageMcpService } from "./in-page-mcp-service";

interface JsonRpcAnswer {
  id: number;
  result?: { structuredContent: unknown };
  error?: { message: string };
}

async function setup() {
  const handlers = {
    search: vi.fn(),
    selectView: vi.fn(),
    openViews: vi.fn(),
    openSettings: vi.fn(() => ({ visibleSurface: "settings" })),
  };
  const service = new InPageMcpService({ document, window, handlers });
  const tools = await service.mount();
  const { memexDashboardMcp } = window as unknown as {
    memexDashboardMcp: { request(request: unknown): Promise<JsonRpcAnswer> };
  };
  const openSettings = () =>
    memexDashboardMcp.request({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "read",
        arguments: { path: "dashboard.open_settings", input: {} },
      },
    });
  return { service, handlers, openSettings, tools };
}

it("does not run a tool whose dashboard closed while the tools loaded", async () => {
  const { service, handlers, openSettings } = await setup();

  const answer = openSettings();
  service.unmount();

  expect(await answer).toMatchObject({
    id: 1,
    error: { message: "The Memex dashboard closed before the tool ran" },
  });
  expect(handlers.openSettings).not.toHaveBeenCalled();
});

it("reports the success of a tool that closes the dashboard", async () => {
  const { service, handlers, openSettings } = await setup();
  handlers.openSettings.mockImplementation(() => {
    service.unmount();
    return { visibleSurface: "settings" };
  });

  expect((await openSettings()).result?.structuredContent).toMatchObject({
    status: "completed",
    output: { visibleSurface: "settings" },
  });
});

it("refuses a tool that the browser still holds after the close", async () => {
  Object.defineProperty(document, "modelContext", {
    configurable: true,
    value: {},
  });
  onTestFinished(() => {
    Reflect.deleteProperty(document, "modelContext");
  });
  const { service, handlers, tools } = await setup();
  const read = tools.find(({ name }) => name === "read");
  service.unmount();

  await expect(
    read?.execute({ path: "dashboard.open_settings", input: {} }),
  ).rejects.toThrow("The Memex dashboard closed before the tool ran");
  expect(handlers.openSettings).not.toHaveBeenCalled();
});

it("answers with the error of a tool that throws", async () => {
  const { handlers, openSettings } = await setup();
  handlers.openSettings.mockImplementation(() => {
    throw new Error("Settings are not available");
  });

  expect(await openSettings()).toMatchObject({
    id: 1,
    error: { code: -32602, message: "Settings are not available" },
  });
});
