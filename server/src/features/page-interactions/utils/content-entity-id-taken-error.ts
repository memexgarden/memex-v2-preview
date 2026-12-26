/** Another save stored content with this ID after the check for a free ID. */
export class ContentEntityIdTakenError extends Error {
  constructor(contentEntityId: string) {
    super(`Content entity ${contentEntityId} already exists`);
    this.name = "ContentEntityIdTakenError";
  }
}
