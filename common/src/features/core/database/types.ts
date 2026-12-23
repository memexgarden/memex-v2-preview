import type { CommonDataClient } from "./database-client-types";

export interface DBDocument {
  id: string;
  created_at: number;
  updated_at: number;
}

export interface CreateParams<T> {
  data: T;
  now?: number;
}

export interface CreateResult {
  id: string;
}

export interface UpdateResult {
  updated_at: number;
}

export interface DeleteResult {
  deleted_at: number;
}

export interface ReadResult<T> {
  data: T;
}

export interface CommonStorageModuleDeps {
  storage: CommonDataClient;
  getServerTimestamp?: () => number;
}

export interface ClientStorageModuleDeps {
  storage: CommonDataClient;
}

export type StorageChange<DBEntity> = {
  id: string;
  data: DBEntity;
  writePending: boolean;
};

export interface StorageChanges<DBEntity> {
  created: Array<StorageChange<DBEntity>>;
  updated: Array<StorageChange<DBEntity>>;
  deleted: Array<StorageChange<never>>;
}
