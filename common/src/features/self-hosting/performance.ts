import { z } from 'zod'

export const MEMEX_PERFORMANCE_SETTINGS_VERSION = 1

export const memexPerformancePresetIdSchema = z.enum([
    'eco',
    'normal',
    'poweruser',
])
export type MemexPerformancePresetId = z.infer<
    typeof memexPerformancePresetIdSchema
>

export const memexPerformanceSelectionIdSchema = z.enum([
    'eco',
    'normal',
    'poweruser',
    'custom',
])
export type MemexPerformanceSelectionId = z.infer<
    typeof memexPerformanceSelectionIdSchema
>

export const memexPerformanceSettingValueSchema = z.union([
    z.number().finite(),
    z.boolean(),
    z.string(),
])
export type MemexPerformanceSettingValue = z.infer<
    typeof memexPerformanceSettingValueSchema
>

export const memexPerformancePresetSchema = z.object({
    id: memexPerformancePresetIdSchema,
    label: z.string().min(1),
    description: z.string().min(1),
    ramBudget: z.string().min(1),
    monthlyCost: z.string().min(1),
})
export type MemexPerformancePreset = z.infer<
    typeof memexPerformancePresetSchema
>

export const memexPerformanceGroupSchema = z.object({
    id: z.string().min(1),
    label: z.string().min(1),
})
export type MemexPerformanceGroup = z.infer<typeof memexPerformanceGroupSchema>

export const memexPerformanceSettingOptionSchema = z.object({
    value: z.string().min(1),
    label: z.string().min(1),
})
export type MemexPerformanceSettingOption = z.infer<
    typeof memexPerformanceSettingOptionSchema
>

export const memexPerformanceSettingDefinitionSchema = z.object({
    id: z.string().min(1),
    group: z.string().min(1),
    label: z.string().min(1),
    unit: z.string().min(1).optional(),
    type: z.enum(['number', 'boolean', 'enum']).optional(),
    options: z.array(memexPerformanceSettingOptionSchema).optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    env: z.string().min(1),
    restartServices: z.array(z.string().min(1)),
    downtime: z.boolean(),
    values: z.object({
        eco: memexPerformanceSettingValueSchema,
        normal: memexPerformanceSettingValueSchema,
        poweruser: memexPerformanceSettingValueSchema,
    }),
})
export type MemexPerformanceSettingDefinition = z.infer<
    typeof memexPerformanceSettingDefinitionSchema
>

export const memexPerformanceCatalogueSchema = z.object({
    version: z.literal(MEMEX_PERFORMANCE_SETTINGS_VERSION),
    presets: z.array(memexPerformancePresetSchema).min(1),
    groups: z.array(memexPerformanceGroupSchema).min(1),
    settings: z.array(memexPerformanceSettingDefinitionSchema).min(1),
})
export type MemexPerformanceCatalogue = z.infer<
    typeof memexPerformanceCatalogueSchema
>

export const memexPerformanceSettingsDocumentSchema = z.object({
    version: z.literal(MEMEX_PERFORMANCE_SETTINGS_VERSION),
    preset: memexPerformanceSelectionIdSchema,
    values: z.record(z.string(), memexPerformanceSettingValueSchema),
    updatedAt: z.string().datetime(),
    updatedBy: z.string().min(1),
})
export type MemexPerformanceSettingsDocument = z.infer<
    typeof memexPerformanceSettingsDocumentSchema
>

export const memexPerformancePendingRequestSchema = z.object({
    requestId: z.string().min(1),
    requestedAt: z.string().datetime(),
    changedSettingIds: z.array(z.string().min(1)),
    restartServices: z.array(z.string().min(1)),
})
export type MemexPerformancePendingRequest = z.infer<
    typeof memexPerformancePendingRequestSchema
>

export const memexPerformanceOperationResultSchema = z.object({
    requestId: z.string().min(1),
    status: z.enum(['complete', 'failed']),
    finishedAt: z.string().datetime(),
    error: z.string().min(1).optional(),
})
export type MemexPerformanceOperationResult = z.infer<
    typeof memexPerformanceOperationResultSchema
>

export const memexPerformanceStatusResponseSchema = z.object({
    catalogue: memexPerformanceCatalogueSchema,
    current: memexPerformanceSettingsDocumentSchema.nullable(),
    pending: memexPerformancePendingRequestSchema.nullable(),
    lastResult: memexPerformanceOperationResultSchema.nullable(),
})
export type MemexPerformanceStatusResponse = z.infer<
    typeof memexPerformanceStatusResponseSchema
>

export type MemexPerformanceUpdatePayload = {
    preset: MemexPerformanceSelectionId
    values: Record<string, MemexPerformanceSettingValue>
}

export function buildPerformanceUpdateSchema(
    catalogue: MemexPerformanceCatalogue,
) {
    const valueShape: Record<string, z.ZodTypeAny> = {}

    for (const setting of catalogue.settings) {
        if (setting.type === 'boolean') {
            valueShape[setting.id] = z.boolean()
            continue
        }

        if (setting.type === 'enum') {
            const optionValues = (setting.options ?? []).map(
                (option) => option.value,
            )
            if (optionValues.length === 0) {
                throw new Error(
                    `Performance enum setting ${setting.id} has no options`,
                )
            }
            valueShape[setting.id] = z.enum(
                optionValues as [string, ...string[]],
            )
            continue
        }

        let numberSchema = z.number().finite().int()
        if (setting.min !== undefined) {
            numberSchema = numberSchema.min(setting.min)
        }
        if (setting.max !== undefined) {
            numberSchema = numberSchema.max(setting.max)
        }
        valueShape[setting.id] = numberSchema
    }

    return z
        .object({
            preset: memexPerformanceSelectionIdSchema,
            values: z.object(valueShape).strict(),
        })
        .strict()
        .superRefine((data, ctx) => {
            if (data.preset === 'custom') return
            for (const setting of catalogue.settings) {
                const expected = setting.values[data.preset]
                if (data.values[setting.id] !== expected) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['values', setting.id],
                        message: `Setting ${setting.id} does not match the ${data.preset} preset`,
                    })
                }
            }
        })
}
