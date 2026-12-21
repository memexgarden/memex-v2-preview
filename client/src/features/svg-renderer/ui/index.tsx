import { useContext } from 'react'
import { ExtUIContext } from '@/ui-scripts/context-provider'

import { cn } from '@/features/core/ui/coss/lib/utils'

import { useLogic } from '@/features/core/logic/use-logic'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { SvgRendererLogic } from './svg-renderer-logic'
import { SvgRendererProps, SvgRendererSize } from '../types'

const SIZE_MAP: Record<SvgRendererSize, { width: string; height: string }> = {
    'extra small': { width: '16px', height: '16px' },
    small: { width: '20px', height: '20px' },
    medium: { width: '24px', height: '24px' },
    large: { width: '32px', height: '32px' },
    'extra large': { width: '48px', height: '48px' },
}

export function SvgRenderer({
    svgRendererService,
    src,
    size,
    width,
    height,
    strokeColor,
    fillColor,
    alt = '',
    className,
    style,
    onLoad,
    onError,
    ...rest
}: SvgRendererProps) {
    const errorHandling = useContext(ExtUIContext)?.bgModules.errorHandling
    const logicInputs = {
        src,
        strokeColor,
        fillColor,
        onLoad,
        onError,
        svgRendererService,
    }
    const { logic, state } = useLogic({
        LogicClass: SvgRendererLogic,
        deps: { errorHandling },
        inputs: logicInputs,
    })

    const processedSvgContent = state.svgContent
        ? logic.processSvg(state.svgContent, strokeColor, fillColor)
        : null

    const dataUrl = processedSvgContent
        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
              processedSvgContent,
          )}`
        : null

    const customWidth = typeof width === 'number' ? `${width}px` : width
    const customHeight = typeof height === 'number' ? `${height}px` : height

    let dimensions
    if (customWidth || customHeight) {
        dimensions = {
            width: customWidth || 'auto',
            height: customHeight || 'auto',
        }
    } else if (size) {
        dimensions = {
            width: SIZE_MAP[size].width,
            height: SIZE_MAP[size].height,
        }
    } else {
        dimensions = {
            width: '24px',
            height: '24px',
        }
    }

    if (
        state.loadSvgState === 'error' ||
        (dataUrl != null && state.failedImageUrl === dataUrl)
    ) {
        return (
            <div
                role="img"
                aria-label={alt || 'Image could not be loaded'}
                className={cn('text-destructive-foreground', className)}
                style={{ ...style, ...dimensions }}
                {...rest}
            >
                <span className="text-xs">!</span>
            </div>
        )
    }

    if (!dataUrl) {
        return null
    }

    return (
        <div
            className={cn(
                'inline-flex items-center justify-center shrink-0',
                className,
            )}
            style={{ ...style, ...dimensions }}
            {...rest}
        >
            <ResolvedImage
                key={dataUrl}
                src={dataUrl}
                alt={alt}
                className="size-full block pointer-events-none"
                onLoad={logic.handleImageLoad}
                onError={() => logic.handleImageError(dataUrl)}
            />
        </div>
    )
}
