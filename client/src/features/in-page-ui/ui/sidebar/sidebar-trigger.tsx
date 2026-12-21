import type { SidebarCurrentPageNotesState } from './sidebar-current-page-notes-logic'
import { useLogic } from '@/features/core/logic/use-logic'
import { SidebarTriggerLogic } from './sidebar-trigger-logic'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import { CommentIcon, HeartIcon, UsersIcon } from '@/features/icons'

export function SidebarTrigger({
    triggerPosition,
    triggerSize,
    openActionRibbon,
    notes,
    isPageSaved,
}: {
    triggerPosition: 'top' | 'bottom'
    triggerSize: 'small' | 'medium' | 'large'
    openActionRibbon: () => void
    notes: SidebarCurrentPageNotesState
    isPageSaved: boolean
}) {
    const { state } = useLogic({
        LogicClass: SidebarTriggerLogic,
        deps: {},
        inputs: {
            position: triggerPosition,
            isPageSaved,
            noteCount: notes.noteCount,
        },
    })
    if (notes.pending && !isPageSaved) return null
    const { personalLabel, sharedLabel } = notes
    return (
        <div
            className={cn(
                'fixed right-2 z-1001 motion-safe:transition motion-safe:duration-200 motion-safe:ease-out',
                triggerPosition === 'top'
                    ? 'top-2 origin-bottom-right'
                    : 'bottom-2 origin-top-right',
                state.visible
                    ? 'pointer-events-auto motion-safe:starting:translate-x-4 motion-safe:starting:opacity-0'
                    : 'pointer-events-none opacity-0 motion-safe:translate-x-4 focus-within:pointer-events-auto motion-safe:focus-within:translate-x-0 focus-within:opacity-100',
                !state.visible &&
                    (triggerPosition === 'top'
                        ? 'motion-safe:rotate-12 motion-safe:focus-within:rotate-0'
                        : 'motion-safe:-rotate-12 motion-safe:focus-within:rotate-0'),
            )}
        >
            <div
                className={cn(
                    'relative rounded-full border bg-popover text-popover-foreground shadow-sm motion-safe:transition-transform motion-safe:duration-200',
                    state.visible
                        ? 'motion-safe:delay-75 motion-safe:ease-in-out motion-safe:starting:-translate-x-1'
                        : 'motion-safe:-translate-x-1 motion-safe:ease-out motion-safe:focus-within:translate-x-0',
                )}
            >
                <Button
                    aria-label="Open Memex actions"
                    aria-description={
                        notes.notesDescription ??
                        (isPageSaved ? 'Saved' : 'Not saved')
                    }
                    onClick={openActionRibbon}
                    onMouseEnter={openActionRibbon}
                    variant="ghost"
                    size={
                        notes.noteCount
                            ? triggerSize === 'small'
                                ? 'sm'
                                : triggerSize === 'large'
                                  ? 'lg'
                                  : 'default'
                            : triggerSize === 'small'
                              ? 'icon-sm'
                              : triggerSize === 'large'
                                ? 'icon-lg'
                                : 'icon'
                    }
                >
                    {notes.noteCount ? (
                        <span
                            className={cn(
                                'inline-flex items-center tabular-nums',
                                triggerSize === 'small'
                                    ? 'pointer-fine:-mr-1.5'
                                    : 'pointer-fine:-mr-2',
                            )}
                        >
                            {sharedLabel && (
                                <span
                                    role="img"
                                    aria-label={notes.sharedDescription}
                                    className="inline-flex max-w-20 items-center overflow-hidden motion-safe:transition-all motion-safe:duration-300 motion-safe:ease-in-out motion-safe:starting:max-w-0 motion-safe:starting:opacity-0"
                                >
                                    <span
                                        className={cn(
                                            'inline-flex shrink-0 items-center pl-0.5',
                                            personalLabel &&
                                                'mr-2.5 h-4 border-r pr-2.5',
                                        )}
                                    >
                                        <UsersIcon />
                                        <span className="ml-1.5">
                                            {sharedLabel}
                                        </span>
                                    </span>
                                </span>
                            )}
                            {personalLabel && (
                                <span
                                    role="img"
                                    aria-label={notes.personalDescription}
                                    className="inline-flex items-center pl-0.5"
                                >
                                    <CommentIcon />
                                    <span className="ml-1.5">
                                        {personalLabel}
                                    </span>
                                </span>
                            )}
                        </span>
                    ) : (
                        <span className="absolute inset-0 flex items-center justify-center">
                            {isPageSaved ? (
                                <HeartIcon
                                    size={
                                        triggerSize === 'small'
                                            ? 16
                                            : triggerSize === 'large'
                                              ? 20
                                              : 18
                                    }
                                    className="shrink-0"
                                    fill="currentColor"
                                />
                            ) : (
                                <Icon
                                    icon="memexLogo"
                                    size={
                                        triggerSize === 'small'
                                            ? 16
                                            : triggerSize === 'large'
                                              ? 20
                                              : 18
                                    }
                                />
                            )}
                        </span>
                    )}
                </Button>
            </div>
        </div>
    )
}
