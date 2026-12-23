import type { UsersStorageInterface } from "./types";

/** The object store of the user images. */
export interface UserImageObjectStore {
  downloadObject: (params: {
    bucket: string;
    path: string;
  }) => Promise<{ data: unknown; error: (Error & { code?: string }) | null }>;
  moveObject: (params: {
    bucket: string;
    fromPath: string;
    toPath: string;
  }) => Promise<{ error: Error | null }>;
  uploadObject: (params: {
    bucket: string;
    path: string;
    body: ArrayBuffer | Uint8Array;
    contentType: string;
    upsert: boolean;
  }) => Promise<{ error: Error | null }>;
}

export class UsersStorage implements UsersStorageInterface {
  constructor(private readonly deps: UserImageObjectStore) {}

  async hasUserImageAsset(path: string): Promise<boolean> {
    const { data, error } = await this.deps.downloadObject({
      bucket: "images",
      path: path,
    });
    if (error && error.code !== "NoSuchKey") {
      throw error;
    }
    return data != null;
  }

  async moveUserImageAsset(fromPath: string, toPath: string): Promise<void> {
    const { error } = await this.deps.moveObject({
      bucket: "images",
      fromPath: fromPath,
      toPath: toPath,
    });
    if (error) {
      throw error;
    }
  }

  async uploadUserImageAsset(params: {
    path: string;
    bytes: ArrayBuffer | Uint8Array;
    contentType: string;
  }): Promise<void> {
    const { error } = await this.deps.uploadObject({
      bucket: "images",
      path: params.path,
      body: params.bytes,
      contentType: params.contentType,
      upsert: true,
    });
    if (error) {
      throw error;
    }
  }
}
