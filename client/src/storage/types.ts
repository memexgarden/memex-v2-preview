import type { CommonStorageModules } from "@app/common/features/core/types";
import { ImageSupportStorage } from "@/features/image-support/storage/image-support-storage";
import type { ContentViewerFilesStorageInterface } from "@/features/content-viewer/storage";
import type { SaveOutboxStorageInterface } from "@/features/save-outbox/storage";
import type { PromptTemplatesIndexedDbStorage } from "@/features/prompt-templates/storage";
import type { AIModelCatalogStorageInterface } from "@/features/ai-chat/storage/model-catalog";
import type { SearchPerformanceStorage } from "@/features/search-performance/storage";
import type { AuthStorage } from "@/features/auth/storage/auth-storage";

export interface StorageModules extends CommonStorageModules {
  aiModelCatalog: AIModelCatalogStorageInterface;
  promptTemplatesMirror: PromptTemplatesIndexedDbStorage;
  imageSupport: ImageSupportStorage;
  contentViewerFiles: ContentViewerFilesStorageInterface;
  saveOutbox: SaveOutboxStorageInterface;
  searchPerformance: SearchPerformanceStorage;
  auth: AuthStorage;
}
