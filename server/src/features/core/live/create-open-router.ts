import { Effect } from "effect";
import { OpenRouterCredentialStore } from "@app/common/features/entitlements/utils/open-router-credentials";
import { ProviderCredentialLogic } from "@app/common/features/provider-credentials/logic/provider-credential-logic";
import { ProviderCredentialCryptoService } from "@app/common/features/provider-credentials/services/provider-credential-crypto-service";
import { ProviderCredentialStorage } from "@app/common/features/provider-credentials/storage/provider-credential-storage";
import { resolveMemexServicesOrigin } from "@app/common/features/core/utils/public-endpoints";
import { maskOpenRouterApiKey } from "@app/common/features/core/utils/settings/open-router-key-status";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { createDirectOpenRouterBillingGateway } from "../../ai-billing/utils/direct-open-router-billing";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { MemexServicesCredentialLogic } from "../../memex-services/logic/memex-services-credential-logic";
import {
  createMemexServicesEmbeddings,
  createMemexServicesOpenRouter,
} from "../../memex-services/utils/create-memex-services-client";
import { MemexServicesStorage } from "../../memex-services/storage/memex-services-storage";
import type { MemexServicesStorageInterface } from "../../memex-services/storage/types";
import { OpenRouterChatLogic } from "../../open-router/logic/open-router-chat-logic";
import { OpenRouterEmbeddingLogic } from "../../open-router/logic/open-router-embedding-logic";
import { OpenRouterEmbeddingService } from "../../open-router/services/open-router-embedding-service";
import { OpenRouterService } from "../../open-router/services/open-router-service";
import type {
  OpenRouterBillingContext,
  OpenRouterCallOptions,
  OpenRouterChatOptions,
  OpenRouterChatServiceInterface,
  OpenRouterDecisionOptions,
  OpenRouterEmbeddingServiceInterface,
  OpenRouterProxyChatOptions,
  OpenRouterServiceInterface,
} from "../../open-router/types";
import type { TypeSafeQuestions } from "../../typesafe/services/types";
import type { BackendDatabaseClient } from "../database/database";
import { getEnv } from "../utils/env";

export function createOpenRouterChatService(params?: {
  requestTimeoutMs?: number;
}): OpenRouterService {
  const apiKey = getEnv("OPENROUTER_API_KEY") || getEnv("OPEN_ROUTER_API_KEY");
  return new OpenRouterService({
    apiKey,
    chatCompletionsUrl: getEnv("OPENROUTER_CHAT_URL").trim() || undefined,
    requestTimeoutMs: params?.requestTimeoutMs,
    queryRewriteModel: getEnv("SEARCH_QUERY_REWRITE_MODEL").trim() || undefined,
    memexServices: createMemexServicesOpenRouter(
      resolveMemexServicesOrigin(getEnv("MEMEX_SERVICES_URL")),
    ),
  });
}

export function createOpenRouterEmbeddingService(params?: {
  requestTimeoutMs?: number;
}): OpenRouterEmbeddingService {
  const apiKey = getEnv("OPENROUTER_API_KEY") || getEnv("OPEN_ROUTER_API_KEY");
  return new OpenRouterEmbeddingService({
    apiKey,
    requestTimeoutMs: params?.requestTimeoutMs,
    memexServices: createMemexServicesEmbeddings(
      resolveMemexServicesOrigin(getEnv("MEMEX_SERVICES_URL")),
    ),
  });
}

export function createLazyOpenRouter(
  getOpenRouter: () => ReturnType<typeof createOpenRouter>,
): OpenRouterServiceInterface {
  return {
    hasApiKey: () => getOpenRouter().hasApiKey(),
    supportsChat: () => getOpenRouter().supportsChat(),
    supportsChatEffect: () =>
      Effect.suspend(() => getOpenRouter().supportsChatEffect()),
    supportsEmbeddings: () => getOpenRouter().supportsEmbeddings(),
    supportsEmbeddingsEffect: () =>
      Effect.suspend(() => getOpenRouter().supportsEmbeddingsEffect()),
    evaluateDecisions: (options) => getOpenRouter().evaluateDecisions(options),
    chat: (options) => getOpenRouter().chat(options),
    streamChat: (options) => getOpenRouter().streamChat(options),
    openChatStream: (options) => getOpenRouter().openChatStream(options),
    proxyChatCompletions: (options) =>
      Effect.try({ try: getOpenRouter, catch: (error) => error }).pipe(
        Effect.flatMap((openRouter) =>
          openRouter.proxyChatCompletions(options),
        ),
      ),
    listModels: (options) => getOpenRouter().listModels(options),
    listModelCatalogEntries: (options) =>
      getOpenRouter().listModelCatalogEntries(options),
    generateEmbedding: (text, billingContext, options) =>
      getOpenRouter().generateEmbedding(text, billingContext, options),
    generateEmbeddings: (texts, billingContext, options) =>
      getOpenRouter().generateEmbeddings(texts, billingContext, options),
    generateImageEmbedding: (imageUrl, billingContext) =>
      getOpenRouter().generateImageEmbedding(imageUrl, billingContext),
    evaluateChatSearchNeed: (input, billingContext) =>
      getOpenRouter().evaluateChatSearchNeed(input, billingContext),
    planChatSearchQueries: (query, billingContext) =>
      getOpenRouter().planChatSearchQueries(query, billingContext),
    rewriteSearchQuery: (query, billingContext, options) =>
      getOpenRouter().rewriteSearchQuery(query, billingContext, options),
    translateQuery: (query, billingContext, options) =>
      getOpenRouter().translateQuery(query, billingContext, options),
  };
}

