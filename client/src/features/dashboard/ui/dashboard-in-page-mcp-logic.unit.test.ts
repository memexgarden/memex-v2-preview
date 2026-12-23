// @vitest-environment happy-dom
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { dashboardServices } from "@/features/core/live/dashboard-services";
import type { WebMcpToolDefinition } from "@/features/webmcp/services/types";
import type { DashboardServices } from "../types";
import {
  DashboardInPageMcpLogic,
  type DashboardInPageMcpInputs,
} from "./dashboard-in-page-mcp-logic";

type LogicDeps = ConstructorParameters<typeof DashboardInPageMcpLogic>[0];

/** A page whose browser registers native tools, as `document.modelContext`. */
function stubNativeRegistration() {
  const registered: { tool: WebMcpToolDefinition; signal: AbortSignal }[] = [];
  Object.defineProperty(document, "modelContext", {
    configurable: true,
    value: {
      registerTool: (
        tool: WebMcpToolDefinition,
        { signal }: { signal: AbortSignal },
      ) => {
        registered.push({ tool, signal });
      },
    },
  });
  return registered;
}

function setup(services: Partial<DashboardServices> = {}) {
  const emitDetached = vi.fn();
  const openSettingsRoute = vi.fn();
  const inputs = {
    errorHandling: { events: { emitDetached } },
    dashboardContext: "dashboard",
    openSearchRoute: vi.fn(),
    setSearchDefinitionSeed: vi.fn(),
    openSettingsRoute,
  } as unknown as DashboardInPageMcpInputs;
  const logic = new DashboardInPageMcpLogic({
    services: {
      logger: new MemoryLoggerService(),
      dashboard: { ...dashboardServices, ...services },
    },
    tags: { state: { tagEntities: {} } } as unknown as LogicDeps["tags"],
    views: { state: { views: [] } } as unknown as LogicDeps["views"],
    initialInputs: inputs,
  });
  onTestFinished(() => logic.cleanup());
  return { logic, inputs, emitDetached, openSettingsRoute };
}

const isServedOnPage = () => "memexDashboardMcp" in window;

afterEach(() => {
  Reflect.deleteProperty(document, "modelContext");
});

describe("DashboardInPageMcpLogic", () => {
  it("serves the tools on the page and in the browser until the dashboard closes", async () => {
    const registered = stubNativeRegistration();
    const { logic, openSettingsRoute } = setup();

    await logic.initialize();
    expect(isServedOnPage()).toBe(true);
    await vi.waitFor(() => expect(registered).not.toHaveLength(0), 5000);
    expect(registered.map(({ tool }) => tool.name)).toEqual(["read"]);
    const [{ tool: readTool }] = registered;
    expect(
      (await readTool.execute({ path: "dashboard" })).structuredContent,
    ).toMatchObject({
      actions: expect.arrayContaining([
        expect.objectContaining({ path: "dashboard.open_settings" }),
      ]),
    });
    expect(openSettingsRoute).not.toHaveBeenCalled();
    await readTool.execute({ path: "dashboard.open_settings", input: {} });
    expect(openSettingsRoute).toHaveBeenCalledOnce();

    await logic.cleanup();
    expect(isServedOnPage()).toBe(false);
    expect(registered.every(({ signal }) => signal.aborted)).toBe(true);
  });

  it("stops serving the tools when the dashboard moves to the sidebar", async () => {
    const { logic, inputs } = setup();
    await logic.initialize();

    logic.receiveInputs({ ...inputs, dashboardContext: "sidebar" });

    expect(isServedOnPage()).toBe(false);
  });

  it("registers no tools for a dashboard that closed while they loaded", async () => {
    let finishLoading = (_tools: WebMcpToolDefinition[]) => {};
    const mountRegistration = vi.fn();
    const { logic } = setup({
      createInPageMcp: () => ({
        mount: () =>
          new Promise((resolve) => {
            finishLoading = resolve;
          }),
        unmount: () => {},
      }),
      createWebMcpToolRegistration: () => ({
        mount: mountRegistration,
        unmount: () => {},
      }),
    });
    await logic.initialize();

    await logic.cleanup();
    finishLoading([]);
    await new Promise((resolve) => setTimeout(resolve));

    expect(mountRegistration).not.toHaveBeenCalled();
  });

  it("reports tools that cannot load", async () => {
    const error = new Error("load failed");
    const { logic, emitDetached } = setup({
      createInPageMcp: () => ({
        mount: () => Promise.reject(error),
        unmount: () => {},
      }),
    });

    await logic.initialize();

    await vi.waitFor(() =>
      expect(emitDetached).toHaveBeenCalledWith({
        type: "captureError",
        error,
        options: {
          context: "Failed to register dashboard MCP tools",
          errorClass: "yellow",
        },
      }),
    );
  });
});
