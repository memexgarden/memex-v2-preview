import { useOverlay } from '@/features/core/ui/components/overlay'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Button } from '@/features/core/ui/coss/button'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { useRef } from 'react'

import {
    Dialog,
    DialogDescription,
    DialogHeader,
    DialogPanel,
    DialogPopup,
    DialogTitle,
} from '@/features/core/ui/coss/dialog'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    getMemexUserAvatarUrl,
    getMemexUserBannerUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import { useResolvedImageCandidate } from '@/features/image-support/ui/use-resolved-image-candidate'
import { UserProfileEditForm } from '@/features/user-profile/ui/profile-edit-form'
import { isLifetimeBillingPlan } from '@app/common/features/entitlements/plan-catalog'
import { ShareDisplayNameGateLogic } from './share-display-name-gate-logic'
import type { ShareDisplayNameGateOverlayProps } from './types'

export type { ShareDisplayNameGateOverlayProps } from './types'

function getUserDisplayName(params: { name?: string | null }): string {
    return params.name?.trim() || 'Anonymous User'
}

function getUserInitials(params: { name?: string | null }): string {
    const source = params.name?.trim() || 'Anonymous User'
    return source
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join('')
}

export function ShareDisplayNameGateOverlay(
    props: ShareDisplayNameGateOverlayProps,
) {
    const logicDependencies = {
        ...props,
        userProfileImageService: props.services.userProfileImage,
    }
    const globalState = useLogicState(props.globalLogic)
    const user = globalState.user
    const { logic, state } = useLogic({
        LogicClass: ShareDisplayNameGateLogic,
        deps: {
            services: logicDependencies.services,
            globalLogic: logicDependencies.globalLogic,
            bgModules: logicDependencies.bgModules,
            storage: logicDependencies.storage,
        },
        inputs: {
            user: user ?? null,
            events: logicDependencies.events,
            uiCapabilities: logicDependencies.uiCapabilities,
            shadowRoot: logicDependencies.shadowRoot,
            userProfileImageService: logicDependencies.userProfileImageService,
            isOpen: logicDependencies.isOpen,
            onCancel: logicDependencies.onCancel,
            onSaved: logicDependencies.onSaved,
            title: logicDependencies.title,
            description: logicDependencies.description,
            displayNameRequiredError:
                logicDependencies.displayNameRequiredError,
            cancelLabel: logicDependencies.cancelLabel,
            saveLabel: logicDependencies.saveLabel,
        },
    })
    const avatarFileInputRef = useRef<HTMLInputElement>(null)
    const bannerFileInputRef = useRef<HTMLInputElement>(null)
    const userDisplayName = getUserDisplayName({
        name: user?.name,
    })
    const userInitials = getUserInitials({
        name: user?.name,
    })
    const profileAvatarUrl = user?.id
        ? getMemexUserAvatarUrl(user.id, props.services.runtimeConfig)
        : null
    const profileBannerUrl = user?.id
        ? getMemexUserBannerUrl(user.id, props.services.runtimeConfig)
        : null
    const { resolvedSrc: profileAvatarSrc } = useResolvedImageCandidate(
        profileAvatarUrl ?? undefined,
        {
            maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
            refreshKey: state.avatarRefreshKey,
        },
    )
    const { resolvedSrc: profileBannerSrc } = useResolvedImageCandidate(
        profileBannerUrl ?? undefined,
        {
            maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
            refreshKey: state.bannerRefreshKey,
        },
    )
    const isLifetimePlan = isLifetimeBillingPlan(
        user?.entitlements?.currentPlanId,
    )
    const hasBlockingMemexHandleValidation =
        !state.memexHandleValidation.isValid
    const title = props.title ?? 'Add a display name to share'
    const cancelLabel = props.cancelLabel ?? 'Cancel'
    const saveLabel = props.saveLabel ?? 'Save'

    const dialogOverlay = useOverlay({
        kind: 'dialog',
        isOpen: props.isOpen,
        onClose: logic.close,
        shouldClose: logic.confirmClose,
        documentSurface: props.shadowRoot != null ? 'injected' : 'owned',
        portalContainer: props.shadowRoot,
    })
    if (!props.isOpen) {
        return (
            <>
                {null}
                <ConfirmationDialog logic={logic.plugins.confirmation} />
            </>
        )
    }

    return (
        <>
            {
                <Dialog
                    {...dialogOverlay.rootProps}
                    {...dialogOverlay.modalProps}
                >
                    <DialogPopup
                        {...dialogOverlay.popupProps}
                        {...dialogOverlay.focusProps}
                        portalProps={dialogOverlay.portalProps}
                        aria-label={title}
                        showCloseButton={false}
                    >
                        <DialogHeader className="flex-row items-center justify-between">
                            <DialogTitle>{title}</DialogTitle>
                            <div
                                className={
                                    'flex items-center justify-end gap-2 flex-none'
                                }
                            >
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={logic.cancel}
                                >
                                    {cancelLabel}
                                </Button>
                                <Button
                                    variant="default"
                                    size="sm"
                                    disabled={
                                        state.updateUserProfileState ===
                                            'running' ||
                                        hasBlockingMemexHandleValidation
                                    }
                                    onClick={() => {
                                        void logic.saveAndContinue()
                                    }}
                                >
                                    {state.updateUserProfileState === 'running'
                                        ? 'Saving...'
                                        : saveLabel}
                                </Button>
                            </div>
                        </DialogHeader>
                        <DialogPanel>
                            {props.description ? (
                                <DialogDescription>
                                    {props.description}
                                </DialogDescription>
                            ) : null}
                            <UserProfileEditForm
                                userDisplayName={userDisplayName}
                                userInitials={userInitials}
                                avatarSrc={profileAvatarSrc}
                                bannerSrc={profileBannerSrc}
                                email={user?.email}
                                showEmail={false}
                                hideMemexHandleUntilDisplayName
                                displayName={state.editDisplayName}
                                bio={state.editBio}
                                memexHandle={state.editMemexHandle}
                                twitterHandle={state.editTwitterHandle}
                                socialLinks={state.editSocialLinks}
                                savedOtherSocialLinkCount={
                                    state.savedEditOtherSocialLinkCount
                                }
                                profileEditError={
                                    state.profileEditError ??
                                    state.profileEditLoadError
                                }
                                isLifetimePlan={isLifetimePlan}
                                currentUserId={user?.id ?? null}
                                currentMemexHandle={user?.memexHandle ?? null}
                                checkMemexHandleAvailability={
                                    logic.checkMemexHandleAvailability
                                }
                                onMemexHandleValidationChange={
                                    logic.setMemexHandleValidation
                                }
                                uploadUserAvatarState={
                                    state.uploadUserAvatarState
                                }
                                uploadUserBannerState={
                                    state.uploadUserBannerState
                                }
                                fetchXProfileState={state.fetchXProfileState}
                                unlinkXProfileState={state.unlinkXProfileState}
                                avatarFileInputRef={avatarFileInputRef}
                                bannerFileInputRef={bannerFileInputRef}
                                defaultSocialLinksOpen={false}
                                onAvatarClick={() => {
                                    avatarFileInputRef.current?.click()
                                }}
                                onBannerClick={() => {
                                    bannerFileInputRef.current?.click()
                                }}
                                onAvatarFileChange={
                                    logic.handleAvatarFileChange
                                }
                                onBannerFileChange={
                                    logic.handleBannerFileChange
                                }
                                onDisplayNameChange={logic.setEditDisplayName}
                                onBioChange={logic.setEditBio}
                                onMemexHandleChange={logic.setEditMemexHandle}
                                onSocialLinkChange={logic.setEditSocialLink}
                                onOtherSocialLinkChange={
                                    logic.setEditOtherSocialLink
                                }
                                onAddOtherSocialLink={
                                    logic.addEditOtherSocialLink
                                }
                                onRemoveOtherSocialLink={
                                    logic.removeEditOtherSocialLink
                                }
                                onFetchProfileFromX={() => {
                                    void logic.fetchProfileFromX()
                                }}
                                onUnlinkProfileFromX={() => {
                                    void logic.unlinkProfileFromX()
                                }}
                                onLifetimeHandleUpgrade={() => {
                                    void logic.requestLifetimeHandleUpgrade()
                                }}
                            />
                        </DialogPanel>
                    </DialogPopup>
                </Dialog>
            }
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </>
    )
}
