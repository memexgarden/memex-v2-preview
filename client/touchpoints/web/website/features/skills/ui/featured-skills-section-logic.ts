import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { SkillMetadata } from '../types'

const loadSkillsLibrary = () => import('../library')

export interface FeaturedSkillsState {
    skills: SkillMetadata[]
    loadState: TaskState
    loadError: string | null
}

export class FeaturedSkillsSectionLogic extends Logic<
    Record<string, never>,
    FeaturedSkillsState
> {
    constructor(deps: Record<string, never>) {
        super({
            deps,
            initialState: {
                skills: [],
                loadState: 'pristine',
                loadError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.executeTask('load', async () => {
            try {
                const { loadFeaturedSkillMetadata } = await loadSkillsLibrary()
                const skills = await loadFeaturedSkillMetadata()
                this.setState({ skills })
            } catch (error) {
                this.setState({ skills: [] })
                throw error
            }
        })
    }
}
