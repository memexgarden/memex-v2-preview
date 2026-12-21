export type RailpackServiceSpec = {
    railpackConfigPath: string
    buildCommand?: string
    startCommand: string
    preDeployCommand?: string[]
}

export declare const LAUNCHER_CACHE_DIR: string
export declare const railpackServiceSpecs: Record<string, RailpackServiceSpec>
