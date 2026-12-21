import type { SvgRendererServiceInterface } from './services/types'

export type SvgRendererSize =
    | 'extra small'
    | 'small'
    | 'medium'
    | 'large'
    | 'extra large'

export interface SvgGradientStop {
    offset: string | number
    color: string
    opacity?: number
}

export interface SvgLinearGradient {
    type: 'linear'
    id: string
    x1?: string | number
    y1?: string | number
    x2?: string | number
    y2?: string | number
    gradientUnits?: 'userSpaceOnUse' | 'objectBoundingBox'
    stops: SvgGradientStop[]
}

export interface SvgRadialGradient {
    type: 'radial'
    id: string
    cx?: string | number
    cy?: string | number
    r?: string | number
    fx?: string | number
    fy?: string | number
    gradientUnits?: 'userSpaceOnUse' | 'objectBoundingBox'
    stops: SvgGradientStop[]
}

export type SvgGradient = SvgLinearGradient | SvgRadialGradient

export interface SvgRendererProps {
    svgRendererService: SvgRendererServiceInterface
    /** URL to the SVG file */
    src: string
    size?: SvgRendererSize
    /** Custom width (overrides size) */
    width?: string | number
    /** Custom height (overrides size) */
    height?: string | number
    /** Stroke color or gradient to apply to the SVG */
    strokeColor?: string | SvgGradient
    /** Fill color or gradient to apply to the SVG */
    fillColor?: string | SvgGradient
    /** Alt text for accessibility */
    alt?: string
    className?: string
    style?: React.CSSProperties
    onLoad?: () => void
    onError?: (error: Error) => void
}
