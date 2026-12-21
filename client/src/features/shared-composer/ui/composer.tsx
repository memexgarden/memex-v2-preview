import {
    Composer,
    ComposerActionGroup,
    ComposerActions,
} from '@/features/core/ui/coss/composer'
import type { UnifiedComposerMode } from './composer.layout'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Fragment, type FC, type ReactNode } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { UnifiedComposerLogic } from './unified-composer-logic'
import { ComposerSurface } from './composer-surface'
export const UNIFIED_CHAT_COMPOSER_MIN_HEIGHT = '96px'
export const UNIFIED_CHAT_THREAD_COMPOSER_MIN_HEIGHT = '150px'
export interface UnifiedComposerProps {
    mode: UnifiedComposerMode
    appearance?: 'default' | 'chat'
    children: ReactNode
    onInactiveBodyMouseDown?: () => void
    onActivationMouseDown?: () => void
    editMode?: 'edit' | 'view'
    isMobile?: boolean
    minHeight?: string
    mobileMinHeight?: string
    resizable?: boolean
    modeToggle?: ReactNode
    filtersAction?: ReactNode
    mentionAction?: ReactNode
    webResultsAction?: ReactNode
    tagAction?: ReactNode
    modelSelector?: ReactNode
    shareAction?: ReactNode
    voiceAction?: ReactNode
    primaryAction?: ReactNode
    /** Replaces the standard footer while an inline voice capture is active. */
    footerOverride?: ReactNode
    /** Horizontal inset for both footer types in the default appearance. */
    footerHorizontalPadding?: string
    isInitialDisplayReady?: boolean
}
// The editor renders the document, so only descendant selectors reach it.
const CHAT_DOCUMENT_CLASS_NAME =
    '[&_.memex-editor-wrapper]:min-h-12 [&_.ProseMirror]:min-h-12'
// Blank lines keep their height while the editor has no focus.
const BLANK_LINES_CLASS_NAME =
    '[&_.memex-editor-wrapper_.ProseMirror:not(.ProseMirror-focused)_.ProseMirror-trailingBreak]:inline'
export const UnifiedComposer: FC<UnifiedComposerProps> = (props) => {
    const isNoteComposer = props.mode === 'note-composer'
    const {
        logic: { setBodyElement, handleBodyMouseDown },
    } = useLogic({
        LogicClass: UnifiedComposerLogic,
        deps: {},
        inputs: {
            onInactiveBodyMouseDown: props.onInactiveBodyMouseDown,
            onActivationMouseDown: props.onActivationMouseDown,
        },
    })
    const orderedActions = getOrderedActions(props)
    const showModelSelectorInFooterEnd = props.mode !== 'search-composer'
    const footerEndActions = [
        showModelSelectorInFooterEnd ? props.modelSelector : null,
        props.primaryAction,
    ].filter((action): action is ReactNode => action != null)
    const showFooter =
        props.footerOverride != null ||
        orderedActions.length > 0 ||
        footerEndActions.length > 0
    const resolvedMinHeight =
        props.minHeight ??
        (props.mode === 'chat-thread-composer' && props.appearance !== 'chat'
            ? UNIFIED_CHAT_THREAD_COMPOSER_MIN_HEIGHT
            : UNIFIED_CHAT_COMPOSER_MIN_HEIGHT)
    if (props.appearance === 'chat') {
        return (
            <ComposerSurface data-editor-container="">
                <div
                    ref={setBodyElement}
                    onMouseDownCapture={handleBodyMouseDown}
                    className={cn(
                        'max-h-72 min-h-18 w-full min-w-0 overflow-x-hidden overflow-y-auto px-4 pt-3 pb-2 text-base leading-relaxed sm:text-sm',
                        CHAT_DOCUMENT_CLASS_NAME,
                    )}
                    style={{
                        minHeight: props.isMobile
                            ? props.mobileMinHeight
                            : props.minHeight,
                    }}
                >
                    {props.children}
                </div>
                {props.footerOverride != null ? (
                    <div className="px-3 pb-3">{props.footerOverride}</div>
                ) : showFooter ? (
                    <div className="flex min-w-0 items-center justify-between gap-2 px-3 pb-3">
                        <div className="flex min-w-0 items-center gap-1">
                            {orderedActions.map((action, index) => (
                                <Fragment key={index}>{action}</Fragment>
                            ))}
                            {props.voiceAction}
                        </div>
                        <div className="flex min-w-0 items-center justify-end gap-2">
                            {props.modelSelector}
                            {props.primaryAction}
                        </div>
                    </div>
                ) : null}
            </ComposerSurface>
        )
    }
    return (
        <Composer
            render={<div />}
            submitOnEnter="never"
            data-editor-container=""
            style={{
                minHeight: isNoteComposer
                    ? props.minHeight
                    : props.isMobile
                      ? (props.mobileMinHeight ?? '80px')
                      : props.editMode === 'view'
                        ? props.mode === 'chat-composer'
                            ? '110px'
                            : '80px'
                        : resolvedMinHeight,
                maxHeight: isNoteComposer
                    ? undefined
                    : props.mode !== 'search-composer'
                      ? '300px'
                      : props.isMobile
                        ? '110px'
                        : props.editMode === 'view'
                          ? '150px'
                          : 'none',
            }}
            className={cn(
                'w-full items-stretch overflow-hidden',
                isNoteComposer &&
                    'bg-input/32 has-focus-visible:border-input! has-focus-visible:ring-0!',
                isNoteComposer && showFooter && 'pb-0',
            )}
        >
            <div
                onMouseDownCapture={handleBodyMouseDown}
                className={cn(
                    'flex w-full min-w-0 flex-1 flex-col',
                    BLANK_LINES_CLASS_NAME,
                    !isNoteComposer && 'p-3',
                )}
                ref={setBodyElement}
            >
                {props.children}
            </div>
            {showFooter ? (
                <ComposerActions
                    className={isNoteComposer ? 'mx-3 mb-3' : undefined}
                    style={{ paddingInline: props.footerHorizontalPadding }}
                >
                    {props.footerOverride ?? (
                        <>
                            <ComposerActionGroup>
                                {orderedActions.map((action, index) => (
                                    <Fragment key={index}>{action}</Fragment>
                                ))}
                            </ComposerActionGroup>
                            <ComposerActionGroup align="end">
                                {footerEndActions.map((action, index) => (
                                    <Fragment key={index}>{action}</Fragment>
                                ))}
                            </ComposerActionGroup>
                        </>
                    )}
                </ComposerActions>
            ) : null}
        </Composer>
    )
}
const getOrderedActions = (props: UnifiedComposerProps): ReactNode[] => {
    if (props.mode === 'search-composer') {
        return [props.modeToggle, props.filtersAction].filter(
            (action): action is ReactNode => action != null,
        )
    }
    if (props.mode === 'chat-composer') {
        return [
            props.modeToggle,
            props.mentionAction,
            props.webResultsAction,
            props.tagAction,
            props.shareAction,
        ].filter((action): action is ReactNode => action != null)
    }
    return [
        props.mentionAction,
        props.webResultsAction,
        props.tagAction,
        props.shareAction,
    ].filter((action): action is ReactNode => action != null)
}
