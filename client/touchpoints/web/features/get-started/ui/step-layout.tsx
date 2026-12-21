import { Fragment, type FC, type ReactNode } from 'react'
import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardFrame,
    CardFrameAction,
    CardFrameFooter,
    CardFrameHeader,
    CardPanel,
} from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ArrowLeftIcon } from '@/features/icons'

const TITLE_WORD_DELAY_CLASSES = [
    'delay-0',
    'delay-35',
    'delay-70',
    'delay-105',
    'delay-140',
    'delay-175',
    'delay-210',
    'delay-245',
    'delay-280',
    'delay-315',
    'delay-350',
    'delay-385',
]
export const ENTRANCE_CLASS_NAME =
    'animate-in fade-in fill-mode-both ease-out motion-reduce:animate-none'
function splitTextForAnimation(text: string): string[] {
    return Array.from(text)
}
function splitWordsForAnimation(text: string): string[] {
    return text.split(' ')
}
export function renderAnimatedQuestionTitle(title: string, large = false) {
    const words = splitWordsForAnimation(title)
    return (
        <h1
            aria-label={title}
            className={cn(
                'm-0 font-heading font-bold text-foreground tracking-tight',
                large
                    ? 'text-4xl text-balance text-center leading-none'
                    : 'text-xl leading-tight md:text-2xl',
            )}
        >
            {words.map((word, wordIndex) => (
                <Fragment key={`${word}-${wordIndex}`}>
                    {wordIndex > 0 && ' '}
                    <span
                        className={cn(
                            'inline-block whitespace-nowrap slide-in-from-bottom-4 animation-duration-450',
                            ENTRANCE_CLASS_NAME,
                            TITLE_WORD_DELAY_CLASSES[
                                Math.min(
                                    wordIndex,
                                    TITLE_WORD_DELAY_CLASSES.length - 1,
                                )
                            ],
                        )}
                    >
                        {splitTextForAnimation(word).map(
                            (character, letterIndex) => (
                                <span
                                    key={`${character}-${wordIndex}-${letterIndex}`}
                                    className={'inline-block'}
                                >
                                    {character}
                                </span>
                            ),
                        )}
                    </span>
                </Fragment>
            ))}
        </h1>
    )
}
export function renderQuestionDescription(text: ReactNode) {
    return (
        <p
            className={cn(
                'm-0 max-w-md text-lg text-muted-foreground leading-relaxed slide-in-from-bottom-2 animation-duration-450 delay-250',
                ENTRANCE_CLASS_NAME,
            )}
        >
            {text}
        </p>
    )
}
/** Previous: a text button in the card footer, an icon-only arrow (same height as Continue) on mobile. */
export const PreviousButton: FC<{
    onClick: () => void
    mobile?: boolean
}> = ({ onClick, mobile }) =>
    mobile ? (
        <Button
            variant={'outline'}
            size={'icon-xl'}
            aria-label={'Previous'}
            onClick={onClick}
            type={'button'}
        >
            <ArrowLeftIcon aria-hidden={true} />
        </Button>
    ) : (
        <Button variant={'outline'} onClick={onClick} type={'button'}>
            {'Previous'}
        </Button>
    )
export const StepLayout: FC<{
    prompt: ReactNode
    children: ReactNode
    action?: ReactNode
    headerAction?: ReactNode
    previous?: ReactNode
    notices?: ReactNode
    mobile?: boolean
}> = ({ prompt, children, action, headerAction, previous, notices, mobile }) =>
    mobile ? (
        <main
            className={
                'relative mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-8 px-4 text-foreground'
            }
            // The bottom space keeps the last option above the fixed buttons. Reviewed: RX-04
            style={{ paddingTop: '4rem', paddingBottom: '8rem' }}
        >
            {headerAction ? (
                <div className="flex flex-col gap-3">
                    <div className="self-end">{headerAction}</div>
                    {prompt}
                </div>
            ) : (
                prompt
            )}
            <div className={'flex flex-col gap-4'}>{children}</div>
            <div
                className={
                    'fixed inset-x-0 bottom-(--memex-native-safe-area-inset-bottom,env(safe-area-inset-bottom,0px)) z-2 mx-auto mb-4 flex max-w-lg flex-col gap-3 px-4'
                }
            >
                {notices}
                {previous || action ? (
                    <div className={'flex items-center gap-3'}>
                        {previous}
                        {action ? (
                            <div className={'flex flex-1 flex-col'}>
                                {action}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </main>
    ) : (
        <main
            className={
                'relative flex min-h-dvh items-center justify-center px-4 py-8 text-foreground'
            }
        >
            <CardFrame className={'relative z-1 w-full max-w-lg'}>
                <CardFrameHeader className={'min-h-17 content-center'}>
                    {prompt}
                    {headerAction && (
                        <CardFrameAction>{headerAction}</CardFrameAction>
                    )}
                </CardFrameHeader>
                <Card>
                    <CardPanel>{children}</CardPanel>
                </Card>
                <CardFrameFooter>
                    <div className="flex min-h-9 items-center justify-between gap-3">
                        {previous ?? <div />}
                        <div className={'flex items-center gap-3'}>
                            {notices}
                            {action}
                        </div>
                    </div>
                </CardFrameFooter>
            </CardFrame>
        </main>
    )
