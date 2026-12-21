import type { FC } from 'react'
import { Badge } from '@/features/core/ui/coss/badge'

export const ContentTypeSupportValue: FC<{
    value: boolean | string
}> = ({ value }) => {
    if (typeof value === 'string') {
        return <StringSupportValue value={value} />
    }
    return (
        <span
            aria-label={value ? 'Supported' : 'Not supported'}
            role="img"
            className={'inline-flex items-center justify-center'}
        >
            <span>{value ? 'Yes' : 'No'}</span>
        </span>
    )
}
const StringSupportValue: FC<{
    value: string
}> = ({ value }) => {
    const trimmedValue = value.trim()
    const lowerValue = trimmedValue.toLowerCase()
    const isSoonOnly = lowerValue === 'planned' || lowerValue === 'soon'
    const isPlannedPrefix = lowerValue.startsWith('planned ')
    const hasSoonMarker = lowerValue.includes('(soon)')
    if (isSoonOnly) {
        return (
            <span className={'items-center inline-flex flex-wrap gap-1'}>
                <Badge className={'whitespace-normal inline-flex'}>soon</Badge>
            </span>
        )
    }
    if (isPlannedPrefix) {
        return (
            <span className={'items-center inline-flex flex-wrap gap-1'}>
                <span>{trimmedValue.replace(/^planned\s+/i, '')}</span>
                <Badge className={'whitespace-normal inline-flex'}>soon</Badge>
            </span>
        )
    }
    if (!hasSoonMarker) {
        return <span>{value}</span>
    }
    const parts = trimmedValue.split(/(\(soon\))/i)
    return (
        <span className={'items-center inline-flex flex-wrap gap-1'}>
            {parts.map((part, index) =>
                part.toLowerCase() === '(soon)' ? (
                    <Badge
                        key={`${part}-${index}`}
                        className={'whitespace-normal inline-flex'}
                    >
                        soon
                    </Badge>
                ) : (
                    <span key={`${part}-${index}`}>{part}</span>
                ),
            )}
        </span>
    )
}
