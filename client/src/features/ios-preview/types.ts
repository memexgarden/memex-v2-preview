import type { Effect } from "effect";

export type IosPreviewDevicePreset = "iphone" | "ipad" | "ratio1024x500";

export type IosPreviewExportedFile = {
  device: IosPreviewDevicePreset;
  path: string;
  width: number;
  height: number;
};

export interface IosExportServiceInterface {
  requestExport(params: {
    endpoint: string;
    previewUrl: string;
    timeoutMs: number;
  }): Effect.Effect<IosPreviewExportedFile[], unknown>;
}
