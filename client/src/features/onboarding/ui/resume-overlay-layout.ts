import type { ReactNode } from '@/features/core/logic/react-types'

export const ONBOARDING_PROGRESS_OVERLAY_Z_INDEX = 10003
export const ONBOARDING_PROGRESS_OVERLAY_BOTTOM_OFFSET_PX = 50
export type TutorialOption = {
    id: string
    title: string
    instruction: ReactNode
    hotkey?: string[]
    url: string
    state: 'completed' | 'in_progress' | 'upcoming'
}
export type OverlayCardPosition = 'bottom-left' | 'bottom-right'

export function getDefaultExpandedOptionId(
    options: TutorialOption[],
): string | null {
    if (options.length === 1) {
        return options[0].id
    }

    return (
        options.find((option) => option.state === 'in_progress')?.id ??
        options.find((option) => option.state !== 'completed')?.id ??
        null
    )
}
