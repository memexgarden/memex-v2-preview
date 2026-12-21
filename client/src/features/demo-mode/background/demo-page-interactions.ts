import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import type {
    ContentEntity,
    PageEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { TagFolder } from '@/features/tag-picker/types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    addDemoContentEntities,
    addDemoReferences,
    createDemoAnnotationEntity,
    createDemoTagEntity,
    toDemoSelectorSaveResult,
} from '../shadow-store'
import type { DemoShadowLogic } from './demo-shadow-logic'
import type { DemoPageServiceInterface } from '../services/types'
import { getDemoEntityByExternalId, withDemoOverrides } from './preview-modules'

const LANDING_YOUTUBE_DEMO_VIDEO_ID = 'jM-b5-uD6jU'

type DemoRuntimeGlobal = typeof globalThis & {
    __memexSidebarRuntimeConfig?: {
        savedUrl?: string
    }
}

function getDemoCurrentPageUrl(page: DemoPageServiceInterface): string {
    const runtimeSavedUrl = (globalThis as DemoRuntimeGlobal)
        .__memexSidebarRuntimeConfig?.savedUrl
    return runtimeSavedUrl?.trim() || page.url
}

function createDemoYoutubeEntity(
    data: Partial<ContentEntity> & { url?: string },
): YoutubeContentEntity & { unsaved: true } {
    const now = Date.now()
    const id =
        typeof data.id === 'string' && data.id.trim()
            ? data.id
            : LANDING_YOUTUBE_DEMO_VIDEO_ID

    return {
        id,
        type: 'youtube',
        external_id:
            typeof data.external_id === 'string' && data.external_id.trim()
                ? data.external_id
                : id,
        url:
            data.url ??
            `https://www.youtube.com/watch?v=${LANDING_YOUTUBE_DEMO_VIDEO_ID}`,
        title:
            'title' in data && typeof data.title === 'string'
                ? data.title
                : 'How I Learned to Stop Worrying and Love Nuclear Waste',
        description:
            'description' in data && typeof data.description === 'string'
                ? data.description
                : 'Decouple Media',
        published_at:
            'published_at' in data && typeof data.published_at === 'number'
                ? data.published_at
                : now,
        created_at:
            'created_at' in data && typeof data.created_at === 'number'
                ? data.created_at
                : now,
        updated_at:
            'updated_at' in data && typeof data.updated_at === 'number'
                ? data.updated_at
                : now,
        unsaved: true,
    }
}

function mergeTagIntoRoot(
    folders: Record<string, TagFolder>,
    tagId: string,
): Record<string, TagFolder> {
    const root = Object.values(folders).find(
        (folder) => folder.name.toLowerCase() === 'root',
    )
    if (!root) {
        return folders
    }

    return {
        ...folders,
        [root.id]: {
            ...root,
            members: [
                ...root.members.filter((member) => member.id !== tagId),
                {
                    id: tagId,
                    type: 'tag',
                    position: root.members.length + 1,
                },
            ],
            updated_at: Date.now(),
        },
    }
}

