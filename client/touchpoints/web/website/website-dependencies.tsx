import { createContext, useContext } from 'react'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { IosExportServiceInterface } from './features/ios-preview/types'

interface WebsiteDependencies {
    errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'>
    iosExport: IosExportServiceInterface
    landingDemoWebAppOrigin: string | undefined
}

export const WebsiteDependenciesContext =
    createContext<WebsiteDependencies | null>(null)

export function useWebsiteDependencies(): WebsiteDependencies {
    // MarketingProviders wraps the public website routes.
    return useContext(WebsiteDependenciesContext)!
}
