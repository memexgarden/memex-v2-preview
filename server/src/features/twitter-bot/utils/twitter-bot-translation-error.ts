/** The caller still has the source text and decides what to post. */
export class TwitterBotTranslationError extends Error {
  constructor(cause: unknown) {
    super("The translation of an X bot reply failed", { cause });
    this.name = "TwitterBotTranslationError";
  }
}
