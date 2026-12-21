export interface ClipboardServiceInterface {
  writeText(text: string): Promise<void>;
}
