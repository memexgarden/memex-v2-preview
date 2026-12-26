import type { MediaTranscription } from "../types";
import type { CommonStorageModuleDeps } from "../../core/database/types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import { getNowIso } from "@app/common/features/core/database/database-helpers";

const toCommonJson = (value: unknown): CommonJson => value as CommonJson;

export class MediaTranscriptionStorage {
  constructor(private readonly deps: CommonStorageModuleDeps) {}

  async saveTranscription(transcription: MediaTranscription): Promise<void> {
    const now = getNowIso();
    const { error } = await this.deps.storage
      .from("media_transcriptions")
      .upsert({
        id: transcription.id,
        identifiers: transcription.identifiers,
        data: toCommonJson(transcription),
        created_at: now,
        updated_at: now,
      });
    if (error) {
      throw error;
    }
  }
}
