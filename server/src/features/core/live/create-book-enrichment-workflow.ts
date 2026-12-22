import { BooksLogic } from "~/features/books/logic/books-logic";
import type { BookEnrichmentWorkflow } from "../handlers/content-enrichment-workflow-types";

export function createBookEnrichmentWorkflow(): BookEnrichmentWorkflow {
  return {
    enrichBook: ({ entity, services }) =>
      new BooksLogic(services.books).enrichBook(entity),
  };
}
