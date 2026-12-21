// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { MemoryLoggerService } from '@app/common/features/core/services/memory-logger-service'
import { mapPublicWebContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import { getContentIdForUrl } from '@app/common/features/page-interactions/utils'
import { CryptoService } from '@app/common/services/crypto-service'
import { createRuntimeConfig } from '@app/common/services/runtime-config'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { ProfileCardTrigger } from '@/features/profile-card/ui'
import { mountHighlightUserBubbles } from '../ui/highlight-user-bubbles'
import { setupLogicTest } from '@/features/core/tests/full-application'
import article from '@/features/testing/fixtures/content-types/web.json'
import { WebExtensionService } from '@/features/web-extension-api/services'
import { createRpcClient } from '@/features/web-extension-rpc'
import { DirectRpcTransport } from '@/features/web-extension-rpc/transports/direct'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { AnnotationBrowserService } from '../services/annotation-browser-service'
import { AnnotationHighlightingService } from '../services/annotation-highlighting-service'
import { HighlightDom } from '../services/highlight-dom'
import {
    HighlightAnchoringGlobalLogicPlugin,
    type HighlightAnchoringGlobalState,
} from './index'

async function setupPage() {
    const source = new DOMParser().parseFromString(
        article.page.cleanedHtml,
        'text/html',
    )
    const paragraphs = [...source.querySelectorAll('p')]
        .slice(0, 2)
        .map((p) => p.textContent)
    document.body.replaceChildren(
        ...paragraphs.map((text) => {
            const p = document.createElement('p')
            p.textContent = text
            return p
        }),
    )
    const externalId = getContentIdForUrl(article.url)
    const pageId = mapPublicWebContentIdDeterministicSync({ externalId })
    const logger = new MemoryLoggerService()
    const dom = new HighlightDom({ document }, new CryptoService(crypto))
    const renderer = new AnnotationHighlightingService(dom, {
        logger,
        loadUserBubbles: async () => ({
            mountHighlightUserBubbles: (params) =>
                mountHighlightUserBubbles({ ...params, ProfileCardTrigger }),
        }),
    })
    const annotations = Object.assign(dom, {
        renderHighlights: renderer.renderHighlights.bind(renderer),
        renderOneHighlight: renderer.renderOneHighlight.bind(renderer),
        createHighlightSelector:
            renderer.createHighlightSelector.bind(renderer),
    })
    const globalState: HighlightAnchoringGlobalState = {
        currentContentEntity: pageId,
        contentEntities: {},
        referencesByContentEntityId: {},
        publicUserProfilesById: {},
        user: null,
        settings: {},
    }
    const background = createRpcClient<BackgroundModuleRemoteInterfaces>(
        new DirectRpcTransport(),
    )
    const webExtension = new WebExtensionService(undefined, window)
    const incoming = new EventEmitter<
        Extract<ExtUIEvent, { type: 'rerenderHighlights' }>
    >()
    const outgoing = new EventEmitter<ExtUIEvent>()
    const { logic } = await setupLogicTest(
        {},
        () =>
            new HighlightAnchoringGlobalLogicPlugin({
                services: { logger },
                getGlobalState: () => globalState,
                annotations,
                browser: new AnnotationBrowserService(),
                pageInteractions: background.pageInteractions,
                webExtension,
                errorHandling: background.errorHandling,
                runtimeConfig: createRuntimeConfig({
                    environment: {
                        publicOrigin: process.env.MEMEX_PUBLIC_ORIGIN,
                        mode: 'test',
                    },
                }),
                buildFlags: { isWebApp: false },
                events: {
                    listen: (listener) => incoming.listen(listener),
                    emitDetached: (event) => outgoing.emitDetached(event),
                },
                updateContentEntity: (entity) => {
                    globalState.contentEntities[entity.id] = entity
                },
                deleteAnnotation: (annotationContentId) =>
                    background.pageInteractions.deleteAnnotation({
                        annotationContentId,
                    }),
                isExtensionContextInvalid: () =>
                    webExtension.isRuntimeContextInvalidated(),
            }),
    )
    const select = async (index: number) => {
        const range = document.createRange()
        range.selectNodeContents(document.body.children[index])
        const selector = await renderer.createHighlightSelector(
            range,
            pageId,
            externalId,
            crypto.randomUUID(),
        )
        if (!selector) throw new Error('Failed to select article text')
        return selector
    }
    const first = await select(0)
    const second = await select(1)
    globalState.contentEntities[first.id] = first
    return { logic, globalState, first, second, paragraphs }
}

afterEach(() => document.body.replaceChildren())

it('keeps the existing Wikipedia range as another note arrives and removes only deleted highlights', async () => {
    const { logic, globalState, first, second, paragraphs } = await setupPage()
    await logic.rerenderHighlightsForCurrentState()
    const original = document.querySelector('memex-highlight')
    expect(original?.textContent).toBe(paragraphs[0])
    globalState.contentEntities[second.id] = second
    await logic.rerenderHighlightsForCurrentState()
    expect(document.querySelector('memex-highlight')).toBe(original)
    expect(
        [...document.querySelectorAll('memex-highlight')].map(
            (node) => node.textContent,
        ),
    ).toEqual(paragraphs)
    delete globalState.contentEntities[second.id]
    globalState.contentEntities[first.id] = { ...first, color: 2 }
    const oldColor = original?.getAttribute('style')
    await logic.rerenderHighlightsForCurrentState()
    expect(document.querySelectorAll('memex-highlight')).toHaveLength(1)
    expect(document.querySelector('memex-highlight')).toBe(original)
    expect(original?.getAttribute('style')).not.toBe(oldColor)
})

it('does not reinsert a stale highlight when navigation clears a pending render', async () => {
    const { logic } = await setupPage()
    const pending = logic.rerenderHighlightsForCurrentState()
    logic.clearRenderedHighlights()
    await pending
    expect(document.querySelector('memex-highlight')).toBeNull()
    expect(logic.state.renderedHighlights.size).toBe(0)
})

it('does not duplicate a personal range when the next render starts before it finishes', async () => {
    const { logic, globalState, second, paragraphs } = await setupPage()
    const pending = logic.rerenderHighlightsForCurrentState()
    globalState.contentEntities[second.id] = second
    await Promise.all([pending, logic.rerenderHighlightsForCurrentState()])
    expect(
        [...document.querySelectorAll('memex-highlight')].map(
            (node) => node.textContent,
        ),
    ).toEqual(paragraphs)
    logic.clearRenderedHighlights()
    expect(document.querySelector('memex-highlight')).toBeNull()
})

it('re-anchors a replaced paragraph and preserves its untouched sibling', async () => {
    const { logic, globalState, second, paragraphs } = await setupPage()
    globalState.contentEntities[second.id] = second
    await logic.rerenderHighlightsForCurrentState()
    const sibling = document.body.children[1].querySelector('memex-highlight')
    document.body.children[0].textContent = paragraphs[0]
    await logic.rerenderHighlightsForCurrentState()
    expect(document.querySelector('memex-highlight')?.textContent).toBe(
        paragraphs[0],
    )
    expect(document.body.children[1].querySelector('memex-highlight')).toBe(
        sibling,
    )
})

it('adds and removes a shared author on the same text without replacing the personal range', async () => {
    const { logic, globalState, first, paragraphs } = await setupPage()
    await logic.rerenderHighlightsForCurrentState()
    const original = document.querySelector('memex-highlight')
    const noteId = crypto.randomUUID()
    globalState.contentEntities[noteId] = {
        id: noteId,
        type: 'annotation',
        user_id: crypto.randomUUID(),
        text: paragraphs[1],
        content: { type: 'text', text: paragraphs[1] },
        reference_content_ids: [first.id],
        created_at: Date.now(),
        updated_at: Date.now(),
    }
    await logic.rerenderHighlightsForCurrentState()
    expect(document.querySelector('memex-highlight')).toBe(original)
    expect(
        original?.querySelectorAll('.memex-highlight-user-bubble-avatar'),
    ).toHaveLength(1)
    delete globalState.contentEntities[noteId]
    await logic.rerenderHighlightsForCurrentState()
    expect(document.querySelector('memex-highlight')).toBe(original)
    expect(original?.querySelector('.memex-highlight-user-bubbles')).toBeNull()
})
