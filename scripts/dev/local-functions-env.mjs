/* global process */

import { readFile } from 'node:fs/promises'
import { URL } from 'node:url'
import dotenv from 'dotenv'
import { resolveMemexWebAppOrigin } from './local-web-origin.mjs'

const LOCAL_EDGE_BACKGROUND_WORKERS_URL = 'http://127.0.0.1:8082'
const DEFAULT_LOCAL_FEATUREBASE_JWT_SECRET = 'test-featurebase-secret'
const DEFAULT_LOCAL_BACKGROUND_WORKER_SERVICE_TOKEN =
    'memex-local-background-worker-token-v1'
const DEFAULT_LOCAL_PROVIDER_RUNTIME_INTERNAL_TOKEN =
    'memex-local-provider-runtime-token-v1'
const SOCIAL_PROVIDER_ENV_KEYS = [
    'MEMEX_SOCIAL_PROVIDER_OPERATIONS',
    'MEMEX_SOCIAL_PROVIDER_TIMEOUT_MS',
    'SOCIALCRAWL_API_KEY',
    'SOCIALCRAWL_BASE_URL',
    'MEMEX_SOCIAL_RAPIDAPI_HOST',
]
const SOCIAL_PROVIDER_MODES = new Set(['memex', 'socialcrawl', 'disabled'])

const LOCAL_SOURCE_ENV_PATHS = [
    '../../server/services/local/.env',
    '../../server/functions/.env',
    '../../server/.env.local',
]

// `sourcePaths` and `processEnvironment` exist for the launcher's isolated
// mode (MEMEX_LAUNCHER_ISOLATED_ENV): no repository env file, and the stack's
// own env file in place of the process env. The defaults are the dev setup.
export async function createLocalFunctionsEnvironment({
    statusEnv = {},
    overrides = {},
    sourcePaths = LOCAL_SOURCE_ENV_PATHS,
    processEnvironment = process.env,
} = {}) {
    const sourceEnvironments = await Promise.all(
        sourcePaths.map(async (sourcePath) =>
            dotenv.parse(
                await readFile(
                    new URL(sourcePath, import.meta.url),
                    'utf8',
                ).catch(() => ''),
            ),
        ),
    )
    const environment = Object.assign({}, ...sourceEnvironments)
    // The existing local setup resolves its configured defaults from the first
    // source file containing a key, while ordinary merged keys use the last file.
    const configuredSourceEnvironment = Object.assign(
        {},
        ...sourceEnvironments.toReversed(),
    )
    const getConfiguredEnvValue = (key) =>
        processEnvironment[key]?.trim() ||
        configuredSourceEnvironment[key]?.trim() ||
        statusEnv[key]?.trim() ||
        ''
    const setValue = (key, value) => {
        if (value) {
            environment[key] = value
        }
    }

    setValue(
        'MEMEX_WEB_APP_ORIGIN',
        resolveMemexWebAppOrigin(processEnvironment),
    )
    setValue(
        'LOCAL_MEMEX_URL',
        getConfiguredEnvValue('LOCAL_MEMEX_URL') ||
            getConfiguredEnvValue('API_URL'),
    )
    setValue('SECRET_KEY', getConfiguredEnvValue('SECRET_KEY'))
    setValue('ANON_KEY', getConfiguredEnvValue('ANON_KEY'))
    setValue(
        'LOCAL_ANON_KEY',
        getConfiguredEnvValue('LOCAL_ANON_KEY') ||
            getConfiguredEnvValue('ANON_KEY'),
    )
    setValue('SERVICE_ROLE_KEY', getConfiguredEnvValue('SERVICE_ROLE_KEY'))
    setValue(
        'LOCAL_SERVICE_ROLE_KEY',
        getConfiguredEnvValue('LOCAL_SERVICE_ROLE_KEY') ||
            getConfiguredEnvValue('SERVICE_ROLE_KEY'),
    )
    setValue(
        'FEATUREBASE_JWT_SECRET',
        getConfiguredEnvValue('FEATUREBASE_JWT_SECRET') ||
            DEFAULT_LOCAL_FEATUREBASE_JWT_SECRET,
    )
    setValue(
        'BACKGROUND_WORKERS_URL',
        getConfiguredEnvValue('BACKGROUND_WORKERS_URL') ||
            LOCAL_EDGE_BACKGROUND_WORKERS_URL,
    )
    setValue(
        'BACKGROUND_WORKER_SERVICE_TOKEN',
        getConfiguredEnvValue('BACKGROUND_WORKER_SERVICE_TOKEN') ||
            DEFAULT_LOCAL_BACKGROUND_WORKER_SERVICE_TOKEN,
    )
    setValue(
        'AGENT_RUNTIME_INTERNAL_TOKEN',
        getConfiguredEnvValue('AGENT_RUNTIME_INTERNAL_TOKEN') ||
            getConfiguredEnvValue('BACKGROUND_WORKER_SERVICE_TOKEN') ||
            DEFAULT_LOCAL_BACKGROUND_WORKER_SERVICE_TOKEN,
    )
    setValue(
        'PROVIDER_RUNTIME_INTERNAL_TOKEN',
        getConfiguredEnvValue('PROVIDER_RUNTIME_INTERNAL_TOKEN') ||
            DEFAULT_LOCAL_PROVIDER_RUNTIME_INTERNAL_TOKEN,
    )
    setValue(
        'OPENROUTER_API_KEY',
        processEnvironment.OPENROUTER_API_KEY?.trim() ||
            configuredSourceEnvironment.OPENROUTER_API_KEY?.trim(),
    )
    setValue(
        'MEMEX_SOCIAL_PROVIDER_MODE',
        getConfiguredEnvValue('MEMEX_SOCIAL_PROVIDER_MODE') || 'memex',
    )
    for (const key of SOCIAL_PROVIDER_ENV_KEYS) {
        setValue(key, getConfiguredEnvValue(key))
    }

    Object.assign(environment, overrides)
    if (!SOCIAL_PROVIDER_MODES.has(environment.MEMEX_SOCIAL_PROVIDER_MODE)) {
        throw new Error(
            `Invalid MEMEX_SOCIAL_PROVIDER_MODE: ${environment.MEMEX_SOCIAL_PROVIDER_MODE}`,
        )
    }
    return environment
}
