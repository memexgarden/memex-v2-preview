import {
    CardDescription,
    CardFooter,
    CardHeader,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { FullPageLoadingFallback } from '@/features/auth/ui/full-page-loading'
import { Fragment, lazy, Suspense, type ReactNode } from 'react'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import { getMemexWebRuntimeConfig } from '@/setup/api-url'
import { useLocation, useNavigate } from 'react-router-dom'
import { SupportedContentIcons } from '@/features/core/ui/components/supported-content-pills'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import Icon from '@/features/icons/icon'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { McpSetupStep } from './mcp-setup'
import { McpSetupStepLogic } from './mcp-setup/logic'
import {
    GetStartedPageLogic,
    type GetStartedPageDeps,
    MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT,
    type QuestionnairePageId,
} from './logic'
import { ArrowLeftIcon, ArrowRightIcon } from '@/features/icons'
import {
    ENTRANCE_CLASS_NAME,
    PreviousButton,
    StepLayout,
    renderAnimatedQuestionTitle,
    renderQuestionDescription,
} from './step-layout'

const QUESTIONNAIRE_PAGE_TITLES: Record<QuestionnairePageId, string> = {
    'mcp-setup': 'Let your agents talk to Memex',
    'browser-extension': 'Save, annotate & summarize without context switches',
}
const SAVE_ANYTHING_IMAGE_SRC =
    '/public/files/images/mobile-onboarding-save-anything.webp'
function answerPanelClassName(_options?: {
    fitContent?: boolean
    mobileQuestionnaire?: boolean
}): string {
    return 'flex w-full min-w-0 flex-col gap-5.5'
}
/** The MCP step owns the agent choice, so Previous returns to the agent list before it leaves the step. */
function McpSetupQuestionnairePage(props: {
    title: ReactNode
    canGoToPreviousPage: boolean
    onPreviousPage: () => void
    onNext: () => void
    nextLabel: string
    notice: string | null
    isMobile: boolean
}) {
    const { bgModules } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: McpSetupStepLogic,
        deps: { bgModules },
    })
    const isChoosingSetup = state.providerId != null
    return (
        <StepLayout
            mobile={props.isMobile}
            prompt={props.title}
            previous={
                isChoosingSetup || props.canGoToPreviousPage ? (
                    <PreviousButton
                        mobile={props.isMobile}
                        onClick={
                            isChoosingSetup
                                ? logic.goBack
                                : props.onPreviousPage
                        }
                    />
                ) : null
            }
            notices={
                props.notice ? (
                    <p
                        role={'alert'}
                        className={'m-0 text-sm text-warning-foreground'}
                    >
                        {props.notice}
                    </p>
                ) : null
            }
            action={
                <Button variant={'default'} onClick={props.onNext}>
                    {props.nextLabel}
                </Button>
            }
        >
            <section className={answerPanelClassName()}>
                <McpSetupStep logic={logic} state={state} />
            </section>
        </StepLayout>
    )
}
const InstanceSetupGate = lazy(() =>
    import('./self-hosted-setup').then((module) => ({
        default: module.InstanceSetupGate,
    })),
)
const runtime = getMemexWebRuntimeConfig()
const isSelfHostedInstance =
    runtime != null && runtime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN

/** A self-hosted instance's admin sets up the instance first; then everyone gets the personal steps. */
export default function GetStartedRoute(deps: GetStartedPageDeps) {
    if (!isSelfHostedInstance) return <GetStartedPage {...deps} />
    return (
        <Suspense fallback={<FullPageLoadingFallback />}>
            <InstanceSetupGate>
                <GetStartedPage {...deps} />
            </InstanceSetupGate>
        </Suspense>
    )
}

