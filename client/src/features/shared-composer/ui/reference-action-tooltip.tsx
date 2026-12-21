import { cn } from '@/features/core/ui/coss/lib/utils'
import { KeyDisplay } from '@/features/core/ui/components/key-display'
export const ReferenceActionTooltip = () => {
    return (
        <div className={cn('flex flex-col items-center gap-1.5', undefined)}>
            {
                <>
                    <div className={cn('whitespace-nowrap', undefined)}>
                        {<>Reference saved content</>}
                    </div>
                    <KeyDisplay keys={['@']} />
                </>
            }
        </div>
    )
}
