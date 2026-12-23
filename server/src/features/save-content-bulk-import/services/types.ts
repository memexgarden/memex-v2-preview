export type SaveContentBulkImportQueuedItem = {
  id: string;
  parent_request_id: string | null;
};

export type SaveContentBulkImportItemOutcome = {
  ok: true;
  claimed?: boolean;
  failed?: boolean;
};

export interface SaveContentBulkImportWorkerServiceInterface {
  invokeQueuedItem(input: {
    item: SaveContentBulkImportQueuedItem;
    staleAfterMinutes: number;
  }): Promise<SaveContentBulkImportItemOutcome>;
}
