import type { PageInteractionsStorage } from '../storage'
import { PageInteractionsLogic } from './page-interactions-logic'

export { PageInteractionsLogic } from './page-interactions-logic'

export function composePageInteractionsStorage<
    T extends PageInteractionsStorage,
>(storage: T): T {
    const logic = new PageInteractionsLogic(storage)
    Object.assign(storage, {
        saveContentEntity: logic.saveContentEntity,
        addContentEntity: logic.saveContentEntity,
        saveUserLibraryEntry: logic.saveUserLibraryEntry,
        saveUserLibraryReference: logic.saveUserLibraryReference,
        upsertContentEntityRelationship: logic.upsertContentEntityRelationship,
        saveSelector: logic.saveSelector,
        updateSelector: logic.updateSelector,
        patchContentEntityMetadata: logic.patchContentEntityMetadata,
        deleteAnnotationsForPage: logic.deleteAnnotationsForPage,
        deletePageForUser: logic.deletePageForUser,
        deletePageEntityById: logic.deletePageEntityById,
        deleteAnnotationByContentId: logic.deleteAnnotationByContentId,
        deleteSelectorByContentId: logic.deleteSelectorByContentId,
    })
    return storage
}
