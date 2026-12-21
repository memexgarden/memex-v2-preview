import { z } from 'zod'

const objectKey = z.string().min(1).max(1024)
const byteSize = z.number().int().nonnegative().safe()
const inventoryEntry = z.object({ key: objectKey, size: byteSize }).strict()

export const storageQuotaRequest = z
    .object({
        action: z.enum(['reserve', 'inventory', 'finish']),
        operation: z.enum(['put', 'move', 'delete']),
        reservationId: z.string().uuid(),
        key: objectKey,
        destination: objectKey.optional(),
        userId: z.string().uuid().optional(),
        size: byteSize.optional(),
        inventory: z.array(inventoryEntry).optional(),
        initialized: z.boolean().optional(),
        success: z.boolean().optional(),
        observed: z.array(inventoryEntry).optional(),
    })
    .strict()

export type StorageQuotaRequest = z.infer<typeof storageQuotaRequest>
