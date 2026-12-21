import type React from 'react'
import { Button, type ButtonProps } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ChevronDownIcon, ChevronRightIcon } from '@/features/icons'

/** A flat tree: rows carry their depth and `aria-level`, so a virtualized list can render only some of them. */
export function Tree({
    className,
    ...props
}: React.ComponentProps<'div'>): React.ReactElement {
    return (
        <div
            role="tree"
            data-slot="tree"
            className={cn('flex min-w-0 flex-col', className)}
            {...props}
        />
    )
}

/** One empty 16 px column for each level of depth. `TreeItem` and `TreeGroup` use it for their indent. */
export function TreeIndent({
    depth,
    columnClassName = 'w-4',
}: {
    depth: number
    /** Width class of one column. Default `w-4` (16 px). */
    columnClassName?: string
}): React.ReactElement | null {
    if (depth <= 0) {
        return null
    }
    return (
        <span aria-hidden="true" className="flex shrink-0">
            {Array.from({ length: depth }, (_, level) => (
                <span key={level} className={cn(columnClassName, 'shrink-0')} />
            ))}
        </span>
    )
}

/**
 * A `role="group"` inside a `Tree`: it holds the rows or the content that sit
 * under a row. `depth` puts one indent column per level beside the children,
 * so content lines up with the rows of that depth. Use `depth={0}` to group
 * rows that bring their own indent.
 */
export function TreeGroup({
    depth = 0,
    indentClassName,
    className,
    children,
    ...props
}: React.ComponentProps<'div'> & {
    depth?: number
    /** Width class of one indent column. Default `w-4`. */
    indentClassName?: string
}): React.ReactElement {
    return (
        <div
            role="group"
            data-slot="tree-group"
            className={cn('flex min-w-0', className)}
            {...props}
        >
            <TreeIndent depth={depth} columnClassName={indentClassName} />
            <div className="flex min-w-0 flex-1 flex-col">{children}</div>
        </div>
    )
}

export interface TreeItemProps extends Omit<
    React.ComponentProps<'div'>,
    'title'
> {
    /** Nesting level, 0 for a root row. Sets the indent and `aria-level`. */
    depth?: number
    /** A stock `Button` size. It sets the row height and, for `xs` and `xl`, the text size. */
    size?: ButtonProps['size']
    /** The current row, for example the open view: the `secondary` background. */
    active?: boolean
    /** A chosen row. The row's content shows the mark (a checkbox); the background stays free for hover and keyboard highlight. */
    selected?: boolean
    /** The row the arrow keys reached: the row's hover look, so it reads like the pointer is on it. */
    highlighted?: boolean
    disabled?: boolean
    muted?: boolean
    dragging?: boolean
    /** Row is the target of a drag. A before or after drop shows a line. */
    dropTarget?: boolean
    dropPosition?: 'inside' | 'before' | 'after'
    /** Depth of the line that a before or after drop shows. */
    dropDepth?: number
    /** Width class of one indent column. Default `w-4`. */
    indentClassName?: string
    inset?: boolean
    sectionHeader?: boolean
}

/**
 * One row of a `Tree`: a stock ghost `Button` on a `div`, so hover, focus
 * ring and the active look come from the Button variants. Rows use the
 * normal font weight, `sectionHeader` rows the medium one. Put the row's
 * content in `children`. The row stays a `div` because it can hold buttons.
 */
export function TreeItem({
    depth,
    size = 'default',
    active = false,
    selected = false,
    highlighted = false,
    disabled = false,
    muted = false,
    dragging = false,
    dropTarget = false,
    dropPosition,
    dropDepth,
    indentClassName,
    inset = false,
    sectionHeader = false,
    className,
    children,
    onClick,
    ...props
}: TreeItemProps): React.ReactElement {
    return (
        <Button
            // The row's `div` props go on the `div` it renders; Base UI merges them over the Button's.
            render={
                <div
                    role="treeitem"
                    tabIndex={props.tabIndex ?? -1}
                    {...props}
                    onClick={disabled ? undefined : onClick}
                    onKeyDown={props.onKeyDown}
                />
            }
            variant={active ? 'secondary' : 'ghost'}
            size={size}
            role="treeitem"
            aria-level={depth != null ? depth + 1 : undefined}
            aria-disabled={disabled || undefined}
            data-slot="tree-item"
            data-active={active || undefined}
            data-selected={selected || undefined}
            // The stock `data-pressed` look of the Button is its hover background.
            data-pressed={highlighted || undefined}
            data-muted={muted || undefined}
            data-dragging={dragging || undefined}
            data-drop-target={dropTarget || undefined}
            data-drop-position={dropPosition}
            className={cn(
                // The Button's touch target layer would cover the row's own buttons; the row is already thumb-sized.
                'group w-full min-w-0 justify-start pointer-coarse:after:pointer-events-none data-muted:text-muted-foreground data-dragging:opacity-50 aria-disabled:opacity-64',
                sectionHeader ? 'font-medium' : 'font-normal',
                inset && 'ps-4',
                className,
            )}
        >
            <TreeIndent depth={depth ?? 0} columnClassName={indentClassName} />
            {children}
            {dropTarget &&
            (dropPosition === 'before' || dropPosition === 'after') ? (
                <span
                    aria-hidden="true"
                    data-slot="tree-drop-indicator"
                    className={cn(
                        'pointer-events-none absolute inset-x-0 z-10 flex',
                        dropPosition === 'before' ? 'top-0' : 'bottom-0',
                    )}
                >
                    <TreeIndent
                        depth={dropDepth ?? depth ?? 0}
                        columnClassName={indentClassName}
                    />
                    <span className="h-0.5 flex-1 bg-primary" />
                </span>
            ) : null}
        </Button>
    )
}

/** The expand and collapse button of a row that has children. */
export function TreeItemExpander({
    expanded,
    label,
    onToggle,
}: {
    expanded: boolean
    /** Accessible name, for example `folder "marketing"`. */
    label: string
    onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void
}): React.ReactElement {
    return (
        <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${label}`}
            data-slot="tree-item-expander"
            onClick={(event) => {
                event.stopPropagation()
                onToggle(event)
            }}
        >
            {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </Button>
    )
}