export function createDemoPageInteractionsModule(params: {
    modules: BackgroundModuleRemoteInterfaces
    store: DemoShadowLogic
    page: DemoPageServiceInterface
    preview: boolean
}): BackgroundModuleRemoteInterfaces['pageInteractions'] {
    const { modules, store, page, preview } = params
    const receiptContentIds = new Map<string, string>()

    function savePreviewUrl(url: string, tagIds?: string[]) {
        const normalized = normalizeUrl(url)
        const existing = Object.values(store.getState().contentEntities).find(
            (item) => item.type === 'web' && item.normalized_url === normalized,
        )
        if (existing) return { entity: existing, isNew: false }
        const now = Date.now()
        const entity: PageEntity = {
            id: generateUUID(),
            type: 'web',
            url,
            normalized_url: normalized,
            title: url,
            tag_ids: tagIds,
            created_at: now,
            updated_at: now,
        }
        addDemoContentEntities(store, [entity])
        return { entity, isNew: true }
    }

    return withDemoOverrides<
        BackgroundModuleRemoteInterfaces['pageInteractions']
    >(modules.pageInteractions, {
        createNewTag: async ({ id, tagName }) => {
            const tagId =
                id?.trim() || (await modules.pageInteractions.generateTagId())
            const tag = createDemoTagEntity({ id: tagId, name: tagName })
            store.update((state) => ({
                ...state,
                tagEntities: {
                    ...state.tagEntities,
                    [tagId]: tag,
                },
                tagFolders: mergeTagIntoRoot(state.tagFolders, tagId),
            }))
            modules.pageInteractions.events.emitDetached({
                type: 'tagsStorageChanges',
                changes: {
                    created: [
                        {
                            id: tagId,
                            data: tag,
                            writePending: false,
                        },
                    ],
                    updated: [],
                    deleted: [],
                },
            })
            return { tagId }
        },
        renameTag: async () => undefined,
        deleteTag: async () => undefined,
        updateTag: async () => undefined,
        getAutoTaggingRules: async () => [],
        getAutoTaggingRulesForTagIds: async () => [],
        createAutoTaggingRule: async () => ({ ruleId: generateUUID() }),
        updateAutoTaggingRule: async () => undefined,
        deleteAutoTaggingRule: async () => undefined,
        addTagRelationship: async () => undefined,
        removeTagFromContentEntity: async () => undefined,
        createAnnotation: async (annotation) => ({ id: annotation.id }),
        deleteAnnotation: async () => undefined,
        updateAnnotation: async () => undefined,
        saveAnnotationWithRelationships: async (input) => {
            const annotation = createDemoAnnotationEntity({
                id: input.annotationId,
                metadata: input.annotationMetadata,
                tagIds: input.tag_ids,
            })
            addDemoContentEntities(store, [annotation])
            addDemoReferences({
                store,
                sourceId: annotation.id,
                targetIds: input.relatedContentIds ?? [],
            })
        },
        setAnnotationPrivate: async ({ annotationId, isPrivate }) => {
            const entity = store.getState().contentEntities[annotationId]
            if (!entity || entity.type !== 'annotation') {
                throw new Error('Note not found')
            }
            const nextEntity = {
                ...entity,
                updated_at: Date.now(),
            }
            if (isPrivate) {
                nextEntity.private = true
            } else {
                delete nextEntity.private
            }

            addDemoContentEntities(store, [nextEntity])
        },
        saveSelector: async ({ selector }) => {
            addDemoContentEntities(store, [selector])
        },
        saveSelectors: async ({ selectors }) => {
            const entities = selectors.map(({ selector }) => selector)
            addDemoContentEntities(store, entities)
            return entities.map(toDemoSelectorSaveResult)
        },
        updateSelector: async ({ selector }) => {
            addDemoContentEntities(store, [selector])
        },
        createReferenceBetweenContentEntities: async ({
            sourceContentId,
            targetContentId,
        }) => {
            addDemoReferences({
                store,
                sourceId: sourceContentId,
                targetIds: [targetContentId],
            })
            return { id: `${sourceContentId}:${targetContentId}` }
        },
        getContentInfoByExternalId: async (params) => {
            const demoEntity = getDemoEntityByExternalId(
                store,
                params.externalId,
            )
            if (demoEntity) {
                return { page: demoEntity, unsaved: false }
            }

            return modules.pageInteractions.getContentInfoByExternalId(params)
        },
        createPageFromData: async ({ data }) => {
            if (data.type === 'youtube') {
                const entity = createDemoYoutubeEntity(data)
                addDemoContentEntities(store, [entity])
                return entity
            }

            return modules.pageInteractions.createPageFromData({ data })
        },
        saveCurrentPage: async () => {
            const now = Date.now()
            const url = getDemoCurrentPageUrl(page)
            const entity = {
                id: `demo-saved-page-${now}`,
                type: 'web',
                url,
                title: page.title || page.url,
                created_at: now,
                updated_at: now,
                unsaved: true,
            } as ContentEntity
            addDemoContentEntities(store, [entity])
            return entity
        },
        getCurrentWindowTabImportPreview: async () => {
            const url = getDemoCurrentPageUrl(page)
            return {
                supportedTabs: [
                    {
                        tabId: 1,
                        title: page.title || url,
                        url,
                    },
                ],
                unsupportedTabs: [],
            }
        },
        saveCurrentWindowTabs: async ({ tabIds }) => {
            if (!tabIds.includes(1)) {
                return { results: [], acceptedTabIds: [] }
            }
            const now = Date.now()
            const url = getDemoCurrentPageUrl(page)
            const entity = {
                id: `demo-saved-window-tab-${now}`,
                type: 'web',
                url,
                title: page.title || page.url,
                created_at: now,
                updated_at: now,
                unsaved: true,
            } as ContentEntity
            addDemoContentEntities(store, [entity])
            return {
                results: [{ ok: true, entity, isNew: true }],
                acceptedTabIds: [1],
            }
        },
        ...(preview
            ? ({
                  getCurrentUserContentIdForLibraryEntryId: async ({
                      libraryEntryId,
                  }) =>
                      store.getState().contentEntities[libraryEntryId]?.id ??
                      null,
                  getTagEntities: async ({ tag_ids }) =>
                      tag_ids
                          .map((id) => store.getState().tagEntities[id])
                          .filter(Boolean),
                  getAllTagsSorted: async () =>
                      Object.values(store.getState().tagEntities),
                  getReferencesForContentId: async ({
                      contentId,
                      noteAuthorScope,
                  }) => {
                      const {
                          contentEntities,
                          referencesByContentEntityId,
                          tagEntities,
                      } = store.getState()
                      const related = Object.values(contentEntities).filter(
                          (item) =>
                              item.type === 'selector' &&
                              item.target_id === contentId,
                      )
                      const notes = Object.values(contentEntities).filter(
                          (item) =>
                              item.type === 'annotation' &&
                              item.reference_content_ids?.some(
                                  (id) =>
                                      id === contentId ||
                                      related.some(
                                          (selector) => selector.id === id,
                                      ),
                              ),
                      )
                      if (noteAuthorScope === 'shared')
                          return {
                              contentEntities: [],
                              tagEntities: [],
                              rootReferenceIds: [],
                          }
                      return {
                          contentEntities: [...related, ...notes],
                          rootReferenceIds: [...related, ...notes].map(
                              (item) => item.id,
                          ),
                          tagEntities: Object.values(tagEntities),
                          referencesByContentEntityId,
                      }
                  },
                  deleteFailedUrlInboxEntryByNormalizedUrl: async () => {},
                  listFailedUrlInboxEntries: async () => [],
                  saveContentEntityBatch: async ({ items }) => ({
                      results: items.map(({ data, tag_ids }) =>
                          data.url
                              ? {
                                    ok: true as const,
                                    ...savePreviewUrl(data.url, tag_ids),
                                }
                              : {
                                    ok: false as const,
                                    error: 'Enter a URL to save it in the demo.',
                                },
                      ),
                  }),
              } satisfies Partial<
                  BackgroundModuleRemoteInterfaces['pageInteractions']
              >)
            : {}),
        saveContentEntity: (async (input) => {
            if (
                preview &&
                'data' in input &&
                input.data.url &&
                !('type' in input.data && input.data.type)
            ) {
                return savePreviewUrl(input.data.url, input.tag_ids).entity
            }
            const entity = (
                'data' in input ? input.data : input
            ) as ContentEntity
            addDemoContentEntities(store, [entity])
            if (
                typeof input === 'object' &&
                input != null &&
                'responseMode' in input &&
                input.responseMode === 'receipt'
            ) {
                const processingRequestId = generateUUID()
                receiptContentIds.set(processingRequestId, entity.id)
                return {
                    ok: true,
                    processingRequestId,
                }
            }
            return entity
        }) as BackgroundModuleRemoteInterfaces['pageInteractions']['saveContentEntity'],
        subscribeToContentProcessingRealtime: async (params) => {
            if (receiptContentIds.has(params.jobId)) {
                return
            }
            return modules.pageInteractions.subscribeToContentProcessingRealtime(
                params,
            )
        },
        getContentProcessingJobStatus: async ({ jobId }) => {
            const contentEntityId = receiptContentIds.get(jobId)
            if (!contentEntityId) {
                return modules.pageInteractions.getContentProcessingJobStatus({
                    jobId,
                })
            }
            return {
                jobId,
                contentEntityId,
                currentStage: 'completed',
                overallStatus: 'completed',
                fetchStatus: 'completed',
                enrichmentStatus: 'skipped',
                indexingStatus: 'skipped',
                autoTaggingStatus: 'skipped',
            }
        },
        getContentEntities: async (params) => {
            const contentEntities = store.getState().contentEntities
            const demoEntities = params.contentIds
                .map((id) => contentEntities[id])
                .filter((entity): entity is ContentEntity => entity != null)
            const liveIds = params.contentIds.filter(
                (id) => contentEntities[id] == null,
            )
            const liveEntities =
                !preview && liveIds.length > 0
                    ? await modules.pageInteractions.getContentEntities({
                          ...params,
                          contentIds: liveIds,
                      })
                    : []
            return [...demoEntities, ...liveEntities]
        },
        getAllTagEntities: async () => {
            const liveTags = preview
                ? []
                : await modules.pageInteractions
                      .getAllTagEntities()
                      .catch(() => [])
            return [...liveTags, ...Object.values(store.getState().tagEntities)]
        },
    })
}
