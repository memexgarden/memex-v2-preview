import { Logic } from '@app/common/features/core/logic/logic'
import { useLogic } from '@/features/core/logic/use-logic'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { MemexContentEntityResolver } from '@/ui-scripts/content-entity-resolver'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { SearchLogicDependencies } from '../../search-container/logic'

export type ScopedResultEditorRuntimeParams = {
    uiCapabilities: ExtUIContextType['uiCapabilities']
    services?: ExtUIContextType['services']
    bgModules?: ExtUIContextType['bgModules']
    events?: ExtUIContextType['events']
    globalLogic?: ExtUIContextType['globalLogic']
    shadowRoot?: ShadowRoot
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    tagEntitiesById: Record<string, TagEntity>
    currentUserId?: string
    /** The root global state's current content entity, from a subscription. */
    currentContentEntity: ExtUIContextType['globalState']['currentContentEntity']
    /**
     * The root global state's device info, from a subscription. Reference
     * navigation reads it to open a highlight in the mobile app's browser.
     */
    deviceInfo: ExtUIContextType['globalState']['deviceInfo'] | undefined
}

export const buildScopedResultEditorState = (
    params: ScopedResultEditorRuntimeParams,
): ExtUIContextType['globalState'] => {
    return {
        activeEditorId: undefined,
        contentEntities: params.contentEntitiesById,
        currentContentEntity: params.currentContentEntity,
        deviceInfo: params.deviceInfo,
        referencesByContentEntityId: params.referencesByContentEntityId,
        user:
            params.currentUserId != null
                ? {
                      id: params.currentUserId,
                  }
                : undefined,
    } as ExtUIContextType['globalState']
}

export type ScopedResultEditorRuntimeHolder = {
    runtime: ExtUIContextType
    stateRef: {
        current: ExtUIContextType['globalState']
    }
    services: ExtUIContextType['services']
    bgModules: ExtUIContextType['bgModules']
    events: ExtUIContextType['events']
    globalLogic: ExtUIContextType['globalLogic']
    shadowRoot?: ShadowRoot
    updateState(state: ExtUIContextType['globalState']): void
}

export const createScopedResultEditorGlobalLogic = ({
    globalLogic,
    getGlobalState,
    subscribe,
}: {
    globalLogic: ExtUIContextType['globalLogic']
    getGlobalState: () => ExtUIContextType['globalState']
    subscribe?: ExtUIContextType['globalLogic']['subscribe']
}): ExtUIContextType['globalLogic'] => {
    const boundFunctionCache = new Map<PropertyKey, unknown>()

    return new Proxy(globalLogic, {
        get(target, property, receiver) {
            if (property === 'state') {
                return getGlobalState()
            }

            if (property === 'subscribe' && subscribe != null) {
                return subscribe
            }

            const value = Reflect.get(target, property, receiver)
            if (typeof value !== 'function') {
                return value
            }

            const cachedValue = boundFunctionCache.get(property)
            if (cachedValue != null) {
                return cachedValue
            }

            const boundValue = value.bind(target)
            boundFunctionCache.set(property, boundValue)
            return boundValue
        },
    }) as ExtUIContextType['globalLogic']
}

export const createScopedResultEditorRuntimeHolder = (
    params: ScopedResultEditorRuntimeParams & {
        services: ExtUIContextType['services']
        bgModules: ExtUIContextType['bgModules']
        events: ExtUIContextType['events']
        globalLogic: ExtUIContextType['globalLogic']
    },
): ScopedResultEditorRuntimeHolder => {
    const stateRef = {
        current: buildScopedResultEditorState(params),
    }
    const subscribers = new Set<() => void>()
    const scopedGlobalLogic = createScopedResultEditorGlobalLogic({
        globalLogic: params.globalLogic,
        getGlobalState: () => stateRef.current,
        subscribe: (listener) => {
            subscribers.add(listener)
            return () => {
                subscribers.delete(listener)
            }
        },
    })

    return {
        runtime: {
            services: params.services,
            uiCapabilities: params.uiCapabilities,
            bgModules: params.bgModules,
            events: params.events,
            globalLogic: scopedGlobalLogic,
            // Live like the app context value: reads the state built from the
            // card's subscribed values after each commit.
            get globalState() {
                return stateRef.current
            },
            shadowRoot: params.shadowRoot,
        },
        stateRef,
        services: params.services,
        bgModules: params.bgModules,
        events: params.events,
        globalLogic: params.globalLogic,
        shadowRoot: params.shadowRoot,
        updateState(state) {
            stateRef.current = state
            subscribers.forEach((listener) => listener())
        },
    }
}

type ScopedResultEditorRuntimeDependencies = Pick<
    ScopedResultEditorRuntimeParams,
    | 'uiCapabilities'
    | 'services'
    | 'bgModules'
    | 'events'
    | 'globalLogic'
    | 'shadowRoot'
>

type ScopedResultEditorRuntimeInputs = Omit<
    ScopedResultEditorRuntimeParams,
    keyof ScopedResultEditorRuntimeDependencies
>

class ScopedResultEditorRuntimeLogic extends Logic<
    ScopedResultEditorRuntimeDependencies & {
        initialInputs: ScopedResultEditorRuntimeInputs
    },
    { runtime: ExtUIContextType | undefined }
> {
    private readonly holder: ScopedResultEditorRuntimeHolder | undefined

    constructor(
        deps: ScopedResultEditorRuntimeDependencies & {
            initialInputs: ScopedResultEditorRuntimeInputs
        },
    ) {
        const { services, bgModules, events, globalLogic } = deps
        const holder =
            services == null ||
            bgModules == null ||
            events == null ||
            globalLogic == null
                ? undefined
                : createScopedResultEditorRuntimeHolder({
                      ...deps.initialInputs,
                      uiCapabilities: deps.uiCapabilities,
                      services,
                      bgModules,
                      events,
                      globalLogic,
                      shadowRoot: deps.shadowRoot,
                  })
        super({ deps, initialState: { runtime: holder?.runtime } })
        this.holder = holder
    }

    protected onInputsChange(): void {
        this.holder?.updateState(
            buildScopedResultEditorState({
                ...this.deps,
                ...this.currentInputs,
            }),
        )
    }
}

export function useScopedResultEditorRuntime(
    params: ScopedResultEditorRuntimeParams,
): ExtUIContextType | undefined {
    const {
        uiCapabilities,
        services,
        bgModules,
        events,
        globalLogic,
        shadowRoot,
        ...inputs
    } = params
    const { state } = useLogic({
        LogicClass: ScopedResultEditorRuntimeLogic,
        deps: {
            uiCapabilities,
            services,
            bgModules,
            events,
            globalLogic,
            shadowRoot,
        },
        inputs,
    })
    return state.runtime
}
