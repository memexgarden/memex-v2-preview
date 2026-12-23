import type { BlogPost } from "@app/common/features/blog/types";

export interface BlogBackgroundRemoteInterface {
  getPost(slug: string): Promise<BlogPost | null>;
}
