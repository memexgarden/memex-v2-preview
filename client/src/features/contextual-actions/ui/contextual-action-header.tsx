import type { ReactNode } from 'react'
import { CardTitle } from '@/features/core/ui/coss/card'
import { Button } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cva as Inlinecva } from 'class-variance-authority'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from '@/features/icons'

const inlineheaderSideAlignVariants = Inlinecva('', {
    variants: {
        align: {
            'flex-end': 'justify-end',
            'flex-start': 'justify-start',
        },
    },
})
export interface ContextualActionHeaderProps {
    title: ReactNode
    titleIconUrl?: string
    onBack: () => void
    backAriaLabel?: string
    canGoBack?: boolean
    hideBackButton?: boolean
    leftAction?: ReactNode
    rightAction?: ReactNode
    onClose?: () => void
    closeAriaLabel?: string
    onForward?: () => void
    forwardAriaLabel?: string
    canGoForward?: boolean
    isLoadingTitle?: boolean
    titleFont?: 'sans' | 'serif'
    titleAlignment?: 'center' | 'left'
    /** Layout classes; a surface that is not the page background sets `bg-transparent`. */
    className?: string
}

export const ContextualActionHeader = (props: ContextualActionHeaderProps) => {
    const titleText = typeof props.title === 'string' ? props.title : undefined
    const rightAction =
        props.rightAction ??
        (props.onClose ? (
            <Button
                aria-label={props.closeAriaLabel ?? 'Close'}
                onClick={(event) => {
                    event.stopPropagation()
                    props.onClose?.()
                }}
                variant={'outline'}
                size={'icon-sm'}
            >
                {<XIcon className="shrink-0" />}
            </Button>
        ) : null) ??
        (props.onForward ? (
            <Button
                aria-label={props.forwardAriaLabel ?? 'Forward'}
                disabled={props.canGoForward === false}
                onClick={(event) => {
                    event.stopPropagation()
                    props.onForward?.()
                }}
                variant={'ghost'}
                size={'icon-sm'}
            >
                {<ChevronRightIcon className="shrink-0" />}
            </Button>
        ) : null)
    return (
        <header
            className={cn(
                'flex items-center gap-2 min-h-12.25 py-2 px-3 box-border bg-background',
                props.className,
            )}
        >
            <div
                className={cn(
                    'flex items-center min-w-10 shrink-0',
                    inlineheaderSideAlignVariants({
                        align: 'flex-start',
                    }),
                )}
            >
                {props.leftAction ??
                    (props.hideBackButton ? null : (
                        <Button
                            aria-label={props.backAriaLabel ?? 'Back'}
                            disabled={props.canGoBack === false}
                            onClick={(event) => {
                                event.stopPropagation()
                                props.onBack()
                            }}
                            variant={'outline'}
                            size={'icon-sm'}
                        >
                            {<ChevronLeftIcon className="shrink-0" />}
                        </Button>
                    ))}
            </div>
            <CardTitle
                title={titleText}
                className={
                    props.titleAlignment === 'left'
                        ? 'flex flex-1 items-center justify-start m-0 min-w-0 overflow-hidden text-left'
                        : 'flex flex-1 items-center justify-center m-0 min-w-0 overflow-hidden text-center'
                }
            >
                {props.isLoadingTitle ? (
                    <span
                        aria-label={'Loading title'}
                        className={cn(
                            'inline-flex items-center justify-center h-5',
                        )}
                    >
                        <Spinner />
                    </span>
                ) : (
                    <>
                        {props.titleIconUrl ? (
                            <ResolvedImage
                                src={props.titleIconUrl}
                                className="me-1 size-5 shrink-0"
                                alt=""
                                aria-hidden="true"
                            />
                        ) : null}
                        <span
                            className={cn(
                                'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-sm',
                            )}
                        >
                            {props.title}
                        </span>
                    </>
                )}
            </CardTitle>
            <div
                className={cn(
                    'flex items-center min-w-10 shrink-0',
                    inlineheaderSideAlignVariants({
                        align: 'flex-end',
                    }),
                )}
            >
                {rightAction}
            </div>
        </header>
    )
}
