let runningBackup: Promise<void> | null = null

export function startBackupRun(run: () => Promise<void>): void {
    if (runningBackup) return
    runningBackup = run().finally(() => {
        runningBackup = null
    })
}

/** True while a backup runs, so that core does not restart itself under it. */
export function hasRunningBackup(): boolean {
    return runningBackup !== null
}
