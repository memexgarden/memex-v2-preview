// Ported from T3 Code bb18f08c, apps/web/src/components/chat/TimelineUserMessageRow.tsx
// (the steer row and UserMessageIntentMarker). Copyright (c) 2026 T3 Tools Inc.,
// MIT; see ./t3code.LICENSE. Memex keeps no read receipt for a steer, so the
// "waiting to be read" state is left out.
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { Redo2Icon } from '@/features/icons'
import type { SteeredMessage } from './steered-messages'

export function SteeredMessagesList(props: { messages: SteeredMessage[] }) {
    if (props.messages.length === 0) return null
    return (
        <div className="flex flex-col gap-3 py-2">
            {props.messages.map((message) => (
                <div
                    key={message.id}
                    role="group"
                    aria-label="Steered message"
                    data-user-message-intent="steer"
                    className="flex flex-col items-end gap-1"
                >
                    <LazyTooltip
                        render={
                            <div className="me-1 flex items-center justify-end gap-1 text-muted-foreground text-xs leading-none" />
                        }
                        content={'Steered the active turn'}
                    >
                        <Redo2Icon aria-hidden="true" className="size-3" />
                        Steer
                    </LazyTooltip>
                    <div className="w-fit max-w-4/5 rounded-2xl bg-muted px-3 py-2 text-sm leading-relaxed">
                        <p className="whitespace-pre-wrap wrap-anywhere">
                            {message.text}
                        </p>
                    </div>
                </div>
            ))}
        </div>
    )
}
