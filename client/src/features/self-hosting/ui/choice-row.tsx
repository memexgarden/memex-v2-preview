import type { ReactNode } from 'react'
import { Label } from '@/features/core/ui/coss/label'
import { RadioGroupItem } from '@/features/core/ui/coss/radio-group'

/**
 * Markup and classes of the coss particle p-radio-group-4 (radio cards), as
 * docs/agents/ui-components.md says to copy a particle. The whole card
 * selects the radio choice. Reviewed: RX-11.
 */
export function ChoiceRow({
    value,
    title,
    description,
    details,
    badge,
}: {
    value: string
    title: string
    description: string
    details?: string[]
    badge?: ReactNode
}) {
    return (
        <Label className="flex items-start gap-2 rounded-lg border p-3 hover:bg-accent/50 has-data-checked:border-primary/48 has-data-checked:bg-accent/50">
            <RadioGroupItem value={value} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-center justify-between gap-2">
                    {title}
                    {badge}
                </span>
                {details && (
                    <span className="flex flex-wrap gap-x-3 text-xs text-foreground">
                        {details.map((detail) => (
                            <span key={detail}>{detail}</span>
                        ))}
                    </span>
                )}
                <span className="text-sm font-normal text-muted-foreground">
                    {description}
                </span>
            </span>
        </Label>
    )
}
