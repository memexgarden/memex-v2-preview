import { z } from 'zod'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
    MemexUpdateChoice,
    MemexUpdatePreferences,
} from '@app/common/features/self-hosting/releases'

const updatePreferencesDocumentSchema = z.object({
    schemaVersion: z.literal(1),
    autoUpdates: z.boolean(),
    dismissedVersionsByAdmin: z.record(z.string(), z.string()),
})

type UpdatePreferencesDocument = z.infer<typeof updatePreferencesDocumentSchema>

export class UpdatePreferencesStorage {
    private writeQueue: Promise<void> = Promise.resolve()

    constructor(private readonly filePath: string) {}

    private async readDocument(): Promise<UpdatePreferencesDocument | null> {
        try {
            return updatePreferencesDocumentSchema.parse(
                JSON.parse(await readFile(this.filePath, 'utf8')),
            )
        } catch (error) {
            if (
                error &&
                typeof error === 'object' &&
                'code' in error &&
                error.code === 'ENOENT'
            ) {
                return null
            }
            throw error
        }
    }

    async getPreferences(): Promise<MemexUpdatePreferences | null> {
        const document = await this.readDocument()
        return document ? { autoUpdates: document.autoUpdates } : null
    }

    async getDismissedVersion(adminId: string): Promise<string | null> {
        const document = await this.readDocument()
        const dismissedVersionsByAdmin =
            document?.dismissedVersionsByAdmin ?? {}
        return dismissedVersionsByAdmin[adminId] ?? null
    }

    async saveAdminChoice(params: {
        adminId: string
        choice: MemexUpdateChoice
    }): Promise<MemexUpdatePreferences> {
        const task = this.writeQueue
            .catch(() => undefined)
            .then(async () => {
                const document: UpdatePreferencesDocument =
                    (await this.readDocument()) ?? {
                        schemaVersion: 1,
                        autoUpdates: params.choice.autoUpdates,
                        dismissedVersionsByAdmin: {},
                    }
                document.autoUpdates = params.choice.autoUpdates
                if (params.choice.dismissedVersion !== undefined) {
                    if (params.choice.dismissedVersion === null) {
                        delete document.dismissedVersionsByAdmin[params.adminId]
                    } else {
                        document.dismissedVersionsByAdmin[params.adminId] =
                            params.choice.dismissedVersion
                    }
                }
                await mkdir(path.dirname(this.filePath), { recursive: true })
                const temporaryPath = `${this.filePath}.tmp`
                await writeFile(
                    temporaryPath,
                    `${JSON.stringify(document, null, 2)}\n`,
                    { mode: 0o600 },
                )
                await rename(temporaryPath, this.filePath)
                return { autoUpdates: document.autoUpdates }
            })
        this.writeQueue = task.then(
            () => undefined,
            () => undefined,
        )
        return task
    }
}
