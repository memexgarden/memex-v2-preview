import process from 'node:process'
import path from 'node:path'
import { URL } from 'node:url'

import { localServiceUrls } from '../../../scripts/dev/local-service-ports.mjs'

export function requireManagedLocalE2EEnvironment(environment = process.env) {
    if (environment.UI_E2E_DEPLOYED_ENVIRONMENT === 'true') {
        if (environment.UI_E2E_MANAGED_ENVIRONMENT === 'true') {
            throw new Error(
                'Select either a managed local or deployed E2E environment',
            )
        }
        return Object.freeze({
            mode: 'deployed',
            appBaseUrl: deployedOrigin(environment, 'UI_E2E_APP_BASE_URL'),
            gatewayUrl: deployedOrigin(environment, 'UI_E2E_PUBLIC_ORIGIN'),
            runtimeRoot: deployedPath(environment, 'UI_E2E_RUNTIME_ROOT'),
            artifactRoot: deployedPath(environment, 'UI_E2E_RUN_ARTIFACT_ROOT'),
            extensionBuildPath: deployedPath(
                environment,
                'UI_E2E_EXTENSION_BUILD_PATH',
            ),
            browserProfile: deployedPath(
                environment,
                'UI_E2E_OPENHANDS_BROWSER_PROFILE',
            ),
        })
    }
    if (
        environment.UI_E2E_MANAGED_ENVIRONMENT !== 'true' ||
        !environment.UI_E2E_RUN_NAMESPACE?.trim() ||
        !environment.UI_E2E_RUNTIME_ROOT?.trim() ||
        !environment.UI_E2E_RUN_ARTIFACT_ROOT?.trim()
    ) {
        throw new Error(
            'Local UI E2E runners need a managed environment, and the local runner was removed. Select a deployed environment with UI_E2E_DEPLOYED_ENVIRONMENT=true.',
        )
    }

    const urls = localServiceUrls(environment)
    const configuredAppBaseUrl = environment.UI_E2E_APP_BASE_URL?.replace(
        /\/$/,
        '',
    )
    if (configuredAppBaseUrl && configuredAppBaseUrl !== urls.webOrigin) {
        throw new Error(
            `UI_E2E_APP_BASE_URL ${configuredAppBaseUrl} does not match the managed web origin ${urls.webOrigin}`,
        )
    }
    return Object.freeze({
        mode: 'local',
        ...urls,
        appBaseUrl: urls.webOrigin,
        runtimeRoot: environment.UI_E2E_RUNTIME_ROOT,
        artifactRoot: environment.UI_E2E_RUN_ARTIFACT_ROOT,
    })
}

function deployedValue(environment, key) {
    const value = environment[key]?.trim()
    if (!value) throw new Error(`Deployed E2E requires ${key}`)
    return value
}

function deployedPath(environment, key) {
    const value = deployedValue(environment, key)
    if (!path.isAbsolute(value)) {
        throw new Error(
            `Deployed E2E ${key} must be an absolute container path`,
        )
    }
    return value
}

function deployedOrigin(environment, key) {
    const value = deployedValue(environment, key)
    const url = new URL(value)
    const configuredCandidate =
        key === 'UI_E2E_APP_BASE_URL' &&
        environment.UI_E2E_CANDIDATE_APP_ORIGIN === url.origin &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
        url.protocol === 'http:'
    if (
        (url.protocol !== 'https:' && !configuredCandidate) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== '/'
    ) {
        throw new Error(`Deployed E2E ${key} must be an explicit HTTPS origin`)
    }
    return url.origin
}
