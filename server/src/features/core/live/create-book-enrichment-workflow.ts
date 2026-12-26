import { BooksLogic } from "~/features/books/logic/books-logic";
import type { BookEnrichmentWorkflow } from "../handlers/content-enrichment-workflow-types";

export function createBookEnrichmentWorkflow(): BookEnrichmentWorkflow {
  return {
    enrichBook: ({ entity, services }, options) =>
      new BooksLogic({ books: services.books }).enrichBook(entity, options),
  };
}
