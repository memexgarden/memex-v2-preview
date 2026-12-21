import { Button } from '@/features/core/ui/coss/button'
import '@/features/core/ui/app.css'
import { createRoot } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { ThemeProvider } from '@/features/ui-theme/provider'
import { MemexThemeProvider } from '@/features/ui-theme/memex-theme-provider'
import AuthPage from '@/features/auth/ui/auth-page'
import type { UserDoc } from '@app/common/features/users/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    getMemexUserAvatarUrl,
    getMemexUserBannerUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import {
    ExtUIContextProvider,
    useUIContext,
} from '@/ui-scripts/context-provider'
import { FontLoader } from '@/features/ui-theme/font-loader'
import { OptionsContextProvider } from '@/options-script/context-provider'
import { setupWebPlatformContext } from '../web-platform-setup'
import type { OptionsContextType } from '@/options-script/types'
import { FullPageLoadingFallback } from '@/features/auth/ui/full-page-loading'
import { useResolvedImageCandidate } from '@/features/image-support/ui/use-resolved-image-candidate'
import { UserProfileEditForm } from '@/features/user-profile/ui/profile-edit-form'
import { isLifetimeBillingPlan } from '@app/common/features/entitlements/plan-catalog'
import {
    AuthEntryLogic,
    type RetainReaderNotesProfileStepState,
} from './auth-entry-logic'
import { RetainReaderNotesProfileLogic } from './retain-reader-notes-profile-logic'
import {
    Card,
    CardHeader,
    CardTitle,
    CardPanel,
} from '@/features/core/ui/coss/card'
function getUserDisplayName(user: UserDoc | null | undefined): string {
    return user?.name?.trim() || 'Anonymous User'
}
function getUserInitials(user: UserDoc | null | undefined): string {
    return getUserDisplayName(user)
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join('')
}
function RetainReaderNotesProfileStep(
    props: Omit<OptionsContextType, 'globalState'> &
        RetainReaderNotesProfileStepState,
) {
    const globalState = useLogicState(props.globalLogic)
    const user = globalState.user
    const inputs1 = {
        events: props.events,
        uiCapabilities: props.uiCapabilities,
        shadowRoot: props.shadowRoot,
        userProfileImageService: props.services.userProfileImage,
        user: user ?? null,
        returnPath: props.returnPath,
    }
    const { logic, state } = useLogic({
        LogicClass: RetainReaderNotesProfileLogic,
        deps: {
            services: props.services,
            globalLogic: props.globalLogic,
            bgModules: props.bgModules,
            storage: props.storage,
            browserWindow: window,
        },
        inputs: inputs1,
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
    const hasBlockingMemexHandleValidation =
        !state.memexHandleValidation.isValid
    if (user == null) {
        return <FullPageLoadingFallback />
    }
    return (
        <div className="flex min-h-screen items-center justify-center p-4">
            <Card className="w-full max-w-xl overflow-hidden">
                <CardHeader className="flex items-center justify-between">
                    <CardTitle className="min-w-0 flex-auto" render={<h1 />}>
                        Choose your reader name
                    </CardTitle>
                    <Button
                        disabled={
                            state.updateUserProfileState === 'running' ||
                            hasBlockingMemexHandleValidation
                        }
                        onClick={() => {
                            void logic.saveAndReturnToReader()
                        }}
                        variant={'default'}
                        size={'sm'}
                    >
                        {state.updateUserProfileState === 'running'
                            ? 'Saving...'
                            : 'Continue'}
                    </Button>
                </CardHeader>
                <CardPanel className="overflow-auto">
                    <div className="flex flex-col gap-4">
                        <UserProfileEditForm
                            userDisplayName={getUserDisplayName(user)}
                            userInitials={getUserInitials(user)}
                            avatarSrc={profileAvatarSrc}
                            bannerSrc={profileBannerSrc}
                            email={user.email}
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
                            profileEditError={state.profileEditError}
                            isLifetimePlan={isLifetimeBillingPlan(
                                user.entitlements?.currentPlanId,
                            )}
                            currentUserId={user.id}
                            currentMemexHandle={user.memexHandle ?? null}
                            checkMemexHandleAvailability={
                                props.bgModules.userProfile
                                    .checkMemexHandleAvailability
                            }
                            onMemexHandleValidationChange={
                                logic.setMemexHandleValidation
                            }
                            uploadUserAvatarState={state.uploadUserAvatarState}
                            uploadUserBannerState={state.uploadUserBannerState}
                            fetchXProfileState={state.fetchXProfileState}
                            unlinkXProfileState={state.unlinkXProfileState}
                            avatarFileInputRef={logic.avatarFileInputRef}
                            bannerFileInputRef={logic.bannerFileInputRef}
                            defaultSocialLinksOpen={false}
                            onAvatarClick={logic.openAvatarFilePicker}
                            onBannerClick={logic.openBannerFilePicker}
                            onAvatarFileChange={(event) => {
                                void logic.handleAvatarFileChange(event)
                            }}
                            onBannerFileChange={(event) => {
                                void logic.handleBannerFileChange(event)
                            }}
                            onDisplayNameChange={logic.setEditDisplayName}
                            onBioChange={logic.setEditBio}
                            onMemexHandleChange={logic.setEditMemexHandle}
                            onSocialLinkChange={logic.setEditSocialLink}
                            onOtherSocialLinkChange={
                                logic.setEditOtherSocialLink
                            }
                            onAddOtherSocialLink={logic.addEditOtherSocialLink}
                            onRemoveOtherSocialLink={
                                logic.removeEditOtherSocialLink
                            }
                            onFetchProfileFromX={() => {
                                void logic.fetchProfileFromX()
                            }}
                            onUnlinkProfileFromX={() => {
                                void logic.unlinkProfileFromX()
                            }}
                            onLifetimeHandleUpgrade={
                                logic.requestLifetimeHandleUpgrade
                            }
                        />
                    </div>
                </CardPanel>
            </Card>
        </div>
    )
}
function AuthEntryPage(props: OptionsContextType) {
    const { globalLogic } = useUIContext()
    const globalState = useLogicState(
        globalLogic as OptionsContextType['globalLogic'],
    )
    const hasUser = !!globalState.user
    const inputs2 = {
        events: props.events,
        uiCapabilities: props.uiCapabilities,
        shadowRoot: props.shadowRoot,
    }
    const { logic, state } = useLogic({
        LogicClass: AuthEntryLogic,
        deps: {
            browserWindow: window,
            services: props.services,
            bgModules: props.bgModules,
            storage: props.storage,
            globalLogic: globalLogic as OptionsContextType['globalLogic'],
        },
        inputs: inputs2,
    })
    if (
        (state.completeAuthState === 'running' ||
            state.completeAuthState === 'success') &&
        state.retainReaderNotesProfileStep == null
    ) {
        return <FullPageLoadingFallback />
    }
    if (state.retainReaderNotesProfileStep != null) {
        return (
            <RetainReaderNotesProfileStep
                {...props}
                globalLogic={globalLogic as OptionsContextType['globalLogic']}
                events={globalLogic.events}
                returnPath={state.retainReaderNotesProfileStep.returnPath}
            />
        )
    }
    if (logic.isAuthRelayPage(hasUser)) {
        return <FullPageLoadingFallback />
    }
    return (
        <AuthPage
            {...props}
            skipTutorialRedirect={logic.isAuthRelayPage(hasUser)}
            disableSuccessState
            onSuccess={logic.handleAuthSuccess}
        />
    )
}
async function bootAuthPage() {
    const container = document.getElementById('app')
    const root = createRoot(container!)
    const bootTheme =
        document.documentElement.dataset.memexTheme === 'light'
            ? 'light'
            : 'dark'
    root.render(
        <OverlayEnvironmentProvider anchor={container!}>
            <ThemeProvider defaultTheme={bootTheme}>
                <FontLoader />
                <FullPageLoadingFallback />
            </ThemeProvider>
        </OverlayEnvironmentProvider>,
    )
    const context = await setupWebPlatformContext()
    root.render(
        <OverlayEnvironmentProvider anchor={container!}>
            <ExtUIContextProvider {...context} globalState={undefined}>
                <OptionsContextProvider>
                    <MemexThemeProvider
                        defaultTheme="dark"
                        iconsService={context.services.icons}
                    >
                        <FontLoader />
                        <AuthEntryPage {...context} />
                    </MemexThemeProvider>
                </OptionsContextProvider>
            </ExtUIContextProvider>
        </OverlayEnvironmentProvider>,
    )
}
bootAuthPage()
