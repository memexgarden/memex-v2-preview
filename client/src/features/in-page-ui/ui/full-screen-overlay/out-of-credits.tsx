import type { FC } from 'react'

import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import Icon from '@/features/icons/icon'

export interface OutOfCreditsOverlayProps {
    onAddCredits: () => void
}

export const OutOfCreditsOverlay: FC<OutOfCreditsOverlayProps> = ({
    onAddCredits,
}) => {
    return (
        <div
            className={
                'p-8 w-105 max-w-full flex flex-col items-center justify-center gap-4 text-center'
            }
        >
            <span aria-hidden="true">
                <Icon icon="memexLogoSolid" originalImage />
            </span>
            <h2>You're out of credits</h2>
            <p>
                Add credits to keep saving. You can still search your library
                and add notes and highlights to anything you have already saved.
            </p>
            <ButtonComponent variant="default" onClick={onAddCredits}>
                {'Add credits'}
            </ButtonComponent>
        </div>
    )
}
