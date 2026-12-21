import { Fragment } from 'react'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    Card,
    CardFrame,
    CardFrameHeader,
    CardFrameTitle,
    CardFrameDescription,
} from '@/features/core/ui/coss/card'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { SettingsPageProps } from './types'
import { Switch } from '@/features/core/ui/coss/switch'
import { Input } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { PageEntity } from '@app/common/features/page-interactions/types'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from '@/features/core/ui/components/responsive-select'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import type {
    SidebarModeLocalConfig,
    SidebarTriggerLocalConfig,
} from '@app/common/features/users/types'
import { resolveCurrentContentEntity } from '@/features/global-ui-state/ui/base-logic'
import { KeyDisplay } from '@/features/keyboard-shortcuts/ui/key-display'
import { BlocklistRow } from './blocklist-row'
export function InPagePage({
    context,
    logic,
    settings,
    viewLogic,
    viewState,
}: SettingsPageProps) {
    const selectOverlay0 = useResponsiveOverlay({
        kind: 'select',
        isOpen: viewState.openSettingsSelect === 'in-page-0',
        onClose: () => viewLogic.setOpenSettingsSelect(null),
        targetRef: viewState.settingsSelectElements['in-page-0'] ?? null,
    })
    const selectOverlay1 = useResponsiveOverlay({
        kind: 'select',
        isOpen: viewState.openSettingsSelect === 'in-page-1',
        onClose: () => viewLogic.setOpenSettingsSelect(null),
        targetRef: viewState.settingsSelectElements['in-page-1'] ?? null,
    })
    const selectOverlay2 = useResponsiveOverlay({
        kind: 'select',
        isOpen: viewState.openSettingsSelect === 'in-page-2',
        onClose: () => viewLogic.setOpenSettingsSelect(null),
        targetRef: viewState.settingsSelectElements['in-page-2'] ?? null,
    })

    const sidebarTriggerItem = settings.inpageUi.find(
        (item) => item.id === 'sidebarTrigger',
    )
    const sidebarModeItem = settings.inpageUi.find(
        (item) => item.id === 'sidebarMode',
    )
    const highlightTooltipItem = settings.inpageUi.find(
        (item) => item.id === 'highlightTooltip',
    )
    const otherItems = settings.inpageUi.filter(
        (item) => item.id !== 'sidebarTrigger' && item.id !== 'sidebarMode',
    )
    const sidebarTrigger =
        sidebarTriggerItem?.localConfig as SidebarTriggerLocalConfig
    const sidebarMode = sidebarModeItem?.localConfig as SidebarModeLocalConfig
    const createHighlightAction = settings.shortcuts.actions.find(
        (action) => action.id === 'createHighlight',
    )
    const globalState = useLogicState(context.globalLogic)
    const currentContentEntityUrl = (
        resolveCurrentContentEntity(globalState) as PageEntity | undefined
    )?.url
    const isTouchDevice = globalState.deviceInfo?.isTouchDevice === true
    const currentUrl =
        currentContentEntityUrl ??
        (typeof window !== 'undefined' ? window.location.href : undefined)
    const blocklistItems = [
        ...(sidebarTriggerItem?.config
            ? [
                  {
                      id: sidebarTriggerItem.id,
                      label: 'Sidebar',
                      blocklist: sidebarTriggerItem.config.blocklist,
                  },
              ]
            : []),
        {
            id: settings.shortcuts.id,
            label: 'Keyboard Shortcuts',
            blocklist: settings.shortcuts.config.blocklist,
        },
        ...(highlightTooltipItem?.config
            ? [
                  {
                      id: highlightTooltipItem.id,
                      label: 'Highlight Tooltip',
                      blocklist: highlightTooltipItem.config.blocklist,
                  },
              ]
            : []),
    ]
    return (
        <>
            {(sidebarTriggerItem || sidebarModeItem) && (
                <CardFrame
                    render={<section />}
                    id="settings-sidebar"
                    tabIndex={-1}
                    aria-label={'Sidebar'}
                >
                    <CardFrameHeader>
                        <CardFrameTitle render={<h2 />}>
                            {'Sidebar'}
                        </CardFrameTitle>
                        <CardFrameDescription>
                            {'Configure how the sidebar appears and behaves.'}
                        </CardFrameDescription>
                    </CardFrameHeader>
                    <Card>
                        <Field
                            className={
                                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                            }
                            data-slot={'setting-row'}
                        >
                            <FieldLabel className="w-full cursor-pointer">
                                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-sm font-medium">
                                            {'Show sidebar trigger'}
                                        </h3>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {
                                            <Switch
                                                checked={
                                                    sidebarTriggerItem?.config
                                                        ?.enabled ?? false
                                                }
                                                disabled={
                                                    !sidebarTriggerItem?.config
                                                }
                                                onCheckedChange={(enabled) =>
                                                    logic.setConfiguredSettingEnabled(
                                                        sidebarTriggerItem,
                                                        enabled,
                                                    )
                                                }
                                                aria-label={'Toggle sidebar'}
                                            />
                                        }
                                    </div>
                                </div>
                            </FieldLabel>
                        </Field>
                        {sidebarTrigger && (
                            <>
                                <Separator />
                                <Field
                                    className={
                                        '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                    }
                                    data-slot={'setting-row'}
                                >
                                    <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0 flex-1">
                                            <h3 className="text-sm font-medium">
                                                {'Trigger position'}
                                            </h3>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {
                                                <div
                                                    className={cn(
                                                        'w-full min-w-0 @min-[32rem]/setting-row:w-58',
                                                        undefined,
                                                    )}
                                                >
                                                    {
                                                        <>
                                                            <Select
                                                                {...selectOverlay0.rootProps}
                                                                {...selectOverlay0.modalProps}
                                                                items={[
                                                                    {
                                                                        label: 'Top',
                                                                        value: 'top',
                                                                    },
                                                                    {
                                                                        label: 'Bottom',
                                                                        value: 'bottom',
                                                                    },
                                                                ]}
                                                                value={
                                                                    sidebarTrigger.position
                                                                }
                                                                onOpenChange={(
                                                                    open,
                                                                    details,
                                                                ) =>
                                                                    viewLogic.handleSettingsSelectOpenChange(
                                                                        'in-page-0',
                                                                        open,
                                                                        details,
                                                                        selectOverlay0.rootProps,
                                                                    )
                                                                }
                                                                onValueChange={
                                                                    logic.selectSidebarTriggerPosition
                                                                }
                                                            >
                                                                <SelectTrigger
                                                                    aria-label={
                                                                        'Sidebar position'
                                                                    }
                                                                    ref={viewLogic.getSettingsSelectElementRef(
                                                                        'in-page-0',
                                                                    )}
                                                                >
                                                                    <SelectValue />
                                                                </SelectTrigger>
                                                                <SelectPopup
                                                                    {...selectOverlay0.positionProps}
                                                                    portalProps={
                                                                        selectOverlay0.portalProps
                                                                    }
                                                                    {...selectOverlay0.popupProps}
                                                                    {...selectOverlay0.focusProps}
                                                                    alignItemWithTrigger={
                                                                        false
                                                                    }
                                                                >
                                                                    {[
                                                                        {
                                                                            label: 'Top',
                                                                            value: 'top',
                                                                        },
                                                                        {
                                                                            label: 'Bottom',
                                                                            value: 'bottom',
                                                                        },
                                                                    ].map(
                                                                        (
                                                                            option,
                                                                        ) => (
                                                                            <SelectItem
                                                                                key={
                                                                                    option.value
                                                                                }
                                                                                value={
                                                                                    option.value
                                                                                }
                                                                            >
                                                                                {
                                                                                    option.label
                                                                                }
                                                                            </SelectItem>
                                                                        ),
                                                                    )}
                                                                </SelectPopup>
                                                            </Select>
                                                        </>
                                                    }
                                                </div>
                                            }
                                        </div>
                                    </div>
                                </Field>
                                <Separator />
                                <Field
                                    className={
                                        '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                    }
                                    data-slot={'setting-row'}
                                >
                                    <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0 flex-1">
                                            <h3 className="text-sm font-medium">
                                                {'Trigger size'}
                                            </h3>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {
                                                <div
                                                    className={cn(
                                                        'w-full min-w-0 @min-[32rem]/setting-row:w-58',
                                                        undefined,
                                                    )}
                                                >
                                                    {
                                                        <>
                                                            <Select
                                                                {...selectOverlay1.rootProps}
                                                                {...selectOverlay1.modalProps}
                                                                items={[
                                                                    {
                                                                        label: 'Small',
                                                                        value: 'small',
                                                                    },
                                                                    {
                                                                        label: 'Medium',
                                                                        value: 'medium',
                                                                    },
                                                                    {
                                                                        label: 'Large',
                                                                        value: 'large',
                                                                    },
                                                                ]}
                                                                value={
                                                                    sidebarTrigger.size ??
                                                                    'medium'
                                                                }
                                                                onOpenChange={(
                                                                    open,
                                                                    details,
                                                                ) =>
                                                                    viewLogic.handleSettingsSelectOpenChange(
                                                                        'in-page-1',
                                                                        open,
                                                                        details,
                                                                        selectOverlay1.rootProps,
                                                                    )
                                                                }
                                                                onValueChange={
                                                                    logic.selectSidebarTriggerSize
                                                                }
                                                            >
                                                                <SelectTrigger
                                                                    aria-label={
                                                                        'Sidebar size'
                                                                    }
                                                                    ref={viewLogic.getSettingsSelectElementRef(
                                                                        'in-page-1',
                                                                    )}
                                                                >
                                                                    <SelectValue />
                                                                </SelectTrigger>
                                                                <SelectPopup
                                                                    {...selectOverlay1.positionProps}
                                                                    portalProps={
                                                                        selectOverlay1.portalProps
                                                                    }
                                                                    {...selectOverlay1.popupProps}
                                                                    {...selectOverlay1.focusProps}
                                                                    alignItemWithTrigger={
                                                                        false
                                                                    }
                                                                >
                                                                    {[
                                                                        {
                                                                            label: 'Small',
                                                                            value: 'small',
                                                                        },
                                                                        {
                                                                            label: 'Medium',
                                                                            value: 'medium',
                                                                        },
                                                                        {
                                                                            label: 'Large',
                                                                            value: 'large',
                                                                        },
                                                                    ].map(
                                                                        (
                                                                            option,
                                                                        ) => (
                                                                            <SelectItem
                                                                                key={
                                                                                    option.value
                                                                                }
                                                                                value={
                                                                                    option.value
                                                                                }
                                                                            >
                                                                                {
                                                                                    option.label
                                                                                }
                                                                            </SelectItem>
                                                                        ),
                                                                    )}
                                                                </SelectPopup>
                                                            </Select>
                                                        </>
                                                    }
                                                </div>
                                            }
                                        </div>
                                    </div>
                                </Field>
                            </>
                        )}
                        {sidebarMode && (
                            <>
                                <Separator />
                                <Field
                                    className={
                                        '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                    }
                                    data-slot={'setting-row'}
                                >
                                    <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0 flex-1">
                                            <h3 className="text-sm font-medium">
                                                {'Sidebar mode'}
                                            </h3>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {
                                                <div
                                                    className={cn(
                                                        'w-full min-w-0 @min-[32rem]/setting-row:w-58',
                                                        undefined,
                                                    )}
                                                >
                                                    {
                                                        <>
                                                            <Select
                                                                {...selectOverlay2.rootProps}
                                                                {...selectOverlay2.modalProps}
                                                                items={[
                                                                    {
                                                                        label: 'Overlay',
                                                                        value: 'overlay',
                                                                    },
                                                                    {
                                                                        label: 'Side-by-side',
                                                                        value: 'sideBySide',
                                                                    },
                                                                ]}
                                                                value={
                                                                    sidebarMode.mode ??
                                                                    'overlay'
                                                                }
                                                                onOpenChange={(
                                                                    open,
                                                                    details,
                                                                ) =>
                                                                    viewLogic.handleSettingsSelectOpenChange(
                                                                        'in-page-2',
                                                                        open,
                                                                        details,
                                                                        selectOverlay2.rootProps,
                                                                    )
                                                                }
                                                                onValueChange={
                                                                    logic.selectSidebarMode
                                                                }
                                                            >
                                                                <SelectTrigger
                                                                    aria-label={
                                                                        'Sidebar mode'
                                                                    }
                                                                    ref={viewLogic.getSettingsSelectElementRef(
                                                                        'in-page-2',
                                                                    )}
                                                                >
                                                                    <SelectValue />
                                                                </SelectTrigger>
                                                                <SelectPopup
                                                                    {...selectOverlay2.positionProps}
                                                                    portalProps={
                                                                        selectOverlay2.portalProps
                                                                    }
                                                                    {...selectOverlay2.popupProps}
                                                                    {...selectOverlay2.focusProps}
                                                                    alignItemWithTrigger={
                                                                        false
                                                                    }
                                                                >
                                                                    {[
                                                                        {
                                                                            label: 'Overlay',
                                                                            value: 'overlay',
                                                                        },
                                                                        {
                                                                            label: 'Side-by-side',
                                                                            value: 'sideBySide',
                                                                        },
                                                                    ].map(
                                                                        (
                                                                            option,
                                                                        ) => (
                                                                            <SelectItem
                                                                                key={
                                                                                    option.value
                                                                                }
                                                                                value={
                                                                                    option.value
                                                                                }
                                                                            >
                                                                                {
                                                                                    option.label
                                                                                }
                                                                            </SelectItem>
                                                                        ),
                                                                    )}
                                                                </SelectPopup>
                                                            </Select>
                                                        </>
                                                    }
                                                </div>
                                            }
                                        </div>
                                    </div>
                                </Field>
                                <Separator />
                                <Field
                                    className={
                                        '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                    }
                                    data-slot={'setting-row'}
                                >
                                    <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0 flex-1">
                                            <h3 className="text-sm font-medium">
                                                {'Sidebar width'}
                                            </h3>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {
                                                <div
                                                    className={cn(
                                                        'w-full min-w-0 @min-[32rem]/setting-row:w-58',
                                                        undefined,
                                                    )}
                                                >
                                                    {
                                                        <>
                                                            <Input
                                                                type={'number'}
                                                                value={String(
                                                                    sidebarMode.sidebarWidth,
                                                                )}
                                                                className={cn(
                                                                    'flex-1 min-w-0',
                                                                    undefined,
                                                                )}
                                                                onChange={(
                                                                    event,
                                                                ) =>
                                                                    logic.setSidebarWidthFromInput(
                                                                        event
                                                                            .target
                                                                            .value,
                                                                    )
                                                                }
                                                                ref={undefined}
                                                                aria-label={
                                                                    'Sidebar width'
                                                                }
                                                                size={'sm'}
                                                            />
                                                        </>
                                                    }
                                                </div>
                                            }
                                        </div>
                                    </div>
                                </Field>
                            </>
                        )}
                    </Card>
                </CardFrame>
            )}
            {otherItems.length > 0 && (
                <CardFrame render={<section />} aria-label={'In-page controls'}>
                    <CardFrameHeader>
                        <CardFrameTitle render={<h2 />}>
                            {'In-page controls'}
                        </CardFrameTitle>
                    </CardFrameHeader>
                    <Card>
                        {otherItems.map((item, index) => (
                            <Fragment key={item.id}>
                                {index > 0 && <Separator />}
                                <div
                                    id={`settings-inpage-${item.id}`}
                                    tabIndex={-1}
                                    className="flow-root"
                                >
                                    <Field
                                        className={
                                            '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                        }
                                        data-slot={'setting-row'}
                                    >
                                        <FieldLabel className="w-full cursor-pointer">
                                            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                                <div className="min-w-0 flex-1">
                                                    <h3 className="text-sm font-medium">
                                                        {item.label}
                                                    </h3>
                                                    <div className="text-sm font-normal text-muted-foreground">
                                                        {item.description}
                                                    </div>
                                                    <div className="text-sm font-normal text-muted-foreground">
                                                        {item.id ===
                                                            'highlightTooltip' &&
                                                        createHighlightAction ? (
                                                            <div
                                                                className={cn(
                                                                    'inline-flex items-center gap-2',
                                                                    undefined,
                                                                )}
                                                            >
                                                                {
                                                                    <>
                                                                        <span>
                                                                            Toggle
                                                                            with
                                                                            no
                                                                            text
                                                                            selected
                                                                        </span>
                                                                        <KeyDisplay
                                                                            keys={
                                                                                createHighlightAction
                                                                                    .config
                                                                                    .shortcut
                                                                            }
                                                                        />
                                                                    </>
                                                                }
                                                            </div>
                                                        ) : undefined}
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    {item.config ? (
                                                        <Switch
                                                            checked={
                                                                item.config
                                                                    .enabled
                                                            }
                                                            onCheckedChange={(
                                                                enabled,
                                                            ) => {
                                                                logic.setSettingEnabled(
                                                                    item.id,
                                                                    enabled,
                                                                )
                                                            }}
                                                            aria-label={`Toggle ${item.label}`}
                                                        />
                                                    ) : undefined}
                                                </div>
                                            </div>
                                        </FieldLabel>
                                    </Field>
                                </div>
                            </Fragment>
                        ))}
                    </Card>
                </CardFrame>
            )}
            <CardFrame
                render={<section />}
                id="settings-blocklist"
                tabIndex={-1}
                aria-label={'Blocklist'}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {'Blocklist'}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {'Manage blocked websites.'}
                    </CardFrameDescription>
                </CardFrameHeader>
                <Card>
                    {blocklistItems.map((item, index) => (
                        <Fragment key={item.id}>
                            {index > 0 && <Separator />}
                            <BlocklistRow
                                label={item.label}
                                initialValue={item.blocklist}
                                currentUrl={currentUrl}
                                shouldAlwaysShowQuickAddButtons={isTouchDevice}
                                onSave={(value) => {
                                    void logic.saveBlocklist(item.id, value)
                                }}
                            />
                        </Fragment>
                    ))}
                </Card>
            </CardFrame>
        </>
    )
}
