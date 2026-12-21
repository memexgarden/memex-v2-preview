import Svg, { Circle, Line, Path } from 'react-native-svg'

type MobileIconProps = {
    color: string
    size: number
}

export function MobileAlertIcon({ color, size }: MobileIconProps) {
    return (
        <Svg
            accessible={false}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            <Circle cx={12} cy={12} r={10} />
            <Line x1={12} x2={12} y1={8} y2={12} />
            <Line x1={12} x2={12.01} y1={16} y2={16} />
        </Svg>
    )
}

export function MobileCheckIcon({ color, size }: MobileIconProps) {
    return (
        <Svg
            accessible={false}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            <Path d="M20 6 9 17l-5-5" />
        </Svg>
    )
}

export function MobileOpenIcon({ color, size }: MobileIconProps) {
    return (
        <Svg
            accessible={false}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            <Path d="M15 3h6v6" />
            <Path d="M10 14 21 3" />
            <Path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
        </Svg>
    )
}
