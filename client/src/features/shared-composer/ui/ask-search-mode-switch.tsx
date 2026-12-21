import type { FC } from 'react'
import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import { BotIcon, SearchIcon } from '@/features/icons'

export interface AskSearchModeSwitchProps {
    mode: 'search' | 'ask'
    onModeChange: (mode: 'search' | 'ask') => void
    className?: string
}
export const AskSearchModeSwitch: FC<AskSearchModeSwitchProps> = ({
    mode,
    onModeChange,
    className,
}) => (
    <ToggleGroup
        className={className}
        value={[mode]}
        onValueChange={(values) => {
            const next = values[0]
            onModeChange(
                next === 'search' || next === 'ask'
                    ? next
                    : mode === 'search'
                      ? 'ask'
                      : 'search',
            )
        }}
        aria-label="Search or ask mode"
        size="sm"
    >
        {(['search', 'ask'] as const).map((value) => (
            <ToggleGroupItem
                key={value}
                aria-label={value === 'search' ? 'Search mode' : 'Ask mode'}
                value={value}
            >
                {value === 'search' ? (
                    <SearchIcon className="shrink-0" />
                ) : (
                    <BotIcon className="shrink-0" />
                )}
            </ToggleGroupItem>
        ))}
    </ToggleGroup>
)
