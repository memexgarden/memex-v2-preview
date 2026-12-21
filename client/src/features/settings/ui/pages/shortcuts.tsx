import { Fragment, useId } from 'react'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    Card,
    CardFrame,
    CardFrameHeader,
    CardFrameTitle,
    CardFrameDescription,
    CardFrameAction,
} from '@/features/core/ui/coss/card'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { SettingsPageProps } from './types'
import { Switch } from '@/features/core/ui/coss/switch'
import { KeyboardShortcutInput } from '../keyboard-shortcut-input'
export function ShortcutsPage({ logic, settings }: SettingsPageProps) {
    const shortcutsSwitchId = useId()
    const shortcutsEnabled = settings.shortcuts?.config.enabled ?? false
    return (
        <CardFrame
            render={<section />}
            id="settings-shortcuts"
            tabIndex={-1}
            aria-label={settings.shortcuts.label}
        >
            <CardFrameHeader
                render={
                    <label
                        htmlFor={shortcutsSwitchId}
                        aria-label={settings.shortcuts.label}
                    />
                }
                className="cursor-pointer"
            >
                <CardFrameTitle render={<h2 />}>
                    {settings.shortcuts.label}
                </CardFrameTitle>
                <CardFrameDescription>
                    {settings.shortcuts.description}
                </CardFrameDescription>

                <CardFrameAction className="items-center">
                    {
                        <Switch
                            id={shortcutsSwitchId}
                            checked={shortcutsEnabled}
                            onCheckedChange={(enabled) => {
                                logic.setSettingEnabled(
                                    settings.shortcuts.id,
                                    enabled,
                                )
                            }}
                            aria-label={'Enable keyboard shortcut bindings'}
                        />
                    }
                </CardFrameAction>
            </CardFrameHeader>
            <Card>
                {settings.shortcuts.actions.map((action, index) => (
                    <Fragment key={action.id}>
                        {index > 0 && <Separator />}
                        <div
                            id={`settings-shortcut-${action.id}`}
                            tabIndex={-1}
                            className="flow-root"
                        >
                            <Field
                                className={
                                    '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                                }
                                data-slot={'setting-row'}
                                aria-disabled={!shortcutsEnabled || undefined}
                            >
                                <FieldLabel className="w-full cursor-pointer">
                                    <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0 flex-1">
                                            <h3 className="text-sm font-medium">
                                                {action.label}
                                            </h3>
                                            <div className="text-sm font-normal text-muted-foreground">
                                                {action.description}
                                            </div>
                                            <div className="text-sm font-normal text-muted-foreground">
                                                {action.id === 'createHighlight'
                                                    ? 'Toggle Tooltip with no text selected'
                                                    : undefined}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {
                                                <>
                                                    <KeyboardShortcutInput
                                                        value={[
                                                            action.config
                                                                .shortcut[0],
                                                            action.config
                                                                .shortcut[1],
                                                        ]}
                                                        disabled={
                                                            !shortcutsEnabled
                                                        }
                                                        onSave={(shortcut) =>
                                                            logic.setShortcutActionShortcut(
                                                                action.id,
                                                                shortcut,
                                                            )
                                                        }
                                                        label={action.label}
                                                    />
                                                    <Switch
                                                        checked={
                                                            action.config
                                                                .enabled
                                                        }
                                                        disabled={
                                                            !shortcutsEnabled
                                                        }
                                                        onCheckedChange={(
                                                            enabled,
                                                        ) => {
                                                            void logic.setShortcutActionEnabled(
                                                                action.id,
                                                                enabled,
                                                            )
                                                        }}
                                                        aria-label={`Toggle ${action.label}`}
                                                    />
                                                </>
                                            }
                                        </div>
                                    </div>
                                </FieldLabel>
                            </Field>
                        </div>
                    </Fragment>
                ))}
            </Card>
        </CardFrame>
    )
}
