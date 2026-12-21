import {
    SegmentedControl,
    SegmentedControlItem,
    type SegmentedControlSize,
} from '@/features/core/ui/coss/segmented-control'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { SourceIcon } from '@/features/core/ui/components/source-icon'
import type { IconSource } from '@/features/icons/types'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import { MonitorIcon, MoonIcon, SunIcon } from '@/features/icons'

const THEME_PREFERENCE_OPTIONS: {
    value: UIThemePreference
    icon: IconSource
    label: string
}[] = [
    { value: 'light', icon: SunIcon, label: 'Light theme' },
    { value: 'dark', icon: MoonIcon, label: 'Dark theme' },
    { value: 'system', icon: MonitorIcon, label: 'System theme' },
]

export interface ThemePreferenceSwitchProps {
    value: UIThemePreference
    onValueChange: (value: UIThemePreference) => void
    size?: SegmentedControlSize
    className?: string
}

/** The one theme switch: icon segments for light, dark and system. */
export function ThemePreferenceSwitch({
    value,
    onValueChange,
    size,
    className,
}: ThemePreferenceSwitchProps) {
    return (
        <SegmentedControl
            role="group"
            aria-label="Theme preference"
            size={size}
            className={className}
        >
            {THEME_PREFERENCE_OPTIONS.map((option) => (
                <LazyTooltip
                    key={option.value}
                    render={
                        <SegmentedControlItem
                            className="flex-1"
                            aria-label={option.label}
                            aria-pressed={value === option.value}
                            data-checked={
                                value === option.value ? '' : undefined
                            }
                            onClick={() => onValueChange(option.value)}
                        >
                            <SourceIcon icon={option.icon} />
                        </SegmentedControlItem>
                    }
                    placement="top"
                    offset={4}
                    content={option.label}
                />
            ))}
        </SegmentedControl>
    )
}
