import type React from 'react'
import {
    Avatar as StockAvatar,
    AvatarImage,
    AvatarFallback,
} from '@/features/core/ui/coss/avatar'
import { Button } from '@/features/core/ui/coss/button'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import {
    PreviewCard,
    PreviewCardPopup,
} from '@/features/core/ui/coss/preview-card'
import { useOverlay } from '../overlay'
import { LazyTooltip } from '../lazy-tooltip'
import type { Placement } from '../overlay'

import type { PublicUserProfile } from '../../../../../../../common/src/features/users/cloud-functions/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import { UserProfileIdentityLogic } from './logic'

export type UserProfileIdentityComponent = 'avatar' | 'displayName'

export interface AvatarProps extends React.HTMLAttributes<HTMLSpanElement> {
    render?: React.ComponentProps<typeof StockAvatar>['render']
    avatarSrc?: string
    name: string
    fallback?: React.ReactNode
    fallbackTestId?: string
}

export function Avatar({
    avatarSrc,
    name,
    fallback,
    fallbackTestId,
    ...props
}: AvatarProps) {
    const imageSrc = getResolvedAvatarSrc(avatarSrc)
    return (
        <StockAvatar {...props}>
            {imageSrc ? <AvatarImage src={imageSrc} alt={name} /> : null}
            <AvatarFallback
                data-initial={
                    fallback == null ? getFallbackInitial(name) : undefined
                }
                data-testid={fallbackTestId}
                role="img"
                aria-label={name}
            >
                {fallback ?? getFallbackInitial(name)}
            </AvatarFallback>
        </StockAvatar>
    )
}

function getResolvedAvatarSrc(src?: string) {
    return src?.startsWith('data:') || src?.startsWith('blob:')
        ? src
        : undefined
}

type RenderProfileCard = (params: {
    profile: PublicUserProfile | null
    userId: string
    avatarSrc?: string
    fallbackName?: string | null
    isLoading: boolean
}) => React.ReactNode

export type UserProfileIdentityProps = {
    userId: string
    componentsToShow?: UserProfileIdentityComponent[]
    cache: Record<string, PublicUserProfile>
    requestProfile?: (userId: string) => Promise<PublicUserProfile | null>
    fallbackName?: string | null
    avatarSrc?: string
    useDefaultAvatarSrc?: boolean
    avatarFallbackTestId?: string
    className?: string
    title?: string
    ['data-testid']?: string
    placement?: Placement
    portalContainer?: HTMLElement | ShadowRoot
} & (
    | { enablePopup: true; renderProfileCard: RenderProfileCard }
    | { enablePopup?: false; renderProfileCard?: RenderProfileCard }
)

export function UserProfileIdentity({
    userId,
    componentsToShow = ['avatar', 'displayName'],
    enablePopup,
    cache,
    requestProfile,
    fallbackName,
    avatarSrc,
    avatarFallbackTestId,
    className,
    title,
    'data-testid': testId,
    placement = 'bottom-start',
    portalContainer,
    renderProfileCard,
}: UserProfileIdentityProps) {
    const { bgModules } = useUIContext()
    const normalizedUserId = userId.trim()
    const cachedProfile = normalizedUserId ? cache[normalizedUserId] : null
    const inputs1 = {
        userId: normalizedUserId,
        enablePopup: enablePopup ?? false,
        cachedProfile,
        requestProfile,
    }
    const { logic, state } = useLogic({
        LogicClass: UserProfileIdentityLogic,
        deps: { bgModules },
        inputs: inputs1,
    })
    const { setTargetElement } = logic
    const loadedProfile =
        state.loadedProfileUserId === normalizedUserId
            ? state.loadedProfile
            : null
    const resolvedProfile = cachedProfile ?? loadedProfile
    const displayName =
        resolvedProfile?.name?.trim() ||
        fallbackName?.trim() ||
        'Anonymous User'
    const resolvedAvatarSrc = getResolvedAvatarSrc(avatarSrc)
    const shouldShowAvatar = componentsToShow.includes('avatar')
    const shouldShowDisplayName = componentsToShow.includes('displayName')

    const o = useOverlay({
        kind: 'preview-card',
        isOpen: enablePopup === true && state.isOpen,
        onClose: logic.close,
        targetRef: state.targetElement,
        placement,
        offset: 8,
        portalContainer,
        closeOnClickOutside: false,
        restoreFocus: false,
    })
    if (!normalizedUserId || (!shouldShowAvatar && !shouldShowDisplayName)) {
        return null
    }

    const content = (
        <span
            className="inline-flex min-w-0 items-center gap-2"
            data-testid="user-profile-identity-content"
        >
            {shouldShowAvatar ? (
                <Avatar
                    name={shouldShowDisplayName ? '' : displayName}
                    avatarSrc={resolvedAvatarSrc}
                    fallback={getFallbackInitial(displayName)}
                    fallbackTestId={avatarFallbackTestId}
                    aria-hidden={shouldShowDisplayName ? 'true' : undefined}
                    data-testid="user-profile-identity-avatar"
                />
            ) : null}
            {shouldShowDisplayName ? (
                <span
                    className="truncate"
                    data-testid="user-profile-identity-display-name"
                >
                    {displayName}
                </span>
            ) : null}
        </span>
    )

    const interactionProps = enablePopup
        ? {
              onMouseEnter: logic.scheduleOpen,
              onMouseLeave: logic.scheduleClose,
              onFocus: logic.handleFocus,
              onBlur: logic.handleBlur,
              onClick: logic.open,
          }
        : {}

    const trigger = enablePopup ? (
        <Button
            variant="ghost"
            size={shouldShowDisplayName ? 'default' : 'icon'}
            ref={setTargetElement}
            className={className}
            data-testid={testId}
            title={title}
            aria-label={displayName}
            {...interactionProps}
        >
            {content}
        </Button>
    ) : (
        <LazyTooltip
            content={title}
            render={
                <span
                    ref={setTargetElement}
                    className={className}
                    data-testid={testId}
                    tabIndex={enablePopup ? 0 : undefined}
                    role={enablePopup ? 'button' : undefined}
                    aria-label={enablePopup ? displayName : undefined}
                    {...interactionProps}
                />
            }
        >
            {content}
        </LazyTooltip>
    )

    return (
        <PreviewCard {...o.rootProps}>
            {trigger}
            {enablePopup ? (
                <PreviewCardPopup
                    anchor={state.targetElement}
                    align={o.positionProps.align}
                    sideOffset={o.positionProps.sideOffset}
                    portalProps={o.portalProps}
                    {...o.popupProps}
                    onMouseEnter={logic.keepOpen}
                    onMouseLeave={logic.close}
                >
                    {state.loadProfileState === 'error' && !resolvedProfile ? (
                        <Alert variant="error">
                            <AlertDescription>
                                Could not load the profile.
                            </AlertDescription>
                        </Alert>
                    ) : (
                        renderProfileCard({
                            profile: resolvedProfile,
                            userId: normalizedUserId,
                            avatarSrc: resolvedAvatarSrc,
                            fallbackName: displayName,
                            isLoading:
                                state.loadProfileState === 'running' &&
                                !resolvedProfile,
                        })
                    )}
                </PreviewCardPopup>
            ) : null}
        </PreviewCard>
    )
}

function getFallbackInitial(displayName: string): string {
    return displayName.trim().charAt(0).toUpperCase() || '?'
}
