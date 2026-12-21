import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Spinner } from '@/features/core/ui/coss/spinner'
import type { FC } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { HelpPageLogic } from './logic'
import { useOptionsContext } from '@/options-script/context-provider'
import { getFeaturebaseHelpUrl } from '../utils/featurebase-url'
const HelpPage: FC = () => {
    const context = useOptionsContext()
    const { logic, state } = useLogic({
        LogicClass: HelpPageLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
    })
    // TODO: Move this to use global state
    const isSystemDarkMode =
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
    const theme = isSystemDarkMode ? 'dark' : 'light'
    const iframeUrl = getFeaturebaseHelpUrl({
        jwtToken: state.user?.featurebaseJwtToken,
        theme,
    })
    const isIframeLoading = !state.iframeLoaded
    const renderLoading = () => (
        <div
            className={
                'absolute top-0 left-0 w-full h-full flex justify-center items-center bg-card'
            }
        >
            <Spinner role={'status'} aria-label={'Loading'} />
        </div>
    )
    return (
        <div
            className={
                'w-screen h-screen flex flex-col overflow-hidden relative'
            }
        >
            {state.loadError ? (
                <Alert variant="error" className="mx-4 mt-4 w-auto">
                    <AlertDescription>{state.loadError}</AlertDescription>
                </Alert>
            ) : state.loadState !== 'success' ? (
                renderLoading()
            ) : (
                <>
                    {isIframeLoading && renderLoading()}
                    {/* oxlint-disable-next-line react/iframe-missing-sandbox -- the cross-origin Featurebase page needs allow-scripts together with allow-same-origin, which the rule does not accept */}
                    <iframe
                        src={iframeUrl}
                        title={'Memex Help'}
                        onLoad={() => logic.setIframeLoaded()}
                        className={'w-full h-full'}
                    />
                </>
            )}
        </div>
    )
}
export default HelpPage
