import {
    KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY,
    startKindleImportLoginFlow,
} from '@/features/kindle-import/ui/start-login-flow'
import { preloadSearchComponent } from '@/ui-scripts/app-ui-capabilities'
import { loadDashboardModule } from './frontend-app'
import GetStartedPage from './features/get-started/ui'
import type { GetStartedPageDeps } from './features/get-started/ui/logic'

const startKindleImportLogin: GetStartedPageDeps['startKindleImportLogin'] = (
    context,
) =>
    startKindleImportLoginFlow({
        bgModules: context.bgModules,
        bridgeService: context.services.kindleImportBridge,
        syncsPerDay: KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY,
    })

const preloadDashboard: GetStartedPageDeps['preloadDashboard'] = async () => {
    await Promise.allSettled([loadDashboardModule(), preloadSearchComponent()])
}

export default function GetStartedRoute() {
    return (
        <GetStartedPage
            startKindleImportLogin={startKindleImportLogin}
            preloadDashboard={preloadDashboard}
        />
    )
}
