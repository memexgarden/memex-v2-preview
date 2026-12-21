import { getUIFrontendRuntime } from '@/ui-scripts/frontend-app-runtime'
import type React from 'react'
import { UIFrontendAppProvider } from '@/ui-scripts/frontend-app-runtime'
import { InPageUiRoot } from '@/features/in-page-ui/ui/root'
import { LinkedInPostTagPickerBridge } from '@/features/linkedin/ui/post-tag-picker-bridge'
import { Sidebar } from '@/features/in-page-ui/ui/sidebar'
import { mountComponent } from '@/features/in-page-ui/shadow-dom-mount'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import type {
    ContentScriptUiMountContext,
    MountedInPageUi,
} from './content-script-shared'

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
            />
        </UIFrontendAppProvider>,
        getUIFrontendRuntime(context).app,
    )

    return {
        dispose: () => {
            root.unmount()
        },
    }
}

export const FrontendInPageUiRoot: React.FC<
    React.ComponentProps<typeof InPageUiRoot>
> = (props) => (
    <UIFrontendAppProvider context={props}>
        <InPageUiRoot {...props} />
    </UIFrontendAppProvider>
)
