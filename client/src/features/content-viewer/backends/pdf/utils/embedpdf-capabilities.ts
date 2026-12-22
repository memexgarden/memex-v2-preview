import type {
  DocumentManagerCapability,
  PluginRegistry,
} from "@embedpdf/react-pdf-viewer";

export function getEmbedPdfCapability<TCapability>(
  registry: PluginRegistry | null,
  pluginId: string,
): TCapability | null {
  const plugin = registry?.getPlugin(pluginId);
  return plugin?.provides?.() as TCapability | null;
}

export function getEmbedPdfActiveDocumentId(params: {
  documentManager?: DocumentManagerCapability | null;
}): string | null {
  const activeDocumentId = params.documentManager?.getActiveDocumentId();
  if (activeDocumentId) {
    return activeDocumentId;
  }

  const loadedDocument = params.documentManager
    ?.getOpenDocuments()
    .find((documentState) => documentState.status === "loaded");
  if (loadedDocument?.id) {
    return loadedDocument.id;
  }

  return params.documentManager?.getOpenDocuments()[0]?.id ?? null;
}