export function createLazyOpenRouterChat(
  getOpenRouterChat: () => OpenRouterService,
): OpenRouterChatServiceInterface {
  return {
    hasApiKey: () => getOpenRouterChat().hasApiKey(),
    supportsChat: () => getOpenRouterChat().supportsChat(),
    evaluateDecisions: (options) =>
      getOpenRouterChat().evaluateDecisions(options),
    chat: (options) => getOpenRouterChat().chat(options),
    streamChat: (options) => getOpenRouterChat().streamChat(options),
    openChatStream: (options) => getOpenRouterChat().openChatStream(options),
    proxyChatCompletions: (options) =>
      Effect.try({ try: getOpenRouterChat, catch: (error) => error }).pipe(
        Effect.flatMap((chat) => chat.proxyChatCompletions(options)),
      ),
    listModels: (options) => getOpenRouterChat().listModels(options),
    listModelCatalogEntries: (options) =>
      getOpenRouterChat().listModelCatalogEntries(options),
    evaluateChatSearchNeed: (input, billingContext, memexServicesCredential) =>
      getOpenRouterChat().evaluateChatSearchNeed(
        input,
        billingContext,
        memexServicesCredential,
      ),
    planChatSearchQueries: (query, billingContext, memexServicesCredential) =>
      getOpenRouterChat().planChatSearchQueries(
        query,
        billingContext,
        memexServicesCredential,
      ),
    rewriteSearchQuery: (query, billingContext, memexServicesCredential) =>
      getOpenRouterChat().rewriteSearchQuery(
        query,
        billingContext,
        memexServicesCredential,
      ),
    translateQuery: (query, billingContext, memexServicesCredential) =>
      getOpenRouterChat().translateQuery(
        query,
        billingContext,
        memexServicesCredential,
      ),
  };
}

export function createLazyOpenRouterEmbeddings(
  getOpenRouterEmbeddings: () => OpenRouterEmbeddingServiceInterface,
): OpenRouterEmbeddingServiceInterface {
  return {
    hasApiKey: () => getOpenRouterEmbeddings().hasApiKey(),
    supportsEmbeddings: () => getOpenRouterEmbeddings().supportsEmbeddings(),
    generateEmbedding: (text, apiKey, memexServicesToken) =>
      getOpenRouterEmbeddings().generateEmbedding(
        text,
        apiKey,
        memexServicesToken,
      ),
    generateEmbeddings: (texts, apiKey, memexServicesToken) =>
      getOpenRouterEmbeddings().generateEmbeddings(
        texts,
        apiKey,
        memexServicesToken,
      ),
    generateImageEmbedding: (imageUrl, apiKey, memexServicesToken) =>
      getOpenRouterEmbeddings().generateImageEmbedding(
        imageUrl,
        apiKey,
        memexServicesToken,
      ),
  };
}

