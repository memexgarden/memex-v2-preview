import { Button, type ButtonProps } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'

/** A touch row of a bottom sheet menu: the stock `xl` button, full width and thumb-sized. */
export const MobileSheetButton = ({ className, ...props }: ButtonProps) => (
    <Button
        variant="ghost"
        size="xl"
        className={cn(
            'w-full justify-start gap-3 h-auto min-h-14 py-2 text-left whitespace-normal sm:h-auto sm:min-h-14',
            className,
        )}
        {...props}
    />
)
