import type {
    MemexPerformanceCatalogue,
    MemexPerformancePresetId,
    MemexPerformanceSelectionId,
    MemexPerformanceSettingDefinition,
    MemexPerformanceSettingValue,
    MemexPerformanceSettingsDocument,
} from '@app/common/features/self-hosting/performance'

export function buildValuesFromPreset(
    catalogue: MemexPerformanceCatalogue,
    presetId: MemexPerformancePresetId,
): Record<string, MemexPerformanceSettingValue> {
    const values: Record<string, MemexPerformanceSettingValue> = {}
    for (const setting of catalogue.settings) {
        values[setting.id] = setting.values[presetId]
    }
    return values
}

export function buildNumericInputText(
    catalogue: MemexPerformanceCatalogue,
    values: Record<string, MemexPerformanceSettingValue>,
): Record<string, string> {
    const text: Record<string, string> = {}
    for (const setting of catalogue.settings) {
        if (!setting.type || setting.type === 'number') {
            const value = values[setting.id]
            text[setting.id] = value === undefined ? '' : String(value)
        }
    }
    return text
}

export function validateNumericSetting(
    setting: MemexPerformanceSettingDefinition,
    rawText: string,
): { value: number; error: null } | { value: null; error: string } {
    const trimmed = rawText.trim()
    const rangeHint =
        setting.min !== undefined && setting.max !== undefined
            ? ` between ${setting.min} and ${setting.max}`
            : ''
    if (!/^-?\d+$/.test(trimmed)) {
        return {
            value: null,
            error: `Enter a whole number${rangeHint}`,
        }
    }
    const parsed = Number.parseInt(trimmed, 10)
    if (!Number.isSafeInteger(parsed)) {
        return {
            value: null,
            error: `Enter a whole number${rangeHint}`,
        }
    }
    if (
        (setting.min !== undefined && parsed < setting.min) ||
        (setting.max !== undefined && parsed > setting.max)
    ) {
        return {
            value: null,
            error: `Must be between ${setting.min} and ${setting.max}`,
        }
    }
    return { value: parsed, error: null }
}

export function isAbortError(error: unknown): boolean {
    return error instanceof DOMException
        ? error.name === 'AbortError'
        : error instanceof Error && error.name === 'AbortError'
}

export function deriveSyncedDraft(
    catalogue: MemexPerformanceCatalogue,
    current: MemexPerformanceSettingsDocument | null,
): {
    selectedPreset: MemexPerformanceSelectionId | null
    draftValues: Record<string, MemexPerformanceSettingValue>
    numericInputText: Record<string, string>
} {
    const draftValues = current
        ? { ...buildValuesFromPreset(catalogue, 'normal'), ...current.values }
        : buildValuesFromPreset(catalogue, 'normal')
    return {
        selectedPreset: current ? current.preset : 'normal',
        draftValues,
        numericInputText: buildNumericInputText(catalogue, draftValues),
    }
}
