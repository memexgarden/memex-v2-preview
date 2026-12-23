export interface PdfSourceServiceInterface {
  fetchPdfSource(sourceUrl: string): Promise<Uint8Array>;
}
