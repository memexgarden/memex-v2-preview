import type { OptionsContextType } from '@/options-script/types'

export type ViewerContentInProcessBridge = {
    context: OptionsContextType
    destroy(): void
}

export function createViewerContentInProcessBridge(params: {
    context: OptionsContextType
}): ViewerContentInProcessBridge {
    return {
        context: params.context,
        destroy: () => undefined,
    }
}
