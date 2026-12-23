import type { BlogPost } from "@app/common/features/blog/types";

export interface BlogServiceInterface {
  triggerDeployment(): Promise<
    | { configured: false }
    | { configured: true; ok: true }
    | { configured: true; ok: false; errorBody: string }
  >;
}

export interface BlogLogicInterface {
  publishArticles(articles: BlogPost[]): Promise<void>;
}
