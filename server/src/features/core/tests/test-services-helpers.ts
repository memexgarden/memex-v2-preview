import type { OpenRouterChatOptions } from "../../open-router/types";

export type TestOpenRouterMockArgsMap = {
  chat: [options: OpenRouterChatOptions];
  streamChat: [options: OpenRouterChatOptions];
  generateEmbedding: [text: string];
  generateEmbeddings: [texts: string[]];
  generateImageEmbedding: [imageUrl: string];
  evaluateChatSearchNeed: [
    input: {
      question: string;
      recentMessages: Array<{ role: string; content: string }>;
      existingReferenceCount: number;
    },
  ];
  planChatSearchQueries: [query: string];
  translateQuery: [query: string];
  rewriteSearchQuery: [query: string];
};
