import type { Plugin } from 'obsidian'
import type { MemexObsidianSettings } from '../pull-import-definitions'

export class ObsidianSettingsStorage {
    constructor(
        private readonly plugin: Pick<Plugin, 'loadData' | 'saveData'>,
    ) {}

    load(): Promise<unknown> {
        return this.plugin.loadData()
    }

    save(settings: MemexObsidianSettings): Promise<void> {
        return this.plugin.saveData(settings)
    }
}
