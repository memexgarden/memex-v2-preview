import { newPdf } from "../../../../../../testing/e2e/pglite/test-pdf";
import { answerOutside } from "./shared-read-app";

export { newPdf };

/** Puts a new PDF at an address that the server can read. */
export async function publishPdf(id: string = crypto.randomUUID()) {
  const url = `https://example.com/${id}.pdf`;
  await answerOutside({
    address: url,
    body: await newPdf(),
    contentType: "application/pdf",
  });
  return url;
}
