import { getUIFrontendRuntime } from "@/features/core/live/ui/frontend-app-runtime";
import { UIFrontendAppProvider } from "@/features/core/live/ui/frontend-app-runtime";
import { InPageUiRoot } from "@/features/in-page-ui/ui/root";
import { LinkedInPostTagPickerBridge } from "@/features/linkedin/ui/post-tag-picker-bridge";
import { Sidebar } from "@/features/in-page-ui/ui/sidebar";
import { mountComponent } from "@/features/in-page-ui/ui/shadow-dom-mount";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type {
  ContentScriptUiMountContext,
  MountedInPageUi,
} from "./content-script-ui-types";

export function mountBundledInPageUi(
  context: ContentScriptUiMountContext,
): MountedInPageUi {
  const root = mountComponent(
    context.mount,
    <UIFrontendAppProvider context={context}>
      <InPageUiRoot
        events={context.events}
        globalLogic={context.globalLogic}
        bgModules={context.bgModules}
        services={context.services}
        uiCapabilities={createAppUICapabilities()}
        shadowRoot={context.shadowRoot}
        renderLinkedInPostTagPickerBridge={LinkedInPostTagPickerBridge}
        SidebarComponent={Sidebar}
        onSidebarReady={context.onSidebarReady}
        standbyTrigger={context.standbyTrigger}
        onErrorListenerReady={
          context.services.xVideoSummary?.onErrorListenerReady
        }
      />
    </UIFrontendAppProvider>,
    getUIFrontendRuntime(context).app,
  );

  return {
    dispose: () => {
      root.unmount();
    },
  };
}
