import { cn } from '@/features/core/ui/coss/lib/utils'
import type { ReactNode } from 'react'

import type { OnboardingSubstepId } from '@app/common/features/onboarding/types'

/** Preserves the onboarding target layout. */
export const OnboardingStepHighlight = ({
    children,
    className,
}: {
    substepIds: OnboardingSubstepId[]
    children: ReactNode
    className?: string
    /** Unused by this layout wrapper. */
    glow?: boolean
}) => {
    return <div className={cn('contents', className)}>{children}</div>
}
