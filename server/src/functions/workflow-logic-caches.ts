import { getEnv } from '~/utils/env'
import { FetchImageProxyLogic } from '~/features/images/logic/fetch-image-proxy-logic'
import type { ImagesServiceInterface } from '~/features/images/services/types'
import { KindleClippingsLogic } from '~/features/kindle-clippings/logic/kindle-clippings-logic'
import { EdgeBackgroundTaskService } from '~/features/kindle-clippings/services/edge-background-task-service'
import { BooksLogic } from '~/features/books/logic'
import { RailwayDeploymentWebhookLogic } from '~/features/railway-monitoring/logic/railway-deployment-webhook-logic'
import type { FunctionHandlerDeps } from './types'

type KindleClippingsServices = Pick<
    FunctionHandlerDeps['services'],
    'books' | 'kindleClippings' | 'edgeRuntime'
>

// Reuse Kindle Logic when workflow sets share provider services.
const kindleLogicByService = new WeakMap<
    KindleClippingsServices['kindleClippings'],
    WeakMap<KindleClippingsServices['books'], KindleClippingsLogic>
>()

export function getKindleClippingsLogic({
    books,
    kindleClippings,
    edgeRuntime,
}: KindleClippingsServices): KindleClippingsLogic {
    let logicByBookService = kindleLogicByService.get(kindleClippings)
    if (!logicByBookService) {
        logicByBookService = new WeakMap()
        kindleLogicByService.set(kindleClippings, logicByBookService)
    }

    let logic = logicByBookService.get(books)
    if (!logic) {
        const booksLogic = new BooksLogic(books)
        logic = new KindleClippingsLogic({
            services: { kindleClippings },
            enrichBook: (entity) => booksLogic.enrichBook(entity),
            edgeBackgroundTask: new EdgeBackgroundTaskService(() =>
                edgeRuntime.getWaitUntil(),
            ),
        })
        logicByBookService.set(books, logic)
    }
    return logic
}

// Some runtimes rebuild request dependencies but reuse the image Service.
const imageProxyByService = new WeakMap<
    ImagesServiceInterface,
    FetchImageProxyLogic
>()

export function getImageProxyLogic(
    images: ImagesServiceInterface,
): FetchImageProxyLogic {
    const existing = imageProxyByService.get(images)
    if (existing) {
        return existing
    }
    const logic = new FetchImageProxyLogic({
        images,
        functionsUrl: getEnv('MEMEX_FUNCTIONS_URL').trim().replace(/\/+$/, ''),
    })
    imageProxyByService.set(images, logic)
    return logic
}

const railwayWebhookLogics = new WeakMap<
    FunctionHandlerDeps['services']['backendSentry'],
    RailwayDeploymentWebhookLogic
>()

export function createRailwayDeploymentWebhookWorkflow({
    backendSentry,
    secret,
}: {
    backendSentry: FunctionHandlerDeps['services']['backendSentry']
    secret: string
}): FunctionHandlerDeps['railwayDeploymentWebhookWorkflow'] {
    let railwayWebhookLogic = railwayWebhookLogics.get(backendSentry)
    if (!railwayWebhookLogic) {
        railwayWebhookLogic = new RailwayDeploymentWebhookLogic({
            storage: {},
            services: { backendSentry },
        })
        railwayWebhookLogics.set(backendSentry, railwayWebhookLogic)
    }
    return {
        secret,
        handle: railwayWebhookLogic.handle.bind(railwayWebhookLogic),
    }
}
