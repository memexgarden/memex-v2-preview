import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import {
    SvgRendererProps,
    SvgGradient,
    SvgLinearGradient,
    SvgRadialGradient,
} from '../types'

export interface SvgRendererState {
    svgContent: string | null
    failedImageUrl: string | null
    loadSvgState: TaskState
    loadSvgError: string | null
}

export class SvgRendererLogic extends Logic<
    {
        errorHandling?: ErrorHandlingBackgroundRemoteInterface
        initialInputs: SvgRendererProps
    },
    SvgRendererState
> {
    private svgRequest = new LatestRequest(this.signal)

    constructor(deps: {
        errorHandling?: ErrorHandlingBackgroundRemoteInterface
        initialInputs: SvgRendererProps
    }) {
        super({
            deps,

            initialState: {
                svgContent: null,
                failedImageUrl: null,
                loadSvgState: 'pristine',
                loadSvgError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.svgRequest.cancel()
        this.svgRequest = new LatestRequest(this.signal)
        const { src } = this.currentInputs
        if (src) {
            void this.loadSvg(src)
        }
    }

    protected onInputsChange(previous: SvgRendererProps): void {
        const { src } = this.currentInputs
        if (src === previous.src) return
        if (src) {
            void this.loadSvg(src)
        } else {
            this.svgRequest.cancel()
            this.setState({
                svgContent: null,
                failedImageUrl: null,
                loadSvgState: 'pristine',
                loadSvgError: null,
            })
        }
    }

    private async loadSvg(url: string): Promise<void> {
        const signal = this.svgRequest.start()
        this.setState({
            svgContent: null,
            failedImageUrl: null,
            loadSvgState: 'running',
            loadSvgError: null,
        })

        try {
            const svgText =
                await this.currentInputs.svgRendererService.fetchSvg(
                    url,
                    signal,
                )
            if (signal.aborted) {
                return
            }
            this.setState({ svgContent: svgText, loadSvgState: 'success' })
        } catch (error) {
            if (signal.aborted) {
                return
            }
            const err =
                error instanceof Error ? error : new Error('Unknown error')
            this.setState({ loadSvgState: 'error', loadSvgError: err.message })
            this.reportImageError(err, 'svg-renderer:fetch')
        }
    }

    handleImageLoad = (): void => {
        if (this.signal.aborted) return
        this.setState({ failedImageUrl: null })
        this.currentInputs.onLoad?.()
    }

    handleImageError = (dataUrl: string): void => {
        if (this.signal.aborted) return
        this.setState({ failedImageUrl: dataUrl })
        this.reportImageError(
            new Error('The SVG could not be decoded as an image.'),
            'svg-renderer:decode',
        )
    }

    private reportImageError(error: Error, context: string): void {
        this.deps.errorHandling?.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'yellow' },
        })
        this.currentInputs.onError?.(error)
    }

    processSvg(
        svgContent: string,
        strokeColor?: string | SvgGradient,
        fillColor?: string | SvgGradient,
    ): string {
        if (!strokeColor && !fillColor) return svgContent

        let processedSvg = svgContent
        const gradients: SvgGradient[] = []

        if (typeof strokeColor === 'object') gradients.push(strokeColor)
        if (typeof fillColor === 'object') gradients.push(fillColor)

        if (gradients.length > 0) {
            processedSvg = this.injectGradients(processedSvg, gradients)
        }

        if (strokeColor) {
            const strokeValue =
                typeof strokeColor === 'string'
                    ? strokeColor
                    : `url(#${strokeColor.id})`
            processedSvg = this.applyColorAttribute(
                processedSvg,
                'stroke',
                strokeValue,
            )
        }

        if (fillColor) {
            const fillValue =
                typeof fillColor === 'string'
                    ? fillColor
                    : `url(#${fillColor.id})`
            processedSvg = this.applyColorAttribute(
                processedSvg,
                'fill',
                fillValue,
            )
        }

        return processedSvg
    }

    private injectGradients(
        svgContent: string,
        gradients: SvgGradient[],
    ): string {
        const defsMatch = svgContent.match(/<defs[^>]*>[\s\S]*?<\/defs>/)
        let processedSvg = svgContent

        const gradientElements = gradients
            .map((gradient) => this.createGradientElement(gradient))
            .join('')

        if (defsMatch) {
            const defsContent = defsMatch[0]
            processedSvg = svgContent.replace(
                defsMatch[0],
                defsContent.replace('</defs>', `${gradientElements}</defs>`),
            )
        } else {
            const svgMatch = svgContent.match(/(<svg[^>]*>)/)
            if (svgMatch) {
                processedSvg = svgContent.replace(
                    svgMatch[1],
                    `${svgMatch[1]}<defs>${gradientElements}</defs>`,
                )
            }
        }

        return processedSvg
    }

    private createGradientElement(gradient: SvgGradient): string {
        const stops = gradient.stops
            .map(
                (stop) =>
                    `<stop offset="${stop.offset}" stop-color="${stop.color}"${stop.opacity != null ? ` stop-opacity="${stop.opacity}"` : ''}/>`,
            )
            .join('')

        if (gradient.type === 'linear') {
            const {
                id,
                x1 = 0,
                y1 = 0,
                x2 = '100%',
                y2 = 0,
                gradientUnits = 'objectBoundingBox',
            } = gradient
            return `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" gradientUnits="${gradientUnits}">${stops}</linearGradient>`
        } else {
            const {
                id,
                cx = '50%',
                cy = '50%',
                r = '50%',
                fx,
                fy,
                gradientUnits = 'objectBoundingBox',
            } = gradient
            return `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"${fx ? ` fx="${fx}"` : ''}${fy ? ` fy="${fy}"` : ''} gradientUnits="${gradientUnits}">${stops}</radialGradient>`
        }
    }

    private applyColorAttribute(
        svgContent: string,
        attribute: 'stroke' | 'fill',
        value: string,
    ): string {
        let processedSvg = svgContent

        const regex = new RegExp(`${attribute}="[^"]*"`, 'g')
        processedSvg = processedSvg.replace(regex, `${attribute}="${value}"`)

        processedSvg = processedSvg.replace(
            /(<(?:path|circle|rect|line|polyline|polygon)(?=[\s/>])[^>]*?)(\/?>)/g,
            (match, before, after) => {
                if (!before.includes(`${attribute}=`)) {
                    return `${before} ${attribute}="${value}"${after}`
                }
                return match
            },
        )

        return processedSvg
    }
}
