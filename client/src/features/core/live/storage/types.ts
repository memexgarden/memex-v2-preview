import type { CommonStorageModules } from "@app/common/features/core/types";
import { ImageSupportStorage } from "@/features/images/storage/image-support-storage";
import type { ContentViewerFilesStorageInterface } from "@/features/content-viewer/utils/file-cache-key";
import type { SaveOutboxStorageInterface } from "@/features/save-outbox/storage/types";
import type { PromptTemplatesIndexedDbStorage } from "@/features/prompt-templates/storage/prompt-templates-indexed-db-storage";
import type { AIModelCatalogStorageInterface } from "@/features/ai-chat/storage/ai-model-catalog-storage";
import type { SearchPerformanceStorage } from "@/features/search-performance/storage/search-performance-storage";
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
