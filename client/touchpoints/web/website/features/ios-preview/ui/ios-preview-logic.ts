import { Logic } from '@app/common/features/core/logic/logic'
import { observeResize } from '@/features/core/logic/observe-resize'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    IosExportServiceInterface,
    IosPreviewDevicePreset,
    IosPreviewExportedFile,
} from '../types'

export interface IosPreviewLogicDependencies {
    iosExport: IosExportServiceInterface
    window: Window
    document: Document
    previewDeviceSetterKey: string
    exportEndpoint: string
    exportTimeoutMs: number
    getIframeRenderWidth: (preset: IosPreviewDevicePreset) => number
}

export interface IosPreviewLogicState {
    devicePreset: IosPreviewDevicePreset
    iframeScale: number
    downloadState: TaskState
    downloadError: string | null
    downloadSuccess: IosPreviewExportedFile[] | null
}

export class IosPreviewLogic extends Logic<
    { initialInputs: IosPreviewLogicDependencies },
    IosPreviewLogicState
> {
    readonly pageRef: { current: HTMLDivElement | null } = { current: null }
    readonly dashboardViewportRef: { current: HTMLDivElement | null } = {
        current: null,
    }

    private unobserveViewportResize: (() => void) | null = null
    private presetScaleFrame: number | null = null
    private previousBodyOverflow = ''
    private previousHtmlOverflow = ''

    constructor(deps: { initialInputs: IosPreviewLogicDependencies }) {
        super({
            deps,

            initialState: {
                devicePreset: 'iphone',
                iframeScale: 1,
                downloadState: 'pristine',
                downloadError: null,
                downloadSuccess: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.connectPreview()
        this.registerCleanup(this.disconnectPreview)
    }

    private connectPreview(): void {
        const windowRecord = this.currentInputs.window as unknown as Record<
            string,
            unknown
        >
        windowRecord[this.currentInputs.previewDeviceSetterKey] =
            this.setDevicePreset

        this.previousBodyOverflow =
            this.currentInputs.document.body.style.overflow
        this.previousHtmlOverflow =
            this.currentInputs.document.documentElement.style.overflow
        this.currentInputs.document.body.style.overflow = 'hidden'
        this.currentInputs.document.documentElement.style.overflow = 'hidden'

        this.updateIframeScale()
        if (this.dashboardViewportRef.current) {
            this.unobserveViewportResize = observeResize(
                this.dashboardViewportRef.current,
                this.updateIframeScale,
            )
        }
    }

    setDevicePreset = (devicePreset: IosPreviewDevicePreset): void => {
        this.setState({ devicePreset })
        this.cancelPresetScaleFrame()
        this.presetScaleFrame = this.currentInputs.window.requestAnimationFrame(
            () => {
                this.presetScaleFrame = null
                this.updateIframeScale()
            },
        )
    }

    private cancelPresetScaleFrame(): void {
        if (this.presetScaleFrame != null) {
            this.currentInputs.window.cancelAnimationFrame(
                this.presetScaleFrame,
            )
            this.presetScaleFrame = null
        }
    }

    handleDownloadPreview = async (): Promise<void> => {
        if (this.state.downloadState === 'running') {
            return
        }

        this.setState({ downloadSuccess: null })
        await this.executeTask('download', async () => {
            try {
                this.setState({
                    downloadSuccess: await this.exportPreview({
                        hostname: this.currentInputs.window.location.hostname,
                        previewUrl: `${this.currentInputs.window.location.origin}/iospreview`,
                        endpoint: this.currentInputs.exportEndpoint,
                        timeoutMs: this.currentInputs.exportTimeoutMs,
                    }),
                })
            } catch (error) {
                throw new Error(
                    error instanceof DOMException && error.name === 'AbortError'
                        ? 'Export timed out after 4 minutes.'
                        : error instanceof Error
                          ? error.message
                          : 'Export failed. Ensure the local bridge is running.',
                )
            }
        })
    }

    private disconnectPreview = (): void => {
        this.cancelPresetScaleFrame()
        const windowRecord = this.currentInputs.window as unknown as Record<
            string,
            unknown
        >
        delete windowRecord[this.currentInputs.previewDeviceSetterKey]
        this.unobserveViewportResize?.()
        this.unobserveViewportResize = null
        this.currentInputs.document.body.style.overflow =
            this.previousBodyOverflow
        this.currentInputs.document.documentElement.style.overflow =
            this.previousHtmlOverflow
    }

    async exportPreview(params: {
        hostname: string
        previewUrl: string
        endpoint: string
        timeoutMs: number
    }): Promise<IosPreviewExportedFile[]> {
        const isLocalhost =
            params.hostname === 'localhost' ||
            params.hostname === '127.0.0.1' ||
            params.hostname === '::1'
        if (!isLocalhost) {
            throw new Error(
                'Local export bridge is only available on localhost.',
            )
        }

        return this.currentInputs.iosExport.requestExport({
            endpoint: params.endpoint,
            previewUrl: params.previewUrl,
            timeoutMs: params.timeoutMs,
        })
    }

    private updateIframeScale = (): void => {
        const viewport = this.dashboardViewportRef.current
        if (!viewport) {
            return
        }
        this.setState({
            iframeScale:
                viewport.clientWidth /
                this.currentInputs.getIframeRenderWidth(
                    this.state.devicePreset,
                ),
        })
    }
}
