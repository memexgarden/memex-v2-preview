import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AiExecutionRequest } from '../types'

export interface ExecutionWorkspaceLease {
    path: string
    dispose(): Promise<void>
}

export interface ExecutionWorkspaceOptions {
    workspaceId?: string
    restore?: (path: string) => Promise<void>
}

export class ExecutionWorkspaceManager {
    constructor(private readonly root: string) {}

    async acquire(
        request: AiExecutionRequest,
        options: ExecutionWorkspaceOptions = {},
    ): Promise<ExecutionWorkspaceLease> {
        const workspaceId = options.workspaceId ?? request.executionId
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(workspaceId)) {
            throw new Error(`Unsafe workspace identity: ${workspaceId}`)
        }
        const path = join(this.root, workspaceId)
        await rm(path, { recursive: true, force: true })
        await mkdir(path, { recursive: true, mode: 0o700 })
        try {
            await options.restore?.(path)
            for (const file of request.workspace.files) {
                if (
                    !file.path ||
                    file.path.startsWith('/') ||
                    file.path.split(/[\\/]/).includes('..')
                ) {
                    throw new Error(`Unsafe workspace path: ${file.path}`)
                }
                if (file.content === undefined) continue
                const target = join(path, file.path)
                await mkdir(dirname(target), { recursive: true })
                await writeFile(target, file.content)
            }
        } catch (error) {
            await rm(path, { recursive: true, force: true })
            throw error
        }
        return {
            path,
            dispose: () => rm(path, { recursive: true, force: true }),
        }
    }
}
