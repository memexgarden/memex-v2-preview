import { MEMEX_SERVICES_AI_COVERAGE } from "@app/common/features/memex-services/types";
import type { AiSearchSetupState } from "./logic";

const NOT_SET_UP_TITLE = "AI search is not set up";
const NO_CREDITS_TITLE = "No Memex credits left";

const count = (amount: number, one: string, many: string): string =>
  `${amount.toLocaleString()} ${amount === 1 ? one : many}`;

export const formatItems = (amount: number): string =>
  count(amount, "item", "items");

/** The copy of these steps names the price of Memex credits, so they show a failed price load. */
export const showsPricesError = ({
  step,
  payment,
  pricesError,
}: AiSearchSetupState): boolean =>
  !!pricesError &&
  (step === "choose" || (step === "backfill" && payment === "memex-credits"));

export const getMemexCreditsChoiceDescription = ({
  embeddingPrice,
}: AiSearchSetupState): string =>
  `Uses the memex.garden account of this server${embeddingPrice ? `, ${embeddingPrice}` : ""}. You sign in to connect it. ${MEMEX_SERVICES_AI_COVERAGE}`;

export function getAiSearchSetupCopy({
  step,
  payment,
  unindexedItems,
  pdfsWithoutKey,
  backfill,
  needsRestart,
  embeddingPrice,
  noCreditsLeft,
}: AiSearchSetupState): { title: string; description: string } {
  const items = formatItems(unindexedItems);
  const paysWithCredits = payment === "memex-credits";
  switch (step) {
    case "loading":
      if (noCreditsLeft) {
        return {
          title: NO_CREDITS_TITLE,
          description: "Until someone adds credits, searches match text only.",
        };
      }
      return {
        title: "Set up AI search",
        description: "AI search finds saved content by meaning.",
      };
    case "choose":
      return {
        title: "Set up AI search",
        description:
          "AI search finds saved content by meaning. Choose how this server pays for it.",
      };
    case "key":
      return {
        title: "Add your OpenRouter key",
        description: "OpenRouter bills AI search to your key.",
      };
    case "memex-garden":
      return {
        title: "Memex credits",
        description: "Sign in to memex.garden and choose your credits.",
      };
    case "open-instance":
      if (noCreditsLeft) {
        return {
          title: NO_CREDITS_TITLE,
          description:
            "Open Memex on your server and run an AI search there to add credits. Until then, searches match text only.",
        };
      }
      return {
        title: NOT_SET_UP_TITLE,
        description:
          "Open Memex on your server and run an AI search there to set it up. Until then, searches match text only.",
      };
    case "ask-admin":
      if (noCreditsLeft) {
        return {
          title: NO_CREDITS_TITLE,
          description:
            "Ask an admin of this Memex server to add credits. Until then, searches match text only.",
        };
      }
      return {
        title: NOT_SET_UP_TITLE,
        description:
          "Ask an admin of this Memex server to set it up. Until then, searches match text only.",
      };
    case "managed":
      return {
        title: NOT_SET_UP_TITLE,
        description:
          "This deployment manages its own configuration. Set OPENROUTER_API_KEY in its environment and restart Memex. Until then, searches match text only.",
      };
    case "backfill": {
      if (unindexedItems === 0) {
        return {
          title: "Restart to turn on AI search",
          description: `Memex uses your key after a restart, which takes about a minute.`,
        };
      }
      const price = !paysWithCredits
        ? "is billed to your key"
        : embeddingPrice
          ? `costs ${embeddingPrice}`
          : "is paid with Memex credits";
      const leftOut =
        pdfsWithoutKey > 0
          ? ` ${count(pdfsWithoutKey, "PDF is", "PDFs are")} not included, because reading PDFs needs an OpenRouter key or Memex credits.`
          : "";
      const indexing = `Indexing runs in the background and ${price}.${leftOut}`;
      return needsRestart
        ? {
            title: "Index your saved items for AI search?",
            description: `AI search cannot find ${items} that you saved before. ${indexing} Memex restarts first, which takes about a minute.`,
          }
        : {
            title: "AI search is on",
            description: `It finds everything that you save from now on. Do you also want to index ${items} that you saved before? ${indexing}`,
          };
    }
    case "restarting":
      return {
        title: "Memex is restarting",
        description:
          "This takes about a minute. AI search is on when Memex is back.",
      };
    case "ready":
      return {
        title: "AI search is on",
        description: backfill
          ? `Memex is indexing ${items} in the background. AI search finds each one as soon as it is indexed.`
          : unindexedItems > 0
            ? `AI search finds the items that you save from now on. Only text search finds the ${items} saved before.`
            : "You can now search your saved items by meaning.",
      };
  }
}
