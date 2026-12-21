import {
    useSyncExternalStore,
    type ComponentProps,
    type ReactNode,
} from 'react'
import {
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
} from '@/features/core/ui/browser-device-info'
import { type KeyboardShortcut } from '@app/common/features/users/types'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import { KeyDisplay } from '@/features/core/ui/components/key-display'
import { useUIContext } from '@/ui-scripts/context-provider'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { MicIcon } from '@/features/icons'

export function useAudioRecordingShortcutKeys(): KeyboardShortcut | null {
    const context = useUIContext()
    const settingsState = useLogicState(context.globalLogic.plugins.settings)
    const storedShortcutSettings = settingsState.settings?.shortcuts
    const shortcutSettings = storedShortcutSettings ?? SETTINGS_CONFIG.shortcuts
    const action = shortcutSettings.actions.find(
        (shortcutAction) => shortcutAction.id === 'toggleAudioRecording',
    )
    return shortcutSettings.config.enabled && action?.config.enabled
        ? action.config.shortcut
        : null
}
export function getRecordingActionTooltip(
    label: string,
    shortcutKeys: KeyboardShortcut | null,
    options?: {
        cleanup?: boolean
    },
): ReactNode {
    if (shortcutKeys == null) {
        return label
    }
    return (
        <div
            className={cn('flex flex-col items-center gap-1', undefined)}
            style={undefined}
        >
            <>
                <span>{label}</span>
                <KeyDisplay
                    keys={
                        options?.cleanup
                            ? ['shift', ...shortcutKeys]
                            : shortcutKeys
                    }
                />
            </>
        </div>
    )
}
export const RecordingTrigger = ({
    disabled,
    onStart,
    size = 'sm',
    tooltip = 'Record a voice message',
}: {
    disabled: boolean
    onStart: () => Promise<void>
    size?: ComponentProps<typeof Button>['size']
    tooltip?: string
}) => {
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getDefaultBrowserDeviceInfo,
    )

    const shortcutKeys = useAudioRecordingShortcutKeys()
    return (
        <LazyTooltip
            render={<span />}
            disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
            disableHoverablePopup
            delay={0}
            placement={'top'}
            offset={4}
            content={getRecordingActionTooltip(tooltip, shortcutKeys)}
        >
            <Button
                variant="ghost"
                onClick={() => void onStart()}
                disabled={disabled}
                aria-label={tooltip}
                size={size}
            >
                <MicIcon className="shrink-0" />
            </Button>
        </LazyTooltip>
    )
}
