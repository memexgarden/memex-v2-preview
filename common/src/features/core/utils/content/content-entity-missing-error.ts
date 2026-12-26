/** A metadata write found no row for its content, for example after a delete. */
export class ContentEntityMissingError extends Error {
  constructor(readonly contentEntityId: string) {
    super(`Content entity not found for id ${contentEntityId}`);
    this.name = "ContentEntityMissingError";
  }
}
