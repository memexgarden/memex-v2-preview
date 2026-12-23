import { describe, expect, it } from "vitest";
import type { DashboardInnerProps } from "../../types";
import { getDashboardColumnsInputs } from "./dashboard-columns-inputs";

type Params = Parameters<typeof getDashboardColumnsInputs>[0];

function inputsFor(params: {
  props?: Partial<DashboardInnerProps>;
  dashboardContext?: Params["dashboardContext"];
  layout?: Partial<Params["layout"]>;
}) {
  return getDashboardColumnsInputs({
    props: {
      deviceInfo: { isMobileAppWebView: false },
      ...params.props,
    } as DashboardInnerProps,
    dashboardContext: params.dashboardContext ?? "dashboard",
    layout: {
      isMobilePhone: false,
      viewportWidth: 1400,
      shouldUseSingleRouteLayout: false,
      initialPrimaryColumn: "search",
      initialSecondaryColumn: null,
      initialFocusedColumn: "search",
      ...params.layout,
    },
  });
}

describe("getDashboardColumnsInputs", () => {
  it("opens the search column on mount when nothing else gives a route", () => {
    expect(inputsFor({}).opensSearchColumnOnMount).toBe(true);
  });

  it.each([
    ["the sidebar", { dashboardContext: "sidebar" as const }],
    ["an action bar alone", { props: { shouldStartActionBarOnly: true } }],
    ["an initial route", { props: { initialRoute: "notes" as const } }],
    [
      "a requested route",
      { props: { requestedRoute: { id: 1, request: { route: "notes" } } } },
    ],
    ["initial events", { props: { initialEventBatch: { events: [] } } }],
    [
      "a split layout",
      { layout: { initialSecondaryColumn: "agent-chat" as const } },
    ],
    [
      "the AI chat",
      { layout: { initialFocusedColumn: "agent-chat" as const } },
    ],
  ])("waits for the route of %s", (_name, params) => {
    expect(
      inputsFor(params as Parameters<typeof inputsFor>[0])
        .opensSearchColumnOnMount,
    ).toBe(false);
  });

  it("leaves settings to the overlay and passes other routes on", () => {
    expect(
      inputsFor({ props: { initialRoute: "settings" } }).initialRoute,
    ).toBeUndefined();
    expect(
      inputsFor({ props: { initialRoute: "transcript" } }).initialRoute,
    ).toBe("transcript");
  });
});
