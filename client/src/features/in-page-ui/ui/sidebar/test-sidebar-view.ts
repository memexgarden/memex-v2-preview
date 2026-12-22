import { createSidebar, type SidebarInputs } from "./test-sidebar";

type ViewInputs = SidebarInputs & { shouldShowActivationIntro?: boolean };

/** The intro inputs of a page whose settings show the trigger. */
function toSidebarInputs({
  shouldShowActivationIntro,
  ...inputs
}: ViewInputs): SidebarInputs {
  return shouldShowActivationIntro === undefined
    ? inputs
    : { ...inputs, canShowActivationIntro: shouldShowActivationIntro };
}

/** A started sidebar with its view state, on a desktop page by default. */
export async function createSidebarView({
  sidebarInputs,
  ...viewInputs
}: ViewInputs & { sidebarInputs?: SidebarInputs } = {}) {
  const sidebar = createSidebar({
    ...sidebarInputs,
    ...toSidebarInputs(viewInputs),
  });
  let inputs = sidebar.initialInputs;
  const start = () => sidebar.logic.initialize();
  await start();
  return {
    ...sidebar,
    view: sidebar.logic.plugins.view,
    start,
    stop: () => sidebar.logic.cleanup(),
    /** The Logic that the owning hook gives the inputs to. */
    inputsOwner: sidebar.logic,
    nextInputs(changes: ViewInputs) {
      inputs = { ...inputs, ...toSidebarInputs(changes) };
      return inputs;
    },
  };
}
