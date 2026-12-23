import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { App, TAbstractFile, TFile, Vault } from "obsidian";
import { TFolder } from "obsidian";

export interface ObsidianVaultStorageInterface {
  getFolderPaths(): string[];
  ensureFolder(folderPath: string): Promise<void>;
  getFile(path: string): TAbstractFile | null;
  isMarkdownFile(file: TAbstractFile): file is TFile;
  createFile(path: string, contents: string): Promise<TFile>;
  readFile(file: TFile, read?: StorageReadOptions): Promise<string>;
  processFile(
    file: TFile,
    transform: (contents: string) => string,
  ): Promise<void>;
  findMarkdownFile(
    params: {
      matches: (markdown: string) => boolean;
    },
    read?: StorageReadOptions,
  ): Promise<TFile | null>;
}

export class ObsidianVaultStorage implements ObsidianVaultStorageInterface {
  private readonly vault: Vault;

  constructor(app: Pick<App, "vault">) {
    this.vault = app.vault;
  }

  getFolderPaths(): string[] {
    return this.vault
      .getAllLoadedFiles()
      .filter((file): file is TFolder => file instanceof TFolder)
      .map((folder) => folder.path);
  }

  async ensureFolder(folderPath: string): Promise<void> {
    const normalizedPath = normalizePath(folderPath);
    const segments = normalizedPath.split("/").filter(Boolean);
    let currentPath = "";

    for (const segment of segments) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;

      if (this.vault.getAbstractFileByPath(currentPath) != null) {
        continue;
      }

      await this.vault.createFolder(currentPath);
    }
  }

  getFile(path: string): TAbstractFile | null {
    return this.vault.getAbstractFileByPath(path);
  }

  isMarkdownFile(file: TAbstractFile): file is TFile {
    return this.vault
      .getMarkdownFiles()
      .some((markdownFile) => markdownFile.path === file.path);
  }

  async createFile(path: string, contents: string): Promise<TFile> {
    return this.vault.create(path, contents);
  }

  async readFile(file: TFile, read?: StorageReadOptions): Promise<string> {
    return readStorage(read, () => this.vault.read(file));
  }

  async processFile(
    file: TFile,
    transform: (contents: string) => string,
  ): Promise<void> {
    await this.vault.process(file, transform);
  }

  async findMarkdownFile(
    params: {
      matches: (markdown: string) => boolean;
    },
    read?: StorageReadOptions,
  ): Promise<TFile | null> {
    read?.signal?.throwIfAborted();
    for (const file of this.vault.getMarkdownFiles()) {
      const markdown = await readStorage(read, () => this.vault.read(file));
      if (params.matches(markdown)) {
        return file;
      }
    }

    return null;
  }
}

function normalizePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/|\/$/g, "");
}
