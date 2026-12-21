import type { FC, PointerEvent, ReactNode } from 'react'
import {
    DragMode,
    FrameRect,
    PageFrameSize,
    HighlightAnimatorLogic,
} from './logic'
import {
    COLOR_OPTIONS,
    ExportButton,
    LayerModeButton,
    StyleButton,
    TEXT_COLOR_OPTIONS,
} from './controls'

import { Slider } from '@/features/core/ui/coss/slider'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Empty } from '@/features/core/ui/coss/empty'
import { Button } from '@/features/core/ui/coss/button'
import { Input } from '@/features/core/ui/coss/input'
import { EmptyTitle } from '@/features/core/ui/coss/empty'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { HighlightColorPicker } from '@/features/in-page-ui/ui/highlighting-tooltip/highlight-color-picker'
import { useLogic } from '@/features/core/logic/use-logic'
import { createAppRuntimeConfig } from '@/services/shared/runtime-config'
import { HighlightProxyService } from '../services/highlight-proxy'
import {
    GlobeIcon,
    HandIcon,
    HighlighterIcon,
    MaximizeIcon,
    SmartphoneIcon,
} from '@/features/icons'

const highlightProxyService = new HighlightProxyService(globalThis.fetch)
const CUSTOM_COLOR_ID = 99
const CUSTOM_TEXT_COLOR_ID = 199
export const HighlightAnimatorTool: FC = () => {
    const websiteInputs1: ConstructorParameters<
        typeof HighlightAnimatorLogic
    >[0]['initialInputs'] = {
        proxy: highlightProxyService,
        publicOrigin: createAppRuntimeConfig().publicOrigin,
    }
    const { logic, state } = useLogic({
        LogicClass: HighlightAnimatorLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    const { surfaceRef, iframeRef } = logic
    const urlFormError = state.urlError ?? state.frameLoadError
    const presetColor = COLOR_OPTIONS.find(
        (option) => option.value.toLowerCase() === state.color.toLowerCase(),
    )
    const colorPickerOptions = presetColor
        ? COLOR_OPTIONS
        : [
              ...COLOR_OPTIONS,
              {
                  id: CUSTOM_COLOR_ID.toString(),
                  label: 'Custom',
                  value: state.color,
              },
          ]
    const selectedColorId = presetColor
        ? Number(presetColor.id)
        : CUSTOM_COLOR_ID
    const presetTextColor = TEXT_COLOR_OPTIONS.find(
        (option) =>
            option.value.toLowerCase() === state.textColor.toLowerCase(),
    )
    const textColorPickerOptions = presetTextColor
        ? TEXT_COLOR_OPTIONS
        : [
              ...TEXT_COLOR_OPTIONS,
              {
                  id: CUSTOM_TEXT_COLOR_ID.toString(),
                  label: 'Custom',
                  value: state.textColor,
              },
          ]
    const selectedTextColorId = presetTextColor
        ? Number(presetTextColor.id)
        : CUSTOM_TEXT_COLOR_ID
    return (
        <main className="min-h-screen bg-background px-4 pb-4 text-foreground md:px-6 md:pb-6">
            {
                <>
                    <header className="mx-auto mt-28 mb-4 flex max-w-360 items-center justify-start gap-4 md:mt-32">
                        {
                            <>
                                <div className="flex items-center gap-2">
                                    {
                                        <>
                                            <HighlighterIcon className="shrink-0" />
                                            <h1 className="font-heading text-xl font-semibold">
                                                {<>Highlight Animator</>}
                                            </h1>
                                        </>
                                    }
                                </div>
                            </>
                        }
                    </header>

                    <div className="mx-auto flex max-w-360 flex-col gap-4 lg:flex-row">
                        {
                            <>
                                <div
                                    className="relative flex min-h-130 min-w-0 flex-col overflow-hidden rounded-2xl border bg-card md:min-h-155 lg:flex-1"
                                    ref={surfaceRef}
                                >
                                    {
                                        <>
                                            {state.loadedUrl &&
                                            state.frameLoadState !== 'error' ? (
                                                <>
                                                    <PageFrame
                                                        size={
                                                            state.pageFrameSize
                                                        }
                                                        onSetMobileSize={
                                                            logic.setMobilePageFrameSize
                                                        }
                                                        onStartResize={
                                                            logic.startPageFrameResize
                                                        }
                                                        onResize={
                                                            logic.updatePageFrameResize
                                                        }
                                                        onStopResize={
                                                            logic.stopPageFrameResize
                                                        }
                                                    >
                                                        {logic.getProxyFrameSrcDoc(
                                                            state,
                                                        ) ? (
                                                            <iframe
                                                                key={logic.getProxyFrameUrl(
                                                                    state,
                                                                )}
                                                                srcDoc={
                                                                    logic.getProxyFrameSrcDoc(
                                                                        state,
                                                                    ) ??
                                                                    undefined
                                                                }
                                                                sandbox={
                                                                    'allow-same-origin allow-forms allow-popups'
                                                                }
                                                                title={
                                                                    'Website preview'
                                                                }
                                                                onLoad={
                                                                    logic.onFrameLoad
                                                                }
                                                                className="size-full"
                                                                ref={iframeRef}
                                                            />
                                                        ) : (
                                                            <div className="grid size-full min-h-70 place-items-center p-4">
                                                                <p className="text-sm text-muted-foreground">
                                                                    {state.frameLoadState ===
                                                                    'running'
                                                                        ? 'Loading page through reader proxy...'
                                                                        : 'Preparing website frame...'}
                                                                </p>
                                                            </div>
                                                        )}
                                                    </PageFrame>
                                                    {logic.getProxyFrameSrcDoc(
                                                        state,
                                                    ) ? (
                                                        <CropFrame
                                                            frame={state.frame}
                                                            isReady={
                                                                state.isFrameLoaded
                                                            }
                                                            onStartDrag={
                                                                logic.startFrameDrag
                                                            }
                                                            onMove={
                                                                logic.updateFrameDrag
                                                            }
                                                            onStopDrag={
                                                                logic.stopFrameDrag
                                                            }
                                                        />
                                                    ) : null}
                                                </>
                                            ) : (
                                                <Empty>
                                                    {
                                                        <>
                                                            <GlobeIcon
                                                                size={32}
                                                                className="shrink-0"
                                                            />
                                                            <EmptyTitle>
                                                                {
                                                                    <>
                                                                        Load a
                                                                        website
                                                                        to start
                                                                    </>
                                                                }
                                                            </EmptyTitle>
                                                            <form
                                                                onSubmit={
                                                                    logic.loadUrl
                                                                }
                                                                className="flex w-full max-w-140 gap-2"
                                                            >
                                                                {
                                                                    <>
                                                                        <Input
                                                                            value={
                                                                                state.urlInput
                                                                            }
                                                                            placeholder={
                                                                                'Paste website URL...'
                                                                            }
                                                                            className="min-w-0 flex-1"
                                                                            onChange={(
                                                                                event,
                                                                            ) =>
                                                                                logic.setUrlInput(
                                                                                    event
                                                                                        .target
                                                                                        .value,
                                                                                )
                                                                            }
                                                                            aria-label={
                                                                                'Website URL'
                                                                            }
                                                                            render={
                                                                                <input inputMode="url" />
                                                                            }
                                                                        />
                                                                        <Button
                                                                            type="submit"
                                                                            variant={
                                                                                'default'
                                                                            }
                                                                            size={
                                                                                'default'
                                                                            }
                                                                        >
                                                                            <GlobeIcon className="shrink-0" />
                                                                            {
                                                                                'Load'
                                                                            }
                                                                        </Button>
                                                                    </>
                                                                }
                                                            </form>
                                                            {urlFormError && (
                                                                <Alert variant="error">
                                                                    <AlertDescription>
                                                                        {
                                                                            urlFormError
                                                                        }
                                                                    </AlertDescription>
                                                                </Alert>
                                                            )}
                                                        </>
                                                    }
                                                </Empty>
                                            )}
                                        </>
                                    }
                                </div>

                                <aside className="flex min-h-0 flex-col gap-3 lg:w-90 lg:shrink-0">
                                    {
                                        <>
                                            <Card render={<section />}>
                                                <CardPanel>
                                                    <div className="flex flex-col gap-3">
                                                        <h2 className="text-sm font-semibold">
                                                            {
                                                                <>
                                                                    1. Select
                                                                    visible
                                                                    frame
                                                                </>
                                                            }
                                                        </h2>
                                                        <p className="text-sm text-muted-foreground">
                                                            {
                                                                <>
                                                                    Drag the
                                                                    export
                                                                    frame, or
                                                                    resize the
                                                                    page frame
                                                                    for
                                                                    alignment.
                                                                </>
                                                            }
                                                        </p>
                                                    </div>
                                                </CardPanel>
                                            </Card>

                                            <Card render={<section />}>
                                                <CardPanel>
                                                    <div className="flex flex-col gap-3">
                                                        <h2 className="text-sm font-semibold">
                                                            {
                                                                <>
                                                                    2. Select
                                                                    text
                                                                </>
                                                            }
                                                        </h2>
                                                        <p className="text-sm text-muted-foreground">
                                                            {
                                                                <>
                                                                    Select text
                                                                    directly in
                                                                    the page.
                                                                    Preview and
                                                                    export use
                                                                    the current
                                                                    iframe
                                                                    selection.
                                                                </>
                                                            }
                                                        </p>
                                                    </div>
                                                </CardPanel>
                                            </Card>

                                            <Card render={<section />}>
                                                <CardPanel>
                                                    <div className="flex flex-col gap-3">
                                                        <h2 className="text-sm font-semibold">
                                                            {
                                                                <>
                                                                    3. Select
                                                                    animation
                                                                    style
                                                                </>
                                                            }
                                                        </h2>
                                                        <div className="flex flex-col gap-2">
                                                            {
                                                                <>
                                                                    <span className="text-xs font-semibold text-muted-foreground">
                                                                        {
                                                                            <>
                                                                                Marker
                                                                                color
                                                                            </>
                                                                        }
                                                                    </span>
                                                                    <div className="flex items-center gap-2">
                                                                        {
                                                                            <>
                                                                                <HighlightColorPicker
                                                                                    colors={
                                                                                        colorPickerOptions
                                                                                    }
                                                                                    selectedColorId={
                                                                                        selectedColorId
                                                                                    }
                                                                                    isOpen={
                                                                                        state.isColorPickerOpen
                                                                                    }
                                                                                    onToggle={() =>
                                                                                        logic.setIsColorPickerOpen(
                                                                                            !state.isColorPickerOpen,
                                                                                        )
                                                                                    }
                                                                                    onClose={() =>
                                                                                        logic.setIsColorPickerOpen(
                                                                                            false,
                                                                                        )
                                                                                    }
                                                                                    onSelectColor={(
                                                                                        colorId,
                                                                                    ) =>
                                                                                        logic.selectColorOption(
                                                                                            colorId,
                                                                                            colorPickerOptions,
                                                                                        )
                                                                                    }
                                                                                    overlayId="highlight-animator-color-picker"
                                                                                    placement="bottom-start"
                                                                                    ariaLabel="Open highlight colors"
                                                                                    swatchSizePx={
                                                                                        16
                                                                                    }
                                                                                />
                                                                                <Input
                                                                                    type={
                                                                                        'color'
                                                                                    }
                                                                                    value={
                                                                                        state.color
                                                                                    }
                                                                                    className="w-12 shrink-0"
                                                                                    onChange={(
                                                                                        event,
                                                                                    ) =>
                                                                                        logic.setColor(
                                                                                            event
                                                                                                .target
                                                                                                .value,
                                                                                        )
                                                                                    }
                                                                                    aria-label={
                                                                                        'Pick custom highlight color'
                                                                                    }
                                                                                />
                                                                                <Input
                                                                                    value={
                                                                                        state.colorHexInput
                                                                                    }
                                                                                    placeholder={
                                                                                        '#f7d84a'
                                                                                    }
                                                                                    className="flex-1 min-w-0"
                                                                                    onChange={(
                                                                                        event,
                                                                                    ) =>
                                                                                        logic.setColorHexInput(
                                                                                            event
                                                                                                .target
                                                                                                .value,
                                                                                        )
                                                                                    }
                                                                                    aria-label={
                                                                                        'Custom highlight hex color'
                                                                                    }
                                                                                    aria-invalid={
                                                                                        (logic.getColorHexError(
                                                                                            state.colorHexInput,
                                                                                        )
                                                                                            ? 'error'
                                                                                            : undefined) ===
                                                                                        'error'
                                                                                    }
                                                                                    size={
                                                                                        'sm'
                                                                                    }
                                                                                />
                                                                            </>
                                                                        }
                                                                    </div>
                                                                    {logic.getColorHexError(
                                                                        state.colorHexInput,
                                                                    ) ? (
                                                                        <Alert
                                                                            variant={
                                                                                'error'
                                                                            }
                                                                            role={
                                                                                'alert'
                                                                            }
                                                                        >
                                                                            {
                                                                                <>
                                                                                    {logic.getColorHexError(
                                                                                        state.colorHexInput,
                                                                                    )}
                                                                                </>
                                                                            }
                                                                        </Alert>
                                                                    ) : null}
                                                                    {state.style ===
                                                                    'cursor-select' ? (
                                                                        <>
                                                                            <span className="text-xs font-semibold text-muted-foreground">
                                                                                {
                                                                                    <>
                                                                                        Text
                                                                                        color
                                                                                    </>
                                                                                }
                                                                            </span>
                                                                            <div className="flex items-center gap-2">
                                                                                {
                                                                                    <>
                                                                                        <HighlightColorPicker
                                                                                            colors={
                                                                                                textColorPickerOptions
                                                                                            }
                                                                                            selectedColorId={
                                                                                                selectedTextColorId
                                                                                            }
                                                                                            isOpen={
                                                                                                state.isTextColorPickerOpen
                                                                                            }
                                                                                            onToggle={() =>
                                                                                                logic.setIsTextColorPickerOpen(
                                                                                                    !logic.isTextColorPickerOpen,
                                                                                                )
                                                                                            }
                                                                                            onClose={() =>
                                                                                                logic.setIsTextColorPickerOpen(
                                                                                                    false,
                                                                                                )
                                                                                            }
                                                                                            onSelectColor={(
                                                                                                colorId,
                                                                                            ) =>
                                                                                                logic.selectTextColorOption(
                                                                                                    colorId,
                                                                                                    textColorPickerOptions,
                                                                                                )
                                                                                            }
                                                                                            overlayId="highlight-animator-text-color-picker"
                                                                                            placement="bottom-start"
                                                                                            ariaLabel="Open marked text colors"
                                                                                            swatchSizePx={
                                                                                                16
                                                                                            }
                                                                                        />
                                                                                        <Input
                                                                                            type={
                                                                                                'color'
                                                                                            }
                                                                                            value={
                                                                                                state.textColor
                                                                                            }
                                                                                            className="w-12 shrink-0"
                                                                                            onChange={(
                                                                                                event,
                                                                                            ) =>
                                                                                                logic.setTextColor(
                                                                                                    event
                                                                                                        .target
                                                                                                        .value,
                                                                                                )
                                                                                            }
                                                                                            aria-label={
                                                                                                'Pick marked text color'
                                                                                            }
                                                                                        />
                                                                                        <Input
                                                                                            value={
                                                                                                state.textColorHexInput
                                                                                            }
                                                                                            placeholder={
                                                                                                '#111827'
                                                                                            }
                                                                                            className="flex-1 min-w-0"
                                                                                            onChange={(
                                                                                                event,
                                                                                            ) =>
                                                                                                logic.setTextColorHexInput(
                                                                                                    event
                                                                                                        .target
                                                                                                        .value,
                                                                                                )
                                                                                            }
                                                                                            aria-label={
                                                                                                'Custom marked text hex color'
                                                                                            }
                                                                                            aria-invalid={
                                                                                                (logic.getTextColorHexError(
                                                                                                    state.textColorHexInput,
                                                                                                )
                                                                                                    ? 'error'
                                                                                                    : undefined) ===
                                                                                                'error'
                                                                                            }
                                                                                            size={
                                                                                                'sm'
                                                                                            }
                                                                                        />
                                                                                    </>
                                                                                }
                                                                            </div>
                                                                            {logic.getTextColorHexError(
                                                                                state.textColorHexInput,
                                                                            ) ? (
                                                                                <Alert
                                                                                    variant={
                                                                                        'error'
                                                                                    }
                                                                                    role={
                                                                                        'alert'
                                                                                    }
                                                                                >
                                                                                    {
                                                                                        <>
                                                                                            {logic.getTextColorHexError(
                                                                                                state.textColorHexInput,
                                                                                            )}
                                                                                        </>
                                                                                    }
                                                                                </Alert>
                                                                            ) : null}
                                                                        </>
                                                                    ) : null}
                                                                </>
                                                            }
                                                        </div>
                                                        <div className="grid grid-cols-2 gap-2">
                                                            {
                                                                <>
                                                                    {logic.animationStyles.map(
                                                                        (
                                                                            option,
                                                                        ) => (
                                                                            <StyleButton
                                                                                key={
                                                                                    option.id
                                                                                }
                                                                                option={
                                                                                    option
                                                                                }
                                                                                selectedStyle={
                                                                                    state.style
                                                                                }
                                                                                onSelect={
                                                                                    logic.setStyle
                                                                                }
                                                                            />
                                                                        ),
                                                                    )}
                                                                </>
                                                            }
                                                        </div>
                                                        <div className="flex flex-col gap-2">
                                                            {
                                                                <>
                                                                    <span className="text-xs font-semibold text-muted-foreground">
                                                                        {
                                                                            <>
                                                                                Markup
                                                                                layer
                                                                            </>
                                                                        }
                                                                    </span>
                                                                    <div className="grid grid-cols-2 gap-2">
                                                                        {
                                                                            <>
                                                                                {logic.markupLayerModes.map(
                                                                                    (
                                                                                        option,
                                                                                    ) => (
                                                                                        <LayerModeButton
                                                                                            key={
                                                                                                option.id
                                                                                            }
                                                                                            option={
                                                                                                option
                                                                                            }
                                                                                            selectedMode={
                                                                                                state.markupLayerMode
                                                                                            }
                                                                                            onSelect={
                                                                                                logic.setMarkupLayerMode
                                                                                            }
                                                                                        />
                                                                                    ),
                                                                                )}
                                                                            </>
                                                                        }
                                                                    </div>
                                                                </>
                                                            }
                                                        </div>
                                                        <div className="flex flex-col gap-2">
                                                            {
                                                                <>
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        {
                                                                            <>
                                                                                <span className="text-xs font-semibold text-muted-foreground">
                                                                                    {
                                                                                        <>
                                                                                            Speed
                                                                                        </>
                                                                                    }
                                                                                </span>
                                                                                <span className="text-xs font-semibold text-foreground">
                                                                                    {
                                                                                        <>
                                                                                            {logic.getSpeedLabel(
                                                                                                state.speedDurationMs,
                                                                                            )}
                                                                                        </>
                                                                                    }
                                                                                </span>
                                                                            </>
                                                                        }
                                                                    </div>
                                                                    <Slider
                                                                        getAriaLabel={() =>
                                                                            'Animation speed'
                                                                        }
                                                                        min={0}
                                                                        max={
                                                                            100
                                                                        }
                                                                        step={1}
                                                                        value={logic.getSpeedSliderValue(
                                                                            state.speedDurationMs,
                                                                        )}
                                                                        onValueChange={(
                                                                            value,
                                                                        ) =>
                                                                            logic.setSpeedFromSliderValue(
                                                                                Number(
                                                                                    value,
                                                                                ),
                                                                            )
                                                                        }
                                                                        className="w-full"
                                                                    />
                                                                    <div className="flex justify-between text-xs text-muted-foreground">
                                                                        {
                                                                            <>
                                                                                <span>
                                                                                    Slower
                                                                                </span>
                                                                                <span>
                                                                                    Faster
                                                                                </span>
                                                                            </>
                                                                        }
                                                                    </div>
                                                                </>
                                                            }
                                                        </div>
                                                    </div>
                                                </CardPanel>
                                            </Card>

                                            <Card render={<section />}>
                                                <CardPanel>
                                                    <div className="flex flex-col gap-3">
                                                        <h2 className="text-sm font-semibold">
                                                            {<>4. Export</>}
                                                        </h2>
                                                        <div className="grid grid-cols-2 gap-2">
                                                            {
                                                                <>
                                                                    {logic
                                                                        .getExportOptions(
                                                                            state,
                                                                        )
                                                                        .map(
                                                                            (
                                                                                option,
                                                                            ) => (
                                                                                <ExportButton
                                                                                    key={
                                                                                        option.id
                                                                                    }
                                                                                    option={
                                                                                        option
                                                                                    }
                                                                                    isLoading={
                                                                                        state.exportState ===
                                                                                            'running' &&
                                                                                        state.exportFormat ===
                                                                                            option.id
                                                                                    }
                                                                                    isDisabled={
                                                                                        !state.loadedUrl ||
                                                                                        state.exportState ===
                                                                                            'running' ||
                                                                                        !option.isSupported
                                                                                    }
                                                                                    onExport={() =>
                                                                                        logic.exportAnimation(
                                                                                            option.id,
                                                                                        )
                                                                                    }
                                                                                />
                                                                            ),
                                                                        )}
                                                                </>
                                                            }
                                                        </div>
                                                        {state.exportError ? (
                                                            <Alert
                                                                variant={
                                                                    'error'
                                                                }
                                                                role={'alert'}
                                                            >
                                                                {
                                                                    <>
                                                                        {
                                                                            state.exportError
                                                                        }
                                                                    </>
                                                                }
                                                            </Alert>
                                                        ) : null}
                                                    </div>
                                                </CardPanel>
                                            </Card>
                                        </>
                                    }
                                </aside>
                            </>
                        }
                    </div>
                </>
            }
        </main>
    )
}
const PageFrame: FC<{
    children: ReactNode
    size: PageFrameSize
    onSetMobileSize: () => void
    onStartResize: (event: PointerEvent) => void
    onResize: (event: PointerEvent) => void
    onStopResize: (event: PointerEvent) => void
}> = ({
    children,
    onResize,
    onSetMobileSize,
    onStartResize,
    onStopResize,
    size,
}) => (
    <div
        className="absolute top-0 left-0 min-h-70 min-w-80"
        style={{
            width: String(size.width) + '%',
            height: String(size.height) + '%',
        }}
    >
        {
            <>
                {children}
                <Button
                    type={'button'}
                    onClick={(event) => {
                        event.stopPropagation()
                        onSetMobileSize()
                    }}
                    className="pointer-events-auto absolute right-10 bottom-2 z-5 touch-manipulation"
                    aria-label={'Set website page frame to mobile video width'}
                    variant={'secondary'}
                    size="icon-xs"
                >
                    <SmartphoneIcon className="shrink-0" />
                </Button>
                <Button
                    type={'button'}
                    onPointerDown={(event) => {
                        event.stopPropagation()
                        onStartResize(event)
                    }}
                    onPointerMove={onResize}
                    onPointerUp={onStopResize}
                    onPointerCancel={onStopResize}
                    className="pointer-events-auto absolute right-2 bottom-2 z-5 cursor-nwse-resize touch-none"
                    aria-label={'Resize website page frame'}
                    variant={'secondary'}
                    size="icon-xs"
                >
                    <MaximizeIcon className="shrink-0" />
                </Button>
            </>
        }
    </div>
)
const CropFrame: FC<{
    frame: FrameRect
    isReady: boolean
    onStartDrag: (event: PointerEvent, mode: DragMode) => void
    onMove: (event: PointerEvent) => void
    onStopDrag: (event: PointerEvent) => void
}> = ({ frame, isReady, onMove, onStartDrag, onStopDrag }) => (
    <div
        role={'group'}
        aria-label={'Selected export frame'}
        className="pointer-events-none absolute z-4 flex touch-none items-start justify-start"
        style={{
            left: String(frame.x) + '%',
            top: String(frame.y) + '%',
            width: String(frame.width) + '%',
            height: String(frame.height) + '%',
        }}
    >
        {
            <>
                <span className="pointer-events-none absolute -top-8.5 left-2 rounded-sm bg-background px-2 py-1 text-xs font-semibold text-foreground">
                    {<>Export frame</>}
                </span>
                <Button
                    type={'button'}
                    onPointerDown={(event) => {
                        event.stopPropagation()
                        onStartDrag(event, 'move')
                    }}
                    onPointerMove={onMove}
                    onPointerUp={onStopDrag}
                    onPointerCancel={onStopDrag}
                    className="pointer-events-auto absolute -top-4 left-1/2 -translate-x-1/2 cursor-grab touch-none active:cursor-grabbing"
                    aria-label={'Move export frame'}
                    variant={'secondary'}
                    size="icon-xs"
                >
                    <HandIcon className="shrink-0" />
                </Button>
                <Button
                    type={'button'}
                    onPointerDown={(event) => {
                        event.stopPropagation()
                        onStartDrag(event, 'resize')
                    }}
                    onPointerMove={onMove}
                    onPointerUp={onStopDrag}
                    onPointerCancel={onStopDrag}
                    className="pointer-events-auto absolute -right-3 -bottom-3 cursor-nwse-resize touch-none"
                    aria-label={'Resize export frame'}
                    variant={'secondary'}
                    size="icon-xs"
                >
                    <MaximizeIcon className="shrink-0" />
                </Button>
            </>
        }
    </div>
)
export default HighlightAnimatorTool
