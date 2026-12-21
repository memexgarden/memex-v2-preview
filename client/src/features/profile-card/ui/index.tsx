import { cn } from '@/features/core/ui/coss/lib/utils'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import type { ReactNode } from 'react'
import { ProfileCard } from '@/features/profile-card/common-exports'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import {
    PreviewCard,
    PreviewCardPopup,
} from '@/features/core/ui/coss/preview-card'
import {
    useOverlay,
    type Placement,
} from '@/features/core/ui/components/overlay'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useResolvedImageCandidateWithBgModules } from '@/ui-scripts/ui-capabilities'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ProfileCardLogic } from './profile-card-logic'
export interface ProfileCardTriggerProps {
    userId?: string | null
    fallbackName?: string | null
    children?: ReactNode
    placement?: Placement
    className?: string
}
export const ProfileCardTrigger = ({
    userId,
    fallbackName,
    children,
    placement = 'bottom-start',
    className,
}: ProfileCardTriggerProps) => {
    const context = useUIContext()
    const normalizedUserId = userId?.trim() || null
    const globalState = useLogicState(context.globalLogic)
    const cachedProfile = normalizedUserId
        ? (globalState.publicUserProfilesById[normalizedUserId] ?? null)
        : null
    const { logic, state } = useLogic({
        LogicClass: ProfileCardLogic,
        deps: {
            globalLogic: context.globalLogic,
            errorHandling: context.bgModules.errorHandling,
        },
        inputs: { userId, cachedProfile },
    })
    const { setTargetElement } = logic
    const loadedProfile =
        state.profileState?.userId === normalizedUserId
            ? state.profileState.profile
            : null
    const resolvedProfile = cachedProfile ?? loadedProfile
    const hasLoadError =
        !resolvedProfile &&
        state.profileState?.userId === normalizedUserId &&
        state.loadError != null
    const avatarUrl = normalizedUserId
        ? getMemexUserAvatarUrl(
              normalizedUserId,
              context.services.runtimeConfig,
          )
        : undefined
    const { resolvedSrc: avatarSrc } = useResolvedImageCandidateWithBgModules(
        avatarUrl,
        context.bgModules,
        {
            enabled: state.isOpen && normalizedUserId != null,
            maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
        },
    )
    const overlay = useOverlay({
        kind: 'preview-card',
        isOpen: state.isOpen && normalizedUserId != null,
        targetRef: state.targetElement,
        placement,
        offset: 8,
        closeOnClickOutside: false,
        portalContainer: context.shadowRoot ?? undefined,
        onClose: logic.closeCard,
        onSurfaceElementChange: logic.handleSurfaceElementChange,
        restoreFocus: false,
    })
    return (
        <>
            <span
                ref={setTargetElement}
                onMouseEnter={logic.scheduleOpen}
                onMouseLeave={logic.scheduleClose}
                className={cn(className, 'inline-flex min-w-0')}
            >
                {children}
            </span>
            {state.isOpen && normalizedUserId ? (
                <PreviewCard {...overlay.rootProps}>
                    <PreviewCardPopup
                        anchor={state.targetElement}
                        align={overlay.positionProps.align}
                        sideOffset={overlay.positionProps.sideOffset}
                        portalProps={overlay.portalProps}
                        {...overlay.popupProps}
                        className="w-70 overflow-hidden"
                    >
                        {hasLoadError ? (
                            <Alert variant="error">
                                <AlertDescription>
                                    Could not load this profile. Open the card
                                    again to retry.
                                </AlertDescription>
                            </Alert>
                        ) : (
                            <ProfileCard
                                profile={resolvedProfile}
                                SourceIcon={
                                    context.uiCapabilities.icons.SourceIcon
                                }
                                userId={normalizedUserId}
                                avatarSrc={avatarSrc}
                                fallbackName={fallbackName}
                                isLoading={
                                    state.loadState === 'running' &&
                                    !resolvedProfile
                                }
                            />
                        )}
                    </PreviewCardPopup>
                </PreviewCard>
            ) : null}
        </>
    )
}
