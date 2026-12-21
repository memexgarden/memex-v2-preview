import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { PdfNativeDocumentService } from '../../features/pdf-ingestion/services/pdf-native-document-service'
import type {
    PdfNativeDocument,
    PdfRendererOperations,
    PdfRendererRequest,
    PdfRendererResponse,
} from '../../features/pdf-ingestion/types'
import { isWorkerPayload } from './types'

const documents = new Map<number, PdfNativeDocument>()
const documentService = new PdfNativeDocumentService(
    new ConsoleLoggerService({ minLevel: 'info' }),
)

function parseRequest(value: unknown): PdfRendererRequest {
    if (
        !isWorkerPayload(value) ||
        typeof value.id !== 'number' ||
        !Number.isInteger(value.id)
    ) {
        throw new Error('PDF renderer request id is required')
    }
    const { id, operation, payload } = value
    if (operation === 'close') return { id, operation, payload: undefined }
    if (!isWorkerPayload(payload))
        throw new Error('PDF renderer request payload is required')
    if (operation === 'open') {
        if (!(payload.sourceBytes instanceof Uint8Array))
            throw new Error('PDF renderer source bytes are required')
        return { id, operation, payload: { sourceBytes: payload.sourceBytes } }
    }
    if (
        typeof payload.documentId !== 'number' ||
        !Number.isInteger(payload.documentId)
    ) {
        throw new Error('PDF renderer document id is required')
    }
    const documentId = payload.documentId
    if (operation === 'renderCover' || operation === 'closeDocument')
        return { id, operation, payload: { documentId } }
    if (
        typeof payload.pageNumber !== 'number' ||
        !Number.isInteger(payload.pageNumber)
    ) {
        throw new Error('PDF renderer page number is required')
    }
    const pageNumber = payload.pageNumber
    if (operation === 'extractPageImages')
        return { id, operation, payload: { documentId, pageNumber } }
    if (operation === 'renderPage')
        return {
            id,
            operation,
            payload: {
                documentId,
                pageNumber,
                includeExtractedImages: payload.includeExtractedImages === true,
            },
        }
    throw new Error(`Unknown PDF renderer operation: ${String(operation)}`)
}

function getDocument(documentId: number): PdfNativeDocument {
    const document = documents.get(documentId)
    if (!document)
        throw new Error(`PDF renderer document ${documentId} is not open`)
    return document
}

function sendResponse(response: PdfRendererResponse): void {
    if (!process.send)
        throw new Error('PDF renderer requires a parent IPC channel')
    process.send(response)
}

async function handleRequest(message: unknown): Promise<void> {
    let requestId = -1
    try {
        const request = parseRequest(message)
        requestId = request.id
        let result: PdfRendererOperations[keyof PdfRendererOperations]['result'] =
            undefined
        switch (request.operation) {
            case 'open': {
                const document = await documentService.openDocument(
                    request.payload.sourceBytes,
                )
                documents.set(request.id, document)
                result = {
                    documentId: request.id,
                    totalPages: document.totalPages,
                    fileMetadata: document.fileMetadata,
                }
                break
            }
            case 'renderCover':
                result = getDocument(request.payload.documentId).renderCover()
                break
            case 'renderPage':
                result = getDocument(request.payload.documentId).renderPage(
                    request.payload,
                )
                break
            case 'extractPageImages':
                result = await getDocument(
                    request.payload.documentId,
                ).extractPageImages(request.payload.pageNumber)
                break
            case 'closeDocument':
                await documents.get(request.payload.documentId)?.destroy()
                documents.delete(request.payload.documentId)
                break
            case 'close': {
                const outcomes = await Promise.allSettled(
                    [...documents.values()].map((document) =>
                        document.destroy(),
                    ),
                )
                documents.clear()
                const failed = outcomes.find(
                    (outcome) => outcome.status === 'rejected',
                )
                if (failed?.status === 'rejected') throw failed.reason
                break
            }
        }
        sendResponse({ id: request.id, result })
    } catch (error) {
        const normalized =
            error instanceof Error ? error : new Error(String(error))
        sendResponse({
            id: requestId,
            error: {
                name: normalized.name,
                message: normalized.message,
                stack: normalized.stack,
            },
        })
    }
}

// A terminated supervisor must not leave a renderer running without an owner.
process.once('disconnect', () => process.exit(1))
process.on('message', (message: unknown) => {
    void handleRequest(message)
})
sendResponse({ ready: true })
