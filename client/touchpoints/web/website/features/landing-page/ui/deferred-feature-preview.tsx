import type { FC } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    Alert,
    AlertAction,
    AlertDescription,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import {
    createLazyUIModule,
    type LazyUIModule,
} from '@/ui-scripts/lazy-ui-modules'
import { useWebsiteDependencies } from '../../../website-dependencies'
import { LazyUIModuleLogic } from '@/ui-scripts/lazy-ui-module-logic'
import type { TypingAnimationLogicDependencies } from './typing-animation-logic'

type FeaturePanelDeferredContentModule =
    typeof import('./feature-panel-deferred-content')

// Preload slightly ahead of sections at >=200svh without intersecting at scrollTop=0.
export const BELOW_FOLD_PRELOAD_MARGIN = '25% 0px'

export const lazyFeaturePanelDeferredContent =
    createLazyUIModule<FeaturePanelDeferredContentModule>(
        'landing-page/ui/feature-panel-deferred-content.tsx',
        () => import('./feature-panel-deferred-content'),
    )

export function useDeferredFeaturePreview<Module>(
    lazyModule: LazyUIModule<Module>,
    errorContext: string,
) {
    const { errorHandling } = useWebsiteDependencies()
    const { logic, state } = useLogic({
        LogicClass: LazyUIModuleLogic<Module>,
        deps: {},
        inputs: { lazyModule, errorHandling, errorContext },
    })
    return {
        module: state.module,
        loadError: state.loadError,
        retry: logic.retry,
    }
}

export const DeferredPreviewLoadError: FC<{
    message: string
    onRetry: () => void
    className?: string
}> = ({ message, onRetry, className }) => (
    <Alert variant="error" className={className}>
        <AlertDescription>{message}</AlertDescription>
        <AlertAction>
            <Button variant="outline" size="sm" onClick={onRetry}>
                Retry
            </Button>
        </AlertAction>
    </Alert>
)

export const DeferredTypingPrompt: FC<{
    prompts: TypingAnimationLogicDependencies['prompts']
    options: NonNullable<TypingAnimationLogicDependencies['options']>
    preserveWhitespace?: boolean
}> = ({ prompts, options, preserveWhitespace = false }) => {
    const { module, loadError, retry } = useDeferredFeaturePreview(
        lazyFeaturePanelDeferredContent,
        'Failed to load prompt animation',
    )
    if (module == null) {
        if (loadError != null) {
            return (
                <DeferredPreviewLoadError message={loadError} onRetry={retry} />
            )
        }
        return (
            <span className={preserveWhitespace ? undefined : 'text-base'}>
                <span
                    aria-hidden="true"
                    className="ms-0.5 inline-block h-lh w-0.5 bg-foreground align-bottom"
                />
            </span>
        )
    }
    const { DeferredTypingText } = module
    return (
        <DeferredTypingText
            prompts={prompts}
            options={options}
            preserveWhitespace={preserveWhitespace}
        />
    )
}
