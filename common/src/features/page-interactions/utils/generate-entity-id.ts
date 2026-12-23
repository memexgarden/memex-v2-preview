import { generateUUID } from "../../core/utils/generate-uuid";

export async function generateContentId(options?: {
  user_id?: string;
}): Promise<string> {
  return generateUUID();
}

export async function generateTagId(options?: {
  user_id?: string;
}): Promise<string> {
  return generateUUID();
}
