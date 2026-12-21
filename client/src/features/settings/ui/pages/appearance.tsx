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
import {
    Field,
    FieldLabel,
    FieldDescription,
} from '@/features/core/ui/coss/field'
import { Badge } from '@/features/core/ui/coss/badge'
import type { SettingsPageProps } from './types'
import { Input } from '@/features/core/ui/coss/input'
import { Button } from '@/features/core/ui/coss/button'
import { Switch } from '@/features/core/ui/coss/switch'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT,
    DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT,
} from '@app/common/features/users/types'
export function AppearancePage({
    logic,
    viewLogic,
    viewState,
    settings,
}: {
    settings: SettingsPageProps['settings']
    logic: Pick<
        SettingsPageProps['logic'],
        'setHighlightColor' | 'setDefaultHighlightColor' | 'saveHighlightColor'
    >
    viewLogic: Pick<
        SettingsPageProps['viewLogic'],
        | 'setHideScrollbars'
        | 'setShortDatePattern'
        | 'setLongDatePattern'
        | 'saveDatePatterns'
    >
    viewState: Pick<
        SettingsPageProps['viewState'],
        | 'hideScrollbars'
        | 'saveHideScrollbarsState'
        | 'shortDatePattern'
        | 'longDatePattern'
    >
}) {
    const hideScrollbarsSwitchId = useId()
    const { shortDatePattern, longDatePattern } = viewState
    const highlightColors = Array.isArray(
        settings.highlightColors.config.colors,
    )
        ? settings.highlightColors.config.colors
        : Object.values(
              settings.highlightColors.config.colors as Record<
                  number,
                  {
                      id: string
                      label: string
                      value: string
                  }
              >,
          )
    return (
        <>
            <CardFrame
                render={<section />}
                id="settings-hide-scrollbars"
                tabIndex={-1}
                aria-label="Hide scrollbars"
            >
                <CardFrameHeader
                    render={
                        <label
                            htmlFor={hideScrollbarsSwitchId}
                            aria-label="Hide scrollbars"
                        />
                    }
                    className="cursor-pointer"
                >
                    <CardFrameTitle render={<h2 />}>
                        Hide scrollbars
                    </CardFrameTitle>
                    <CardFrameDescription>
                        Hide scrollbars everywhere. Scrolling still works.
                    </CardFrameDescription>
                    <CardFrameAction>
                        <Switch
                            id={hideScrollbarsSwitchId}
                            checked={viewState.hideScrollbars}
                            disabled={
                                viewState.saveHideScrollbarsState === 'running'
                            }
                            onCheckedChange={viewLogic.setHideScrollbars}
                            aria-label="Hide scrollbars"
                        />
                    </CardFrameAction>
                    {viewState.saveHideScrollbarsState === 'error' && (
                        <CardFrameDescription role="alert">
                            Couldn’t save the scrollbar setting.
                        </CardFrameDescription>
                    )}
                </CardFrameHeader>
            </CardFrame>
            <CardFrame
                render={<section />}
                id="settings-highlight-colors"
                tabIndex={-1}
                aria-label={settings.highlightColors.label}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {settings.highlightColors.label}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {settings.highlightColors.description}
                    </CardFrameDescription>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        {highlightColors.map((color, index) => {
                            const isDefaultColor =
                                String(
                                    settings.highlightColors.localConfig
                                        .defaultColor,
                                ) === color.id
                            return (
                                <Fragment key={color.id}>
                                    {index > 0 && <Separator />}
                                    <div
                                        id={`settings-highlight-color-${color.id}`}
                                        tabIndex={-1}
                                        className="flow-root"
                                    >
                                        <Field className="mx-6 my-4 min-h-12 flex-row items-center justify-between">
                                            <div className="flex flex-col gap-1">
                                                <FieldLabel>
                                                    {color.label}
                                                </FieldLabel>
                                                <FieldDescription>
                                                    {color.value.toUpperCase()}
                                                </FieldDescription>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {isDefaultColor ? (
                                                    <Badge variant="secondary">
                                                        Default
                                                    </Badge>
                                                ) : (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={() => {
                                                            logic.setDefaultHighlightColor(
                                                                color.id,
                                                            )
                                                        }}
                                                    >
                                                        Set default
                                                    </Button>
                                                )}
                                                <Input
                                                    type="color"
                                                    className="w-16 shrink-0"
                                                    value={color.value}
                                                    aria-label={`${color.label} color`}
                                                    onChange={(event) => {
                                                        logic.setHighlightColor(
                                                            color.id,
                                                            event.target.value,
                                                        )
                                                    }}
                                                    onBlur={(event) => {
                                                        void logic.saveHighlightColor(
                                                            color.id,
                                                            event.currentTarget
                                                                .value,
                                                        )
                                                    }}
                                                />
                                            </div>
                                        </Field>
                                    </div>
                                </Fragment>
                            )
                        })}
                    </div>
                </Card>
            </CardFrame>
            <CardFrame
                render={<section />}
                id="settings-date-format"
                tabIndex={-1}
                aria-label={settings.searchResultDateFormat.label}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {settings.searchResultDateFormat.label}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {
                            <>
                                {settings.searchResultDateFormat.description}{' '}
                                Supported tokens: mmm, dd, yyyy. Empty or
                                invalid patterns fall back to the defaults.
                            </>
                        }
                    </CardFrameDescription>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        <Field
                            className={
                                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
                            }
                            data-slot={'setting-row'}
                        >
                            <div className="flex w-full flex-wrap items-center justify-between gap-4">
                                <div className="min-w-0 flex-1">
                                    <h3 className="text-sm font-medium">
                                        {'Under 1 year ago'}
                                    </h3>
                                </div>
                                <div className="flex items-center gap-2">
                                    {
                                        <>
                                            <div
                                                className={cn(
                                                    'flex-1 min-w-0 @min-[32rem]/setting-row:flex-none @min-[32rem]/setting-row:w-50',
                                                    undefined,
                                                )}
                                            >
                                                {
                                                    <>
                                                        <Input
                                                            value={
                                                                shortDatePattern
                                                            }
                                                            placeholder={
                                                                DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT
                                                            }
                                                            onChange={(event) =>
                                                                viewLogic.setShortDatePattern(
                                                                    event.target
                                                                        .value,
                                                                )
                                                            }
                                                            aria-label={
                                                                'Date format under 1 year ago'
                                                            }
                                                            size={'sm'}
                                                        />
                                                    </>
                                                }
                                            </div>
                                            <Button
                                                onClick={() =>
                                                    void viewLogic.saveDatePatterns()
                                                }
                                                variant={'outline'}
                                                size={'sm'}
                                            >
                                                {'Save'}
                                            </Button>
                                        </>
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
                                        {'1 year ago or older'}
                                    </h3>
                                </div>
                                <div className="flex items-center gap-2">
                                    {
                                        <>
                                            <div
                                                className={cn(
                                                    'flex-1 min-w-0 @min-[32rem]/setting-row:flex-none @min-[32rem]/setting-row:w-50',
                                                    undefined,
                                                )}
                                            >
                                                {
                                                    <>
                                                        <Input
                                                            value={
                                                                longDatePattern
                                                            }
                                                            placeholder={
                                                                DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT
                                                            }
                                                            onChange={(event) =>
                                                                viewLogic.setLongDatePattern(
                                                                    event.target
                                                                        .value,
                                                                )
                                                            }
                                                            aria-label={
                                                                'Date format 1 year ago or older'
                                                            }
                                                            size={'sm'}
                                                        />
                                                    </>
                                                }
                                            </div>
                                            <Button
                                                onClick={() =>
                                                    void viewLogic.saveDatePatterns()
                                                }
                                                variant={'outline'}
                                                size={'sm'}
                                            >
                                                {'Save'}
                                            </Button>
                                        </>
                                    }
                                </div>
                            </div>
                        </Field>
                    </div>
                </Card>
            </CardFrame>
        </>
    )
}
