import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const buildToolsDirectory = join(__dirname, 'build-tools')
const defaultJobs = '2'

function resolveJobs(value) {
    return /^[1-9][0-9]*$/.test(value ?? '') ? value : defaultJobs
}

export function withMobileBuildResourceLimits(env) {
    const jobs = resolveJobs(env.MEMEX_MOBILE_BUILD_JOBS)

    return {
        ...env,
        MEMEX_MOBILE_BUILD_JOBS: jobs,
        MEMEX_MOBILE_BUILD_NICE_LEVEL:
            env.MEMEX_MOBILE_BUILD_NICE_LEVEL ?? '10',
        PATH: `${buildToolsDirectory}:${env.PATH ?? ''}`,
    }
}
