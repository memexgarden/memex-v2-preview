// @vitest-environment jsdom
import { resolveOnboardingState } from "@app/common/features/onboarding/flow";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import {
  DEFAULT_ACTION_RIBBON_ORDER,
  type ActionRibbonItemId,
} from "@app/common/features/users/types";
import { act, cleanup } from "@testing-library/react";
import { Activity, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import type { Props } from ".";
import { createSidebar } from "./test-sidebar";
import { useSidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import type { SidebarPageContext } from "./use-sidebar-page-context";

vi.mock("@/features/settings/preload-ui", () => ({
  preloadSettingsUI: vi.fn(),
}));
vi.mock("./dashboard-surface", () => ({
  preloadSidebarDashboard: vi.fn(),
}));

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const STARTED_AT = "2026-01-01T00:00:00.000Z";
const onboardingPath = {
  version: 3,
  status: "in_progress",
  progress: {
    questionnaire: STARTED_AT,
    "extension-tutorial-started": STARTED_AT,
  },
  questionnaire: {
    features: [],
    savingTargets: ["web"],
    integrations: [],
    customIntegrationText: null,
  },
} as OnboardingPathDoc;

/** The page of the first tutorial step, where the activation intro shows. */
function firstTutorialPageUrl(): string {
  const { stepOrder, steps } = resolveOnboardingState({ path: onboardingPath });
  const url = stepOrder
    .map((stepId) => steps[stepId])
    .find((step) => step?.kind === "content")?.url;
  if (!url) throw new Error("The onboarding has no content step");
  return url;
}

type Sidebar = ReturnType<typeof useSidebarLogicAndSettings>;

/** The hook of the sidebar on a tutorial page, with the real Logic classes. */
function renderSidebar() {
  const marker = document.createElement("div");
  marker.id = "memex-installed";
  document.body.append(marker);
  const { events, globalLogic, bgModules, services, settings } =
    createSidebar();
  const setTriggerEnabled = (
    enabled: boolean,
    actionRibbonOrder?: ActionRibbonItemId[],
  ) => {
    const trigger = settings.inpageUi.find(({ id }) => id === "sidebarTrigger");
    Object.assign(trigger!, {
      config: { enabled, blocklist: [] },
      localConfig: { actionRibbonOrder },
    });
  };
  setTriggerEnabled(true);
  const pageGlobalLogic = {
    ...globalLogic,
    plugins: {
      ...globalLogic.plugins,
      autoTagging: { state: { rulesById: {} }, subscribe: () => () => {} },
    },
  };
  const props = {
    services,
    globalLogic: pageGlobalLogic,
    bgModules,
    storage: {},
    events,
  } as unknown as Props;
  const page = {
    globalLogic: pageGlobalLogic,
    loadState: "success",
    pageReadyForStorageOps: true,
    user: { onboardingPath },
    pageLocation: { pageHref: firstTutorialPageUrl() },
    shouldUseLargeScreenMobileBrowserLayout: false,
    useMobileActionBarLayout: false,
    shouldUsePhoneShell: false,
  } as unknown as SidebarPageContext;
  const latest: { sidebar?: Sidebar } = {};
  const onSidebar = (sidebar: Sidebar) => {
    latest.sidebar = sidebar;
  };

  function View(options: Partial<Props>) {
    const sidebar = useSidebarLogicAndSettings({ ...props, ...options }, page);
    useEffect(() => onSidebar(sidebar));
    return (
      <output>
        {[
          sidebar.state.mode,
          sidebar.isSidebarMenuOpen && "menu",
          sidebar.shouldShowActivationIntro &&
            !sidebar.hasDismissedActivationIntro &&
            "intro",
          sidebar.optimisticSidebarMode,
        ]
          .filter(Boolean)
          .join(" ")}
      </output>
    );
  }
  const view = (options: Partial<Props>, hidden: boolean) => (
    <Activity mode={hidden ? "hidden" : "visible"}>
      <View {...options} />
    </Activity>
  );
  const rendered = {} as ReturnType<typeof renderInApp>;
  return {
    events,
    setTriggerEnabled,
    async render(options: Partial<Props> = {}, { hidden = false } = {}) {
      await act(async () => {
        if (rendered.rerender) rendered.rerender(view(options, hidden));
        else Object.assign(rendered, renderInApp(view(options, hidden)));
      });
    },
    get sidebar() {
      return latest.sidebar!;
    },
    shown: () => rendered.container.querySelector("output")!.textContent,
  };
}

describe("useSidebarLogicAndSettings", () => {
  it("shows the activation intro until the sidebar opens", async () => {
    const view = renderSidebar();
    await view.render();
    expect(view.shown()).toBe("default intro");

    await act(() => view.sidebar.logic.setMode("ribbon"));
    expect(view.shown()).toBe("ribbon");
    await act(() => view.sidebar.logic.setMode("default"));
    expect(view.shown()).toBe("default");
  });

  it("ends the intro of a blocked trigger when a request opens the sidebar", async () => {
    const view = renderSidebar();
    view.setTriggerEnabled(false);
    await view.render();
    expect(view.shown()).toBe("default");

    await act(() =>
      view.events.emit({
        type: "sidebarOpen",
        route: "notes",
        mode: "sidebar",
        forceOpen: true,
      }),
    );
    expect(view.sidebar.shouldShowActivationIntro).toBe(true);
    expect(view.sidebar.hasDismissedActivationIntro).toBe(true);
    expect(view.shown()).toBe("sidebar");

    await act(() => view.sidebar.logic.setMode("default"));
    expect(view.sidebar.shouldShowActivationIntro).toBe(false);
    expect(view.sidebar.hasDismissedActivationIntro).toBe(false);
  });

  it("keeps the view state while the sidebar is hidden and takes the new inputs when it shows", async () => {
    const view = renderSidebar();
    await view.render();
    const { logic, viewLogic } = view.sidebar;
    await act(() => logic.setMode("ribbon"));
    await act(async () => viewLogic.setOptimisticSidebarMode("sideBySide"));
    await act(() => view.events.emit({ type: "sidebarMenuOpenRequested" }));
    expect(view.shown()).toBe("ribbon menu sideBySide");

    await view.render({}, { hidden: true });
    await view.render({}, { hidden: false });
    expect(view.sidebar.viewLogic).toBe(viewLogic);
    expect(view.shown()).toBe("ribbon menu sideBySide");

    await view.render({}, { hidden: true });
    await view.render({ defaultSidebarMode: "sideBySide" }, { hidden: false });
    expect(view.shown()).toBe("ribbon menu");
    await act(() => logic.setMode("hidden"));
    expect(view.shown()).toBe("hidden");
  });

  it("shows the saved ribbon order until a drag previews another order", async () => {
    const view = renderSidebar();
    const saved = DEFAULT_ACTION_RIBBON_ORDER.toReversed();
    view.setTriggerEnabled(true, saved);
    await view.render();
    expect(view.sidebar.actionRibbonOrder).toEqual(saved);

    await act(async () =>
      view.sidebar.logic.previewActionRibbonOrder(saved, [
        ...DEFAULT_ACTION_RIBBON_ORDER,
      ]),
    );

    expect(view.sidebar.actionRibbonOrder).toEqual(DEFAULT_ACTION_RIBBON_ORDER);
  });

  it("starts with a new view state when the sidebar gets a new Logic", async () => {
    const view = renderSidebar();
    await view.render();
    const { logic, viewLogic } = view.sidebar;
    await act(async () => viewLogic.setSidebarMenuOpen(true));
    expect(view.shown()).toBe("default menu intro");

    await view.render({ bgModules: { ...createSidebar().bgModules } as never });

    expect(view.sidebar.logic).not.toBe(logic);
    expect(view.sidebar.viewLogic).not.toBe(viewLogic);
    expect(view.shown()).toBe("default intro");
  });
});
