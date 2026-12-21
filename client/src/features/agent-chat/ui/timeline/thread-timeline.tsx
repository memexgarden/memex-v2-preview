import type { ComponentProps, ReactNode } from 'react'
import { ChatMarkdown } from '../markdown/chat-markdown'
import { AgentRunActivity } from './agent-run-activity'
import { MessagesTimeline } from './messages-timeline'
import type { TimelineRow } from './timeline-logic'

/** The parts that only rows of a running thread render. */
const threadTimelineParts = { ChatMarkdown, AgentRunActivity }

export type ThreadTimelineParts = typeof threadTimelineParts

export type ThreadTimelineProps = Omit<
    ComponentProps<typeof MessagesTimeline>,
    'renderRow'
> & {
    renderRow: (
        row: TimelineRow,
        index: number,
        findQuery: string,
        parts: ThreadTimelineParts,
    ) => ReactNode
}

/**
 * The message list of a thread with sent messages. It loads on demand with
 * the markdown renderer and the run activity, which its rows get as `parts`.
 */
export function ThreadTimeline({ renderRow, ...props }: ThreadTimelineProps) {
    return (
        <MessagesTimeline
            {...props}
            renderRow={(row, index, findQuery) =>
                renderRow(row, index, findQuery, threadTimelineParts)
            }
        />
    )
}
