import type { PageInteractionsStorage } from "@app/common/features/page-interactions/storage";
import type { AIChatStorage } from "@app/common/features/ai-chat/storage";
import type { UsersStorage } from "@app/common/features/users/storage";
import type { PromptTemplatesStorage } from "@app/common/features/prompt-templates/storage";
import type { MediaTranscriptionStorage } from "@app/common/features/media-transcription/storage";
import type { BlogStorage } from "@app/common/features/blog/storage";
import type { TagPickerStorage } from "@app/common/features/tag-picker/storage";
import type { ViewsStorage } from "@app/common/features/views/storage";
import type { LibraryResourceStorage } from "@app/common/features/library-resources/storage";
import { ImageSupportStorage } from "@/features/image-support/storage/image-support-storage";
import type { ContentViewerFilesStorageInterface } from "@/features/content-viewer/storage";
import type { SaveOutboxStorageInterface } from "@/features/save-outbox/storage";
import type { PromptTemplatesIndexedDbStorage } from "@/features/prompt-templates/storage";
import type { AIModelCatalogStorageInterface } from "@/features/ai-chat/storage/model-catalog";
import type { SearchPerformanceStorage } from "@/features/search-performance/storage";
import type { AuthStorage } from "@/features/auth/storage/auth-storage";

export interface CommonStorageModules {
  pageInteractions: PageInteractionsStorage;
  aiChat: AIChatStorage;
  user: UsersStorage;
  promptTemplates: PromptTemplatesStorage;
  mediaTranscription: MediaTranscriptionStorage;
  blog: BlogStorage;
  tagPicker: TagPickerStorage;
  views: ViewsStorage;
  libraryResources: LibraryResourceStorage;
}

export interface StorageModules extends CommonStorageModules {
  aiModelCatalog: AIModelCatalogStorageInterface;
  promptTemplatesMirror: PromptTemplatesIndexedDbStorage;
  imageSupport: ImageSupportStorage;
  contentViewerFiles: ContentViewerFilesStorageInterface;
  saveOutbox: SaveOutboxStorageInterface;
  searchPerformance: SearchPerformanceStorage;
  auth: AuthStorage;
}
