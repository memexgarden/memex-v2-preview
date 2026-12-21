import { v5 } from "uuid";

const UUID_NAMESPACE = "0f3b1f2e-f798-45fe-b7fd-4f9f10f1b154";

export function mapDeterministicContentUuid(name: string): string {
  return v5(name, UUID_NAMESPACE);
}
