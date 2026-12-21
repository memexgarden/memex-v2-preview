import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { QueueAutomationState } from '../../../utils/paced-queue'

export class PacedQueueStorage<TCursor = string | null> {
    constructor(private readonly filePath: string) {}

    async loadState(): Promise<QueueAutomationState<TCursor> | null> {
        try {
            const raw = await fs.readFile(this.filePath, 'utf8')
            const parsed = JSON.parse(raw) as QueueAutomationState<TCursor>
            if (
                !parsed ||
                typeof parsed !== 'object' ||
                typeof parsed.dayKey !== 'string' ||
                typeof parsed.processedToday !== 'number' ||
                typeof parsed.processedTotal !== 'number'
            ) {
                return null
            }
            return {
                cursor: parsed.cursor ?? null,
                dayKey: parsed.dayKey,
                processedToday: parsed.processedToday,
                processedTotal: parsed.processedTotal,
                lastProcessedAt:
                    typeof parsed.lastProcessedAt === 'string'
                        ? parsed.lastProcessedAt
                        : null,
                lastProcessedItemId:
                    typeof parsed.lastProcessedItemId === 'string'
                        ? parsed.lastProcessedItemId
                        : null,
            }
        } catch (error) {
            const maybeError = error as { code?: string } | null
            if (maybeError?.code === 'ENOENT') {
                return null
            }
            throw error
        }
    }

    async saveState(state: QueueAutomationState<TCursor>): Promise<void> {
        await fs.mkdir(path.dirname(this.filePath), { recursive: true })
        const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`
        try {
            await fs.writeFile(
                temporaryPath,
                `${JSON.stringify(state, null, 2)}\n`,
                { mode: 0o600 },
            )
            const existingState = await fs
                .stat(this.filePath)
                .catch((error) => {
                    const maybeError = error as { code?: string } | null
                    if (maybeError?.code === 'ENOENT') {
                        return null
                    }
                    throw error
                })
            const mode = existingState
                ? existingState.mode & 0o7777
                : 0o666 & ~process.umask()
            await fs.chmod(temporaryPath, mode)
            await fs.rename(temporaryPath, this.filePath)
        } finally {
            await fs.rm(temporaryPath, { force: true })
        }
    }
}
