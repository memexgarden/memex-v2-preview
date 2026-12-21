import {
    DEFAULT_ACTION_RIBBON_ORDER,
    SETTINGS_CONFIG,
    type ActionRibbonItemId,
    type InpageUiConfig,
    type SidebarModeLocalConfig,
    type SidebarTriggerLocalConfig,
    type UserSettings,
} from './types'
import {
    getStoredSettingsRecord,
    type PersistedSettingsConfig,
} from './stored-settings-record'

export function normalizeActionRibbonOrder(
    value: unknown,
): ActionRibbonItemId[] {
    const allowedIds = new Set<ActionRibbonItemId>(DEFAULT_ACTION_RIBBON_ORDER)
    const seenIds = new Set<ActionRibbonItemId>()
    const order: ActionRibbonItemId[] = []

    if (Array.isArray(value)) {
        for (const entry of value) {
            if (
                typeof entry !== 'string' ||
                !allowedIds.has(entry as ActionRibbonItemId) ||
                seenIds.has(entry as ActionRibbonItemId)
            ) {
                continue
            }

            const id = entry as ActionRibbonItemId
            seenIds.add(id)
            order.push(id)
        }
    }

    for (const id of DEFAULT_ACTION_RIBBON_ORDER) {
        if (!seenIds.has(id)) {
            order.push(id)
        }
    }

    return order
}

export function collectInpageUiConfigs(
    storedInpageUi: unknown,
    configs: PersistedSettingsConfig,
): void {
    if (!Array.isArray(storedInpageUi)) {
        return
    }
    for (const itemEntry of storedInpageUi) {
        const item = getStoredSettingsRecord(itemEntry)
        if (typeof item?.id !== 'string') {
            continue
        }

        const config: Record<string, unknown> = {}
        const itemConfig = getStoredSettingsRecord(item.config)
        const itemLocalConfig = getStoredSettingsRecord(item.localConfig)

        if (itemConfig) {
            config.enabled = itemConfig.enabled
            if ('blocklist' in itemConfig) {
                config.blocklist = itemConfig.blocklist
            }
        }

        if (item.id === 'sidebarTrigger' && itemLocalConfig) {
            const localConfig = itemLocalConfig as SidebarTriggerLocalConfig
            config.position = localConfig.position
            config.size = localConfig.size
            config.actionRibbonOrder = normalizeActionRibbonOrder(
                localConfig.actionRibbonOrder,
            )
        }

        if (item.id === 'sidebarMode' && itemLocalConfig) {
            const localConfig = itemLocalConfig as SidebarModeLocalConfig
            config.mode = localConfig.mode
            config.sidebarWidth = localConfig.sidebarWidth
            config.askAiDisplay = localConfig.askAiDisplay
        }

        if (Object.keys(config).length > 0) {
            configs[item.id] = config
        }
    }
}

export function hydrateInpageUiSettings(
    storedConfigs: PersistedSettingsConfig,
): UserSettings['inpageUi'] {
    const inpageUiItems: UserSettings['inpageUi'] = []
    for (const itemDefault of SETTINGS_CONFIG.inpageUi) {
        const storedConfig = storedConfigs[itemDefault.id] as
            | {
                  enabled?: boolean
                  blocklist?: string[]
                  position?: 'top' | 'bottom'
                  size?: 'small' | 'medium' | 'large'
                  actionRibbonOrder?: unknown
                  mode?: 'sideBySide' | 'overlay'
                  sidebarWidth?: number
                  askAiDisplay?: 'floating' | 'sidebar'
              }
            | undefined

        const defaultConfig = itemDefault.config
        const defaultLocalConfig =
            'localConfig' in itemDefault ? itemDefault.localConfig : undefined

        let config: InpageUiConfig | undefined
        if (itemDefault.id === 'sidebarMode') {
            config = undefined
        } else if (defaultConfig) {
            config = {
                enabled: storedConfig?.enabled ?? defaultConfig.enabled,
                blocklist: storedConfig?.blocklist ?? defaultConfig.blocklist,
            }
        }

        let resolvedLocalConfig:
            | SidebarTriggerLocalConfig
            | SidebarModeLocalConfig
            | undefined
        if (defaultLocalConfig) {
            if (itemDefault.id === 'sidebarTrigger') {
                resolvedLocalConfig = {
                    position:
                        storedConfig?.position ??
                        (defaultLocalConfig as SidebarTriggerLocalConfig)
                            .position,
                    size:
                        storedConfig?.size ??
                        (defaultLocalConfig as SidebarTriggerLocalConfig).size,
                    actionRibbonOrder: normalizeActionRibbonOrder(
                        storedConfig?.actionRibbonOrder,
                    ),
                }
            } else if (itemDefault.id === 'sidebarMode') {
                resolvedLocalConfig = {
                    mode:
                        storedConfig?.mode ??
                        (defaultLocalConfig as SidebarModeLocalConfig).mode,
                    sidebarWidth:
                        storedConfig?.sidebarWidth ??
                        (defaultLocalConfig as SidebarModeLocalConfig)
                            .sidebarWidth,
                    askAiDisplay: storedConfig?.askAiDisplay,
                }
            }
        }

        inpageUiItems.push({
            id: itemDefault.id,
            label: itemDefault.label,
            description: itemDefault.description,
            config,
            localConfig: resolvedLocalConfig,
        })
    }

    return inpageUiItems
}