function GetStartedPage({
    startKindleImportLogin,
    preloadDashboard,
}: GetStartedPageDeps) {
    const context = useUIContext()
    const navigate = useNavigate()
    const location = useLocation()
    const globalState = useLogicState(context.globalLogic)
    const user = globalState.user
    const hasAuthSession = globalState.hasAuthSession
    const websiteInputs1: ConstructorParameters<
        typeof GetStartedPageLogic
    >[0]['initialInputs'] = {
        context,
        location,
        navigate,
        user,
        hasAuthSession,
    }
    const { logic: pageLogic, state: pageState } = useLogic({
        LogicClass: GetStartedPageLogic,
        deps: { startKindleImportLogin, preloadDashboard },
        inputs: websiteInputs1,
    })
    const {
        currentQuestionPage,
        currentMobileFeatureIntroductionPage,
        validationErrors,
    } = pageState
    const {
        isMobile,
        isKindleImportInstallStep,
        isMobileAppStep,
        isIntegrationsStep,
        shouldRedirectGetStartedToDashboard,
        shouldShowMobileFeatureIntroduction,
        extensionInstalled,
        previousStepId,
        currentStepContinueLabel,
        currentQuestionnairePageId,
        questionnairePageCount,
        questionnaireContinueLabel,
    } = pageLogic.getView(pageState, websiteInputs1)
    const {
        handleInstallExtension,
        handleRefreshAfterInstall,
        handlePreviousOnboardingWebsiteStep,
        handleContinueMobileApp,
        handleContinueIntegrations,
        handlePreviousMobileFeatureIntroduction,
        handleNextMobileFeatureIntroduction,
        handlePrevious,
        handleNext,
        openIosAppStore,
        openAndroidAppStore,
        openApiDocs,
    } = pageLogic
    const questionPageTitle =
        QUESTIONNAIRE_PAGE_TITLES[currentQuestionnairePageId]
    if (shouldRedirectGetStartedToDashboard) {
        return <FullPageLoadingFallback />
    }
    if (isKindleImportInstallStep) {
        return (
            <StepLayout
                mobile={isMobile}
                prompt={
                    <>
                        {renderAnimatedQuestionTitle(
                            'Install Memex to connect Kindle',
                            isMobile,
                        )}
                        {renderQuestionDescription(
                            'Kindle sync runs from the browser extension using your Amazon session.',
                        )}
                    </>
                }
            >
                <div
                    data-testid={'kindle-install-extension-screen'}
                    className={
                        'w-full min-w-0 md:col-start-1 md:row-start-1 md:max-w-155 md:justify-self-end'
                    }
                >
                    <CardHeader>
                        <CardTitle render={<h2 />}>
                            Add Memex to your browser
                        </CardTitle>
                        <CardDescription>
                            Install the extension, then return here and refresh
                            this page. We will route you straight to Kindle so
                            you can sign in and enable background highlight
                            sync.
                        </CardDescription>
                    </CardHeader>
                    <CardFooter>
                        <div className="flex flex-wrap gap-3">
                            <Button
                                variant={'default'}
                                onClick={handleInstallExtension}
                            >
                                {'Install extension'}
                            </Button>
                            <Button
                                variant={'outline'}
                                onClick={handleRefreshAfterInstall}
                            >
                                {'I installed it'}
                            </Button>
                        </div>
                    </CardFooter>
                </div>
            </StepLayout>
        )
    }
    if (isMobileAppStep) {
        return (
            <StepLayout
                mobile={isMobile}
                prompt={
                    <>
                        {renderAnimatedQuestionTitle(
                            'Get the mobile app',
                            isMobile,
                        )}
                        {renderQuestionDescription(
                            'Save, summarize and search on the go',
                        )}
                    </>
                }
                previous={
                    previousStepId != null ? (
                        <PreviousButton
                            mobile={isMobile}
                            onClick={handlePreviousOnboardingWebsiteStep}
                        />
                    ) : null
                }
                action={
                    <Button
                        variant={'default'}
                        onClick={handleContinueMobileApp}
                    >
                        {currentStepContinueLabel}
                    </Button>
                }
            >
                <section className={answerPanelClassName({})}>
                    <div className={'flex flex-col gap-2.5'}>
                        <Button
                            variant={'default'}
                            onClick={openIosAppStore}
                            className={'w-full'}
                        >
                            {'Download for iOS'}
                        </Button>
                        <Button
                            variant={'outline'}
                            onClick={openAndroidAppStore}
                            className={'w-full'}
                        >
                            {'Download for Android'}
                        </Button>
                    </div>
                </section>
            </StepLayout>
        )
    }
    if (isIntegrationsStep) {
        return (
            <StepLayout
                mobile={isMobile}
                prompt={
                    <>
                        {renderAnimatedQuestionTitle(
                            'Integrate Memex into your workflows',
                            isMobile,
                        )}
                        {renderQuestionDescription(
                            'Via API/MCP, Claude, OpenClaw, Codex, n8n and (soon) Obsidian',
                        )}
                    </>
                }
                previous={
                    previousStepId != null ? (
                        <PreviousButton
                            mobile={isMobile}
                            onClick={handlePreviousOnboardingWebsiteStep}
                        />
                    ) : null
                }
                action={
                    <Button
                        variant={'default'}
                        onClick={handleContinueIntegrations}
                    >
                        {'Next'}
                    </Button>
                }
            >
                <section className={answerPanelClassName({})}>
                    <div
                        data-testid={'onboarding-integrations-screen'}
                        className={'flex flex-col gap-2.5'}
                    >
                        <Button
                            variant={'default'}
                            onClick={openApiDocs}
                            className={'w-full'}
                        >
                            {'Open docs'}
                        </Button>
                    </div>
                </section>
            </StepLayout>
        )
    }
    if (shouldShowMobileFeatureIntroduction) {
        const isLastIntroduction =
            currentMobileFeatureIntroductionPage ===
            MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT - 1
        return (
            <main
                className={
                    'relative flex h-dvh min-h-dvh justify-center overflow-hidden px-4 text-foreground'
                }
            >
                <section
                    className={
                        'relative z-1 mx-auto flex min-h-0 w-full max-w-130 flex-1 flex-col overflow-hidden'
                    }
                >
                    <div
                        className={
                            'relative flex h-72 flex-none items-start justify-center overflow-hidden'
                        }
                    >
                        <div
                            className={cn(
                                'flex h-120 w-80 max-w-full flex-none -translate-y-2/5 rounded-3xl border bg-card p-2 slide-in-from-top-32 animation-duration-700',
                                ENTRANCE_CLASS_NAME,
                            )}
                        >
                            <ResolvedImage
                                alt={
                                    'iPhone share sheet with Memex available as a save destination'
                                }
                                className={
                                    'size-full rounded-2xl object-cover object-bottom'
                                }
                                src={SAVE_ANYTHING_IMAGE_SRC}
                            />
                        </div>
                    </div>
                    <div
                        className={cn(
                            'flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-2 text-center slide-in-from-bottom-6 animation-duration-700',
                            ENTRANCE_CLASS_NAME,
                        )}
                        // Reviewed: RX-04
                        style={{ paddingBottom: '4rem' }}
                    >
                        <h1
                            className={
                                'm-0 max-w-3xs font-heading font-bold text-4xl text-balance text-foreground leading-none tracking-tight'
                            }
                        >
                            {'Save & search anything you come across'}
                        </h1>
                        <SupportedContentIcons
                            className={'max-w-46 justify-center'}
                        />
                    </div>
                </section>
                <nav
                    className={
                        'fixed inset-x-4 bottom-(--memex-native-safe-area-inset-bottom,env(safe-area-inset-bottom,0px)) z-2 mb-4 flex items-center justify-between'
                    }
                >
                    {currentMobileFeatureIntroductionPage === 0 ? (
                        <Button
                            variant={'default'}
                            size={'xl'}
                            className={'w-full'}
                            onClick={handleNextMobileFeatureIntroduction}
                            type={'button'}
                        >
                            {isLastIntroduction ? 'Continue' : 'Next'}
                        </Button>
                    ) : (
                        <>
                            <Button
                                variant={'ghost'}
                                size={'icon-xl'}
                                aria-label={'Previous feature'}
                                disabled={
                                    currentMobileFeatureIntroductionPage === 0
                                }
                                onClick={
                                    handlePreviousMobileFeatureIntroduction
                                }
                                type={'button'}
                            >
                                <ArrowLeftIcon aria-hidden={true} />
                            </Button>
                            <Button
                                variant={'ghost'}
                                size={'icon-xl'}
                                aria-label={
                                    isLastIntroduction
                                        ? 'Continue to questionnaire'
                                        : 'Next feature'
                                }
                                onClick={handleNextMobileFeatureIntroduction}
                                type={'button'}
                            >
                                <ArrowRightIcon aria-hidden={true} />
                            </Button>
                        </>
                    )}
                </nav>
            </main>
        )
    }
    const questionnaireNotice = validationErrors.features ?? null
    if (currentQuestionnairePageId === 'mcp-setup') {
        return (
            <McpSetupQuestionnairePage
                key={`question-${currentQuestionPage}`}
                title={renderAnimatedQuestionTitle(questionPageTitle, isMobile)}
                isMobile={isMobile}
                canGoToPreviousPage={currentQuestionPage > 0}
                onPreviousPage={handlePrevious}
                onNext={handleNext}
                nextLabel={questionnaireContinueLabel}
                notice={questionnaireNotice}
            />
        )
    }
    // The browser extension page, which only desktop shows.
    return (
        <StepLayout
            prompt={
                <Fragment key={`question-${currentQuestionPage}`}>
                    <SupportedContentIcons className={'mb-3'} />
                    {renderAnimatedQuestionTitle(questionPageTitle)}
                </Fragment>
            }
            previous={
                currentQuestionPage > 0 ? (
                    <PreviousButton onClick={handlePrevious} />
                ) : null
            }
            notices={
                questionnaireNotice ? (
                    <p
                        role={'alert'}
                        className={'m-0 text-sm text-warning-foreground'}
                    >
                        {questionnaireNotice}
                    </p>
                ) : null
            }
            action={
                <Button variant={'default'} onClick={handleNext}>
                    {questionnaireContinueLabel}
                </Button>
            }
        >
            <section className={answerPanelClassName()}>
                <Button
                    variant={'outline'}
                    size={'lg'}
                    disabled={extensionInstalled}
                    onClick={handleInstallExtension}
                    className={'w-full whitespace-normal'}
                >
                    <Icon icon={'chromeMonochrome'} />
                    {extensionInstalled
                        ? 'Browser extension installed'
                        : 'Install Chrome extension'}
                </Button>
            </section>
        </StepLayout>
    )
}