export function createOpenRouter(params: {
  db: BackendDatabaseClient;
  requestTimeoutMs?: number;
  openRouterChat?: OpenRouterChatServiceInterface;
  openRouterEmbeddings?: OpenRouterEmbeddingServiceInterface;
  memexServices?: MemexServicesStorageInterface;
}) {
  const { db } = params;
  const openRouterKeyEncryptionKey = getEnv("OPENROUTER_KEY_ENCRYPTION_KEY");
  const memexServicesStorage =
    params.memexServices ?? new MemexServicesStorage({ db });
  const credentialCrypto = new ProviderCredentialCryptoService({
    encryptionKey: openRouterKeyEncryptionKey,
    encryptionKeyName: "OPENROUTER_KEY_ENCRYPTION_KEY",
  });
  const memexServicesCredentials = new MemexServicesCredentialLogic({
    storage: memexServicesStorage,
    services: { crypto: credentialCrypto },
  });
  const billingGateway = createDirectOpenRouterBillingGateway({
    users: new UsersStorage({ storage: db }),
    credentials: new OpenRouterCredentialStore({
      db,
      crypto: credentialCrypto,
      credentials: new ProviderCredentialLogic({
        storage: new ProviderCredentialStorage({ db, provider: "openrouter" }),
        crypto: credentialCrypto,
        createKeyHint: maskOpenRouterApiKey,
      }),
    }),
  });
  const transport =
    params.openRouterChat ??
    createOpenRouterChatService({
      requestTimeoutMs: params.requestTimeoutMs,
    });
  const embeddingTransport =
    params.openRouterEmbeddings ??
    createOpenRouterEmbeddingService({
      requestTimeoutMs: params.requestTimeoutMs,
    });
  const chat = new OpenRouterChatLogic({
    storage: {},
    services: { openRouterChat: transport },
    billingGateway,
    memexServicesCredentials,
  });
  const embeddings = new OpenRouterEmbeddingLogic({
    storage: {},
    services: { openRouterEmbeddings: embeddingTransport },
    billingGateway,
    memexServicesCredentials,
  });
  // Callers see one OpenRouter: chat and embeddings are separate Logics.
  return {
    hasApiKey: () => chat.hasApiKey(),
    supportsChat: () => runBoundaryEffect(chat.supportsChat()),
    supportsChatEffect: () => chat.supportsChat(),
    evaluateDecisions: <const Q extends TypeSafeQuestions>(
      options: OpenRouterDecisionOptions<Q>,
    ) =>
      runBoundaryEffect(chat.evaluateDecisions(options), {
        signal: options.signal,
      }),
    chat: (options: OpenRouterChatOptions) =>
      runBoundaryEffect(chat.chat(options), {
        signal: options.signal,
      }),
    streamChat: (options: OpenRouterChatOptions) => chat.streamChat(options),
    openChatStream: (options: OpenRouterChatOptions) =>
      chat.openChatStream(options),
    proxyChatCompletions: (options: OpenRouterProxyChatOptions) =>
      chat.proxyChatCompletions(options),
    listModels: (options?: Parameters<typeof chat.listModels>[0]) =>
      chat.listModels(options),
    listModelCatalogEntries: (
      options?: Parameters<typeof chat.listModelCatalogEntries>[0],
    ) => chat.listModelCatalogEntries(options),
    evaluateChatSearchNeed: (
      ...args: Parameters<typeof chat.evaluateChatSearchNeed>
    ) => runBoundaryEffect(chat.evaluateChatSearchNeed(...args)),
    planChatSearchQueries: (
      ...args: Parameters<typeof chat.planChatSearchQueries>
    ) => runBoundaryEffect(chat.planChatSearchQueries(...args)),
    rewriteSearchQuery: (
      query: string,
      billingContext: OpenRouterBillingContext,
      options?: OpenRouterCallOptions,
    ) =>
      runBoundaryEffect(chat.rewriteSearchQuery(query, billingContext), {
        signal: options?.signal,
      }),
    translateQuery: (
      query: string,
      billingContext: OpenRouterBillingContext,
      options?: OpenRouterCallOptions,
    ) =>
      runBoundaryEffect(chat.translateQuery(query, billingContext), {
        signal: options?.signal,
      }),
    supportsEmbeddings: () =>
      runBoundaryEffect(embeddings.supportsEmbeddings()),
    supportsEmbeddingsEffect: () => embeddings.supportsEmbeddings(),
    generateEmbedding: (
      text: string,
      billingContext: OpenRouterBillingContext,
      options?: OpenRouterCallOptions,
    ) =>
      runBoundaryEffect(embeddings.generateEmbedding(text, billingContext), {
        signal: options?.signal,
      }),
    generateEmbeddings: (
      texts: string[],
      billingContext: OpenRouterBillingContext,
      options?: OpenRouterCallOptions,
    ) =>
      runBoundaryEffect(embeddings.generateEmbeddings(texts, billingContext), {
        signal: options?.signal,
      }),
    generateImageEmbedding: (
      imageUrl: string,
      billingContext: OpenRouterBillingContext,
    ) =>
      runBoundaryEffect(
        embeddings.generateImageEmbedding(imageUrl, billingContext),
      ),
  };
}
