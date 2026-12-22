import { onTestFinished } from "vitest";
import { createSidebar, type SidebarInputs } from "./test-sidebar";
import { SidebarViewLogic } from "./sidebar-view-logic";
import type { SidebarViewLogicInputs } from "./view-logic-types";

/** A started sidebar with its view state, on a desktop page by default. */
export async function createSidebarView({
  sidebarInputs,
  ...viewInputs
}: Partial<SidebarViewLogicInputs> & { sidebarInputs?: SidebarInputs } = {}) {
  const sidebar = createSidebar(sidebarInputs);
  let inputs: SidebarViewLogicInputs = {
    shouldShowActivationIntro: false,
    useMobileActionBarLayout: false,
    shouldUseSideBySideMobileBrowserLayout: false,
    events: sidebar.events,
    ...viewInputs,
  };
  const view = new SidebarViewLogic({
    sidebarLogic: sidebar.logic,
    mobileActionSidebarBridge: sidebar.mobileActionSidebarBridge as never,
    initialInputs: inputs,
  });
  const start = async () => {
    await Promise.all([sidebar.logic.initialize(), view.initialize()]);
  };
  const stop = async () => {
    await Promise.all([sidebar.logic.cleanup(), view.cleanup()]);
  };
  onTestFinished(stop);
  await start();
  return {
    ...sidebar,
    view,
    start,
    stop,
    /** The Logic that the owning hook gives the inputs to. */
    inputsOwner: view,
    nextInputs(changes: Partial<SidebarViewLogicInputs>) {
      inputs = { ...inputs, ...changes };
      return inputs;
    },
  };
}
