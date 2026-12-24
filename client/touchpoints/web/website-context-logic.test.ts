import { expect, it, onTestFinished, vi } from "vitest";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import {
  ErrorHandlingBackgroundLogic,
  type Deps as ErrorHandlingDeps,
} from "@/features/error-handling/logic/error-handling-background-logic";
import {
  WebsiteContextLogic,
  type WebsiteContextLogicInputs,
} from "./website-context-logic";

type Inputs = WebsiteContextLogicInputs<string>;
type Report = [error: unknown, context?: string];

const SETUP = "web-app:website-context-setup";
const ROUTE_MODULE = "web-app:route-module-load";
const setupError = new Error("The setup failed");
const chunkError = new Error("The chunk is gone");
const failSetup = () => Promise.reject(setupError);
const failModule = () => Promise.reject(chunkError);

function openRoute(inputs: Partial<Inputs>) {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const reports: Report[] = [];
  const appReports: Report[] = [];
  const errorHandling = new ErrorHandlingBackgroundLogic({
    services: {
      errorHandling: {
        captureError: (error: unknown, options: { context?: string }) =>
          appReports.push([error, options.context]),
      },
    },
  } as unknown as ErrorHandlingDeps);
  errorHandling.attachErrorListener();
  const context = {
    bgModules: { errorHandling },
  } as unknown as OptionsContextType;
  const initialInputs: Inputs = {
    setupKey: "route",
    setup: async () => context,
    loadRouteModule: async () => "page",
    ...inputs,
  };
  const logic = new WebsiteContextLogic<string>({
    initialInputs,
    startContext: () => () => {},
    captureError: (...report) => reports.push(report),
  });
  onTestFinished(async () => {
    await logic.cleanup();
    await errorHandling.cleanup();
    logged.mockRestore();
  });
  return {
    logic,
    context,
    reports,
    appReports,
    change: (next: Partial<Inputs>) =>
      logic.receiveInputs({ ...initialInputs, ...next }),
  };
}

it("shows the route module in the same commit as the context", async () => {
  const { logic, context, reports, appReports } = openRoute({});
  const commits: unknown[] = [];
  logic.subscribe(() =>
    commits.push([logic.state.context, logic.state.routeModule?.module]),
  );
  await logic.initialize();

  expect(commits).toEqual([
    [null, undefined],
    [context, "page"],
  ]);
  expect([...reports, ...appReports]).toEqual([]);
});

it("reports a failed route module through the app after a good setup", async () => {
  const { logic, context, reports, appReports } = openRoute({
    loadRouteModule: failModule,
  });
  await logic.initialize();

  expect(logic.state).toMatchObject({
    context,
    setupState: "success",
    routeModuleState: "error",
    routeModuleError: chunkError.message,
  });
  expect(appReports).toEqual([[chunkError, ROUTE_MODULE]]);
  expect(reports).toEqual([]);
});

it("reports both failures when the setup fails too", async () => {
  const { logic, reports } = openRoute({
    setup: failSetup,
    loadRouteModule: failModule,
  });
  await logic.initialize();

  expect(logic.state).toMatchObject({
    setupState: "error",
    routeModuleState: "error",
  });
  expect(reports).toHaveLength(2);
  expect(reports).toContainEqual([setupError, SETUP]);
  expect(reports).toContainEqual([chunkError, ROUTE_MODULE]);
});

it("reports the module of the next route after a failed setup", async () => {
  const { logic, reports, change } = openRoute({ setup: failSetup });
  await logic.initialize();
  change({ setup: failSetup, loadRouteModule: failModule });

  await vi.waitFor(() => expect(logic.state.routeModuleState).toBe("error"));
  expect(reports).toEqual([
    [setupError, SETUP],
    [chunkError, ROUTE_MODULE],
  ]);
});

it("reports the module of the next route during the setup", async () => {
  const setup = Promise.withResolvers<OptionsContextType>();
  const { logic, context, reports, appReports, change } = openRoute({
    setup: () => setup.promise,
  });
  const started = logic.initialize();
  await vi.waitFor(() => expect(logic.state.setupState).toBe("running"));
  change({ setup: () => setup.promise, loadRouteModule: failModule });

  await vi.waitFor(() => expect(logic.state.routeModuleState).toBe("error"));
  setup.resolve(context);
  await started;
  expect(logic.state).toMatchObject({ context, routeModuleState: "error" });
  expect(reports).toEqual([[chunkError, ROUTE_MODULE]]);
  expect(appReports).toEqual([]);
});

it("reports no module of a route that the user left", async () => {
  const left = Promise.withResolvers<string>();
  const { logic, reports, appReports, change } = openRoute({
    loadRouteModule: () => left.promise,
  });
  const started = logic.initialize();
  await vi.waitFor(() => expect(logic.state.setupState).toBe("running"));
  change({ loadRouteModule: async () => "next page" });
  left.reject(chunkError);
  await started;

  await vi.waitFor(() =>
    expect(logic.state.routeModule?.module).toBe("next page"),
  );
  expect([...reports, ...appReports]).toEqual([]);
});
