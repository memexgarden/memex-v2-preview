import { Logic } from '@app/common/features/core/logic/logic'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { DemoModeConfig } from '@app/common/features/demo-mode/types'
import type {
    AnnotationEntity,
    ContentEntity,
    ContentEntityReference,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { TagFolder } from '@/features/tag-picker/types'
import type {
    DemoShadowSyncServiceInterface,
    DemoShadowUpdate,
} from '../services/types'
import type { DemoShadowStorageInterface } from '../storage/types'

export interface DemoShadowState {
    tagEntities: Record<string, TagEntity>
    tagFolders: Record<string, TagFolder>
    contentEntities: Record<string, ContentEntity>
    referencesByContentEntityId: Record<
        string,
        { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
    >
}

export interface DemoShadowLogicDependencies {
    demoMode: DemoModeConfig
    storage: DemoShadowStorageInterface
    syncService: DemoShadowSyncServiceInterface
}

const ROOT_FOLDER_ID = 'demo-shadow-root-folder'

const createInitialState = (): DemoShadowState => {
    const now = Date.now()
    return {
        tagEntities: {},
        tagFolders: {
            [ROOT_FOLDER_ID]: {
                id: ROOT_FOLDER_ID,
                name: 'Root',
                parent_id: '',
                members: [],
                created_at: now,
                updated_at: now,
            },
        },
        contentEntities: {},
        referencesByContentEntityId: {},
    }
}

const getStorageKey = (sessionId: string): string =>
    `memex-demo-shadow:${sessionId}`

export class DemoShadowLogic extends Logic<
    DemoShadowLogicDependencies,
    { updateCount: number }
> {
    private readonly senderId = generateUUID()
    private lastUpdate?: Pick<DemoShadowUpdate, 'revision' | 'senderId'>

    constructor(deps: DemoShadowLogicDependencies) {
        super({ deps, initialState: { updateCount: 0 } })
    }

    protected async onInitialize(): Promise<void> {
        const removeSyncListener = this.deps.syncService.listen((update) => {
            const { state, revision, senderId } = update
            const previous = this.lastUpdate
            if (
                previous &&
                (revision < previous.revision ||
                    (revision === previous.revision &&
                        senderId <= previous.senderId))
            ) {
                return
            }
            this.deps.storage.setItem(
                getStorageKey(this.deps.demoMode.shadowSessionId),
                state,
            )
            this.lastUpdate = { revision, senderId }
            this.markUpdated()
        })
        this.registerCleanup(() => {
            removeSyncListener()
            this.deps.syncService.dispose()
        })
    }

    getState(): DemoShadowState {
        try {
            const stored = this.deps.storage.getItem(
                getStorageKey(this.deps.demoMode.shadowSessionId),
            )
            if (!stored) {
                return createInitialState()
            }

            return {
                ...createInitialState(),
                ...(JSON.parse(stored) as Partial<DemoShadowState>),
            }
        } catch {
            return createInitialState()
        }
    }

    update(
        updater: (state: DemoShadowState) => DemoShadowState,
    ): DemoShadowState {
        const nextState = updater(this.getState())
        const serializedState = JSON.stringify(nextState)
        this.deps.storage.setItem(
            getStorageKey(this.deps.demoMode.shadowSessionId),
            serializedState,
        )
        const revision = Math.max(
            Date.now(),
            (this.lastUpdate?.revision ?? 0) + 1,
        )
        this.lastUpdate = { revision, senderId: this.senderId }
        this.deps.syncService.notifyUpdate({
            ...this.lastUpdate,
            state: serializedState,
        })
        this.markUpdated()
        return nextState
    }

    private markUpdated(): void {
        this.setState({ updateCount: this.state.updateCount + 1 })
    }
}
