import { Alert as SharedAlert } from '@/features/core/ui/coss/alert'

import { Button as SharedButton } from '@/features/core/ui/coss/button'

import { cn } from '@/features/core/ui/coss/lib/utils'
import type { CSSProperties, FC } from 'react'
import Icon from '@/features/icons/icon'
import { useSearchParams } from 'react-router-dom'
import { SEOMeta } from '../../page-head/ui/seo'
import { getWebsiteUrl } from '../../../site-config'
import { useWebsiteDependencies } from '../../../website-dependencies'
import { DevicePresetButton } from './device-preset-button'
import { IosPreviewLogic } from './ios-preview-logic'
import { useLogic } from '@/features/core/logic/use-logic'
import { GlobeIcon } from '@/features/icons'
import {
    DEFAULT_PREVIEW_SCALE,
    IOS_EXPORT_BRIDGE_URL,
    IOS_EXPORT_REQUEST_TIMEOUT_MS,
    PREVIEW_DEVICE_CONFIG,
    previewDeviceSetterKey,
} from './device-presets'

const IPhonePreviewPage: FC = () => {
    const { iosExport } = useWebsiteDependencies()
    const [searchParams] = useSearchParams()
    const runtimeWindow = typeof window === 'undefined' ? undefined : window
    const runtimeDocument =
        typeof document === 'undefined' ? undefined : document

    const websiteInputs1: ConstructorParameters<
        typeof IosPreviewLogic
    >[0]['initialInputs'] = {
        iosExport,
        window: runtimeWindow as Window,
        document: runtimeDocument as Document,
        previewDeviceSetterKey,
        exportEndpoint: IOS_EXPORT_BRIDGE_URL,
        exportTimeoutMs: IOS_EXPORT_REQUEST_TIMEOUT_MS,
        getIframeRenderWidth: (preset) =>
            PREVIEW_DEVICE_CONFIG[preset].iframeBaseWidth,
    }
    const { logic, state } = useLogic({
        LogicClass: IosPreviewLogic,
        deps: {},
        inputs: websiteInputs1,
    })
    const { pageRef, dashboardViewportRef } = logic
    const devicePreset = state.devicePreset

    // The drawn phone uses shares of its own size. Reviewed: RX-05
    const deviceConfig = PREVIEW_DEVICE_CONFIG[devicePreset]
    const iframeRenderWidth = deviceConfig.iframeBaseWidth
    const iframeRenderHeight = Math.round(
        iframeRenderWidth *
            (deviceConfig.iframeBaseHeight / deviceConfig.iframeBaseWidth),
    )
    const isSplitLayout = devicePreset === 'ratio1024x500'
    const isExportMode = searchParams.get('export') === '1'
    const dashboardSrc =
        devicePreset === 'iphone' ? '/dashboard?mobilePreview=1' : '/dashboard'

    const scaleValue = Number.parseFloat(searchParams.get('scale') ?? '')
    const previewScale = isExportMode
        ? 1
        : Number.isFinite(scaleValue)
          ? Math.min(1, Math.max(0.2, scaleValue))
          : DEFAULT_PREVIEW_SCALE

    return (
        <main
            data-export-ready={'1'}
            className={cn(
                'w-screen h-screen overflow-hidden p-8 bg-background flex items-start justify-center',
            )}
        >
            <SEOMeta
                title="Memex iOS Preview"
                description="Internal preview surface for Memex iOS export screenshots."
                canonicalUrl={getWebsiteUrl('/iospreview')}
                robots="noindex, nofollow"
            />
            {!isExportMode && (
                <nav
                    className={cn(
                        'fixed top-4.5 left-4 z-30 flex flex-col gap-2 p-2',
                    )}
                >
                    <p>Switch Device Preview</p>
                    <div className={cn('flex flex-col items-stretch gap-2')}>
                        <DevicePresetButton
                            preset="iphone"
                            label="iPhone"
                            dimensions="1284×2778"
                            cameraClassName="top-0.75 w-2.75 h-0.5"
                            isSelected={devicePreset === 'iphone'}
                            onSelect={logic.setDevicePreset}
                        />
                        <DevicePresetButton
                            preset="ipad"
                            label="iPad"
                            dimensions="2064×2752"
                            cameraClassName="top-1 w-0.75 h-0.75"
                            isSelected={devicePreset === 'ipad'}
                            onSelect={logic.setDevicePreset}
                        />
                        <DevicePresetButton
                            preset="ratio1024x500"
                            label="Android Preview"
                            dimensions="3072×1500"
                            cameraClassName="top-1 w-0.75 h-0.75"
                            isSelected={devicePreset === 'ratio1024x500'}
                            onSelect={logic.setDevicePreset}
                        />
                    </div>
                </nav>
            )}
            {!isExportMode && (
                <div
                    className={cn(
                        'fixed top-4.5 right-4 z-30 flex flex-col items-end gap-1.5',
                    )}
                >
                    <SharedButton
                        onClick={logic.handleDownloadPreview}
                        disabled={state.downloadState === 'running'}
                        size="lg"
                        variant={'default'}
                    >
                        {state.downloadState === 'running'
                            ? 'Exporting...'
                            : 'Download PNGs'}
                    </SharedButton>
                    {state.downloadError && <span>{state.downloadError}</span>}
                    {state.downloadSuccess && (
                        <span className={cn('wrap-normal max-w-90 text-right')}>
                            {`Saved ${state.downloadSuccess.length} PNGs in Downloads: `}
                            {state.downloadSuccess
                                .map((file) => file.path)
                                .join(', ')}
                        </span>
                    )}
                </div>
            )}
            <div
                data-export-canvas-viewport={true}
                className={cn('w-(--width) h-(--height) overflow-hidden')}
                style={
                    {
                        '--width':
                            deviceConfig.previewWidth * previewScale + 'px',
                        '--height':
                            deviceConfig.previewHeight * previewScale + 'px',
                    } as CSSProperties
                }
            >
                <div
                    data-export-scale-layer={true}
                    className={cn(
                        'w-(--width) h-(--height) scale-(--transform-7) origin-top-left',
                    )}
                    style={
                        {
                            '--width': deviceConfig.previewWidth + 'px',
                            '--height': deviceConfig.previewHeight + 'px',
                            '--transform-7': previewScale,
                        } as CSSProperties
                    }
                >
                    <main
                        data-export-frame={true}
                        data-export-device={devicePreset}
                        className={cn(
                            'w-(--width) h-(--height) mx-auto relative overflow-hidden bg-background',
                        )}
                        style={
                            {
                                padding: deviceConfig.pagePadding + 'px',
                                '--width': deviceConfig.previewWidth + 'px',
                                '--height': deviceConfig.previewHeight + 'px',
                            } as CSSProperties
                        }
                    >
                        <div
                            ref={pageRef}
                            className={cn(
                                'w-full h-full relative z-2 flex overflow-hidden',
                                isSplitLayout
                                    ? 'flex-row items-start justify-between pt-4 px-1 pb-0'
                                    : 'flex-col items-center justify-start p-0',
                            )}
                            style={{ gap: isSplitLayout ? '34px' : 0 }}
                        >
                            <div
                                className={cn('w-(--width) z-2 px-1')}
                                style={
                                    {
                                        '--width': isSplitLayout
                                            ? 'calc(50% - 17px)'
                                            : '100%',
                                    } as CSSProperties
                                }
                            >
                                <header
                                    className={cn(
                                        'w-full max-w-(--maxwidth) flex flex-col text-foreground z-3 relative m-(--margin) pt-2',
                                        isSplitLayout
                                            ? 'items-start'
                                            : 'items-center',
                                    )}
                                    style={
                                        {
                                            '--maxwidth':
                                                deviceConfig.headerMaxWidth +
                                                'px',
                                            '--margin': isSplitLayout
                                                ? `${deviceConfig.headerMarginTop}px 0 20px`
                                                : `${deviceConfig.headerMarginTop}px auto 20px`,
                                        } as CSSProperties
                                    }
                                >
                                    <h2
                                        className={cn(
                                            'wrap-normal m-0 w-full',
                                            isSplitLayout
                                                ? 'self-start'
                                                : 'self-center',
                                        )}
                                    >
                                        Capture Everything
                                        <br />
                                        <span className={cn('', undefined)}>
                                            on the Fly
                                        </span>
                                    </h2>
                                    <p>
                                        Save, Search and annotate the most
                                        valuable things you find.
                                    </p>
                                    <div
                                        className={cn(
                                            'flex items-center max-w-full mt-10',
                                            isSplitLayout
                                                ? 'justify-start self-start w-full'
                                                : 'justify-center self-center w-auto',
                                        )}
                                        style={{
                                            gap: deviceConfig.logoGap + 'px',
                                        }}
                                    >
                                        <Icon
                                            filePath="/public/files/icons/x_logo_2023.svg"
                                            originalImage
                                            size={`${deviceConfig.logoSize * 0.9}px`}
                                        />
                                        <Icon
                                            icon="youtubeLogo"
                                            originalImage
                                            size={`${deviceConfig.logoSize}px`}
                                        />
                                        <Icon
                                            icon="reddit"
                                            originalImage
                                            size={`${deviceConfig.logoSize}px`}
                                        />
                                        <GlobeIcon
                                            size={`${deviceConfig.logoSize}px`}
                                            className="shrink-0"
                                        />
                                    </div>
                                </header>
                            </div>
                            <div
                                className={cn(
                                    'w-(--width) aspect-(--aspectratio) left-(--left) bottom-(--bottom) mt-(--margintop) overflow-hidden',
                                    isSplitLayout
                                        ? 'relative translate-x-0 self-end'
                                        : 'absolute -translate-x-1/2 self-auto',
                                )}
                                style={
                                    {
                                        '--width': isSplitLayout
                                            ? 'calc(50% - 17px)'
                                            : `${deviceConfig.frameWidthPercent * 100}%`,
                                        padding:
                                            deviceConfig.shellPadding + '%',
                                        '--aspectratio':
                                            deviceConfig.mockWidth /
                                            deviceConfig.mockHeight,
                                        '--left': isSplitLayout
                                            ? 'auto'
                                            : '50%',
                                        '--bottom': isSplitLayout
                                            ? 'auto'
                                            : `${deviceConfig.frameBottomOffset}px`,
                                        '--margintop': isSplitLayout
                                            ? 'auto'
                                            : '0',
                                    } as CSSProperties
                                }
                            >
                                <div
                                    className={cn(
                                        'relative w-full h-full overflow-hidden bg-background',
                                    )}
                                >
                                    <div
                                        className={cn(
                                            'absolute top-(--notch-top) left-1/2 w-(--width) h-(--height) z-3 flex items-center justify-center',
                                        )}
                                        style={
                                            {
                                                '--notch-top': '2%',
                                                '--width':
                                                    deviceConfig.notchWidth +
                                                    '%',
                                                '--height':
                                                    deviceConfig.notchHeight +
                                                    '%',
                                            } as CSSProperties
                                        }
                                    />
                                    <div
                                        ref={dashboardViewportRef}
                                        className={cn(
                                            'absolute top-(--top) right-0 bottom-0 left-0 overflow-hidden',
                                        )}
                                        style={
                                            {
                                                '--top':
                                                    deviceConfig.dashboardTopOffset +
                                                    '%',
                                            } as CSSProperties
                                        }
                                    >
                                        <div
                                            className={cn(
                                                'w-(--width) h-(--height) scale-(--transform-47) origin-top-left',
                                            )}
                                            style={
                                                {
                                                    '--width':
                                                        iframeRenderWidth +
                                                        'px',
                                                    '--height':
                                                        iframeRenderHeight +
                                                        'px',
                                                    '--transform-47':
                                                        state.iframeScale,
                                                } as CSSProperties
                                            }
                                        >
                                            {/* oxlint-disable-next-line react/iframe-missing-sandbox -- renders the trusted first-party Memex dashboard on the same origin, which needs both scripts and same-origin storage */}
                                            <iframe
                                                data-export-dashboard-iframe={
                                                    true
                                                }
                                                src={dashboardSrc}
                                                title={`Memex ${deviceConfig.label} dashboard preview`}
                                                className={cn(
                                                    'w-(--width) h-(--height) block',
                                                )}
                                                style={
                                                    {
                                                        '--width':
                                                            iframeRenderWidth +
                                                            'px',
                                                        '--height':
                                                            iframeRenderHeight +
                                                            'px',
                                                    } as CSSProperties
                                                }
                                            />
                                        </div>
                                    </div>
                                    <div
                                        className={cn(
                                            'absolute left-1/2 bottom-(--home-bottom) w-(--home-width) h-(--home-height)',
                                        )}
                                        style={
                                            {
                                                '--home-bottom': '2%',
                                                '--home-width': '28%',
                                                '--home-height': '0.65%',
                                            } as CSSProperties
                                        }
                                    />
                                </div>
                                <div
                                    className={cn(
                                        'absolute w-(--button-width) aspect-(--button-ratio) top-(--top)',

                                        'left-1.5',
                                    )}
                                    style={
                                        {
                                            '--button-width': '0.6%',
                                            '--button-ratio': '0.1',
                                            '--top':
                                                deviceConfig.sideButtonTop +
                                                '%',
                                        } as CSSProperties
                                    }
                                />
                                <div
                                    className={cn(
                                        'absolute w-(--button-width) aspect-(--button-ratio) top-(--top)',

                                        'left-1.5',
                                    )}
                                    style={
                                        {
                                            '--button-width': '0.6%',
                                            '--button-ratio': '0.1',
                                            '--top':
                                                deviceConfig.sideButtonTop +
                                                '%',
                                        } as CSSProperties
                                    }
                                />
                                <div
                                    className={cn(
                                        'absolute w-(--button-width) aspect-(--button-ratio) top-(--top)',
                                        'right-1.5',
                                    )}
                                    style={
                                        {
                                            '--button-width': '0.6%',
                                            '--button-ratio': '0.1',
                                            '--top':
                                                deviceConfig.sideButtonTop +
                                                '%',
                                        } as CSSProperties
                                    }
                                />
                            </div>
                        </div>
                    </main>
                </div>
            </div>
            {!isExportMode && (
                <p>
                    {`Preview scale ${Math.round(previewScale * 100)}%. For exact` +
                        ` ${deviceConfig.previewWidth}×${deviceConfig.previewHeight}` +
                        ` export, open /iospreview?scale=1`}
                </p>
            )}
        </main>
    )
}
export default IPhonePreviewPage
