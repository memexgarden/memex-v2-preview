import type { BookContentEntity } from '@app/common/features/page-interactions/types'

export type {
    KindleBookImportSource,
    KindleImportAnnotation,
    KindleImportBook,
    KindleImportMediaType,
    KindleImportSettings,
    KindleImportSettingsConfig,
    UpdateKindleImportSettingsInput,
} from '@app/common/features/books/kindle-import'

export type KindleImportBookContentPatch = Partial<BookContentEntity> & {
    type: 'book'
}

export {
    KINDLE_IMPORT_AUTH_QUERY_PARAM,
    KINDLE_IMPORT_AUTH_QUERY_VALUE,
} from '@/features/kindle-import-routing/auth-intent'

export const KINDLE_IMPORT_ONBOARDING_QUERY_PARAM = 'kindleImport'
