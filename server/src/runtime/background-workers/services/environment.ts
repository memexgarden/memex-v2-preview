import path from 'node:path'
import dotenv from 'dotenv'

export interface BackgroundWorkerEnvironmentServiceInterface {
    initializeEnvironment(): void
    getEnabledRunnerNames(): string[]
    setEnabledRunnerNames(names: readonly string[]): void
}

export class BackgroundWorkerEnvironmentService implements BackgroundWorkerEnvironmentServiceInterface {
    constructor(private readonly repositoryRoot: string) {}

    initializeEnvironment(): void {
        dotenv.config({
            path: path.join(
                this.repositoryRoot,
                'server/services/local/.env',
            ),
            override: false,
        })
    }

    getEnabledRunnerNames(): string[] {
        return (process.env.ENABLED_BACKGROUND_RUNNERS ?? '')
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean)
    }

    setEnabledRunnerNames(names: readonly string[]): void {
        process.env.ENABLED_BACKGROUND_RUNNERS = [...new Set(names)].join(',')
    }
}
