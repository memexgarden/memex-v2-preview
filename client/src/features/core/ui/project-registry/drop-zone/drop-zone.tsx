import { cva, type VariantProps } from 'class-variance-authority'
import type * as React from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Spinner } from '@/features/core/ui/coss/spinner'

export const dropZoneVariants = cva(
    'relative flex w-full cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-input bg-muted/72 text-center text-foreground outline-none transition-colors hover:border-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 data-drag-active:border-ring data-drag-active:bg-accent data-loading:cursor-wait data-loading:select-none dark:bg-input/32 dark:hover:bg-input/64 dark:data-drag-active:bg-input/64',
    {
        defaultVariants: {
            size: 'default',
        },
        variants: {
            size: {
                default: 'min-h-48 p-8',
                square: 'aspect-square min-h-70 p-8 sm:min-h-80',
            },
        },
    },
)

export interface DropZoneProps extends React.ComponentProps<'button'> {
    size?: VariantProps<typeof dropZoneVariants>['size']
    loading?: boolean
    dragActive?: boolean
    /** Invoked on drop after preventDefault; receives event.dataTransfer.files even if empty. */
    onFilesDrop?: (files: FileList) => void
}

function handleDropZoneDragOver(
    event: React.DragEvent<HTMLButtonElement>,
    disabled: boolean,
    onDragOver?: React.DragEventHandler<HTMLButtonElement>,
): void {
    if (!disabled) {
        event.preventDefault()
    }
    onDragOver?.(event)
}

function handleDropZoneDrop(
    event: React.DragEvent<HTMLButtonElement>,
    disabled: boolean,
    onDrop?: React.DragEventHandler<HTMLButtonElement>,
    onFilesDrop?: (files: FileList) => void,
): void {
    event.preventDefault()
    if (disabled) {
        return
    }
    onDrop?.(event)
    onFilesDrop?.(event.dataTransfer.files)
}

/**
 * Interactive button surface that opens a file picker on click/keyboard
 * activation and accepts dragged files on drag-over and drop.
 */
export function DropZone({
    className,
    size,
    type = 'button',
    children,
    loading = false,
    dragActive = false,
    disabled: disabledProp,
    onDragOver,
    onDrop,
    onFilesDrop,
    ...props
}: DropZoneProps): React.ReactElement {
    const isDisabled: boolean = Boolean(loading || disabledProp)

    return (
        <button
            {...props}
            type={type}
            disabled={isDisabled}
            aria-busy={loading || undefined}
            aria-disabled={loading || undefined}
            data-drag-active={dragActive ? '' : undefined}
            data-loading={loading ? '' : undefined}
            data-slot="drop-zone"
            className={cn(dropZoneVariants({ className, size }))}
            onDragOver={(event) =>
                handleDropZoneDragOver(event, isDisabled, onDragOver)
            }
            onDrop={(event) =>
                handleDropZoneDrop(event, isDisabled, onDrop, onFilesDrop)
            }
        >
            {children}
            {loading && (
                // Kept decorative because aria-busy and caller text announce the busy state.
                <Spinner
                    aria-hidden="true"
                    className="pointer-events-none absolute top-4 end-4 size-4 text-muted-foreground"
                    data-slot="drop-zone-loading-indicator"
                />
            )}
        </button>
    )
}
