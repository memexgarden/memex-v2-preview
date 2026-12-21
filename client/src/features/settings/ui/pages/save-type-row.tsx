import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import { Switch } from '@/features/core/ui/coss/switch'

export function SaveTypeRow({
    title,
    description,
    ariaLabel,
    enabled,
    disabled,
    onChange,
}: {
    title: string
    description: string
    ariaLabel: string
    enabled: boolean
    disabled?: boolean
    onChange: (enabled: boolean) => void
}) {
    return (
        <Field
            className={
                '@container/setting-row mx-6 my-4 min-h-12 justify-center'
            }
            data-slot={'setting-row'}
        >
            <FieldLabel className="w-full cursor-pointer">
                <div className="flex w-full flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-medium">{title}</h3>
                        <div className="text-sm font-normal text-muted-foreground">
                            {description}
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {
                            <Switch
                                checked={enabled}
                                disabled={disabled}
                                onCheckedChange={onChange}
                                aria-label={ariaLabel}
                            />
                        }
                    </div>
                </div>
            </FieldLabel>
        </Field>
    )
}
