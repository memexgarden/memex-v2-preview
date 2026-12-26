import type { CommonStorageModuleDeps } from "@app/common/features/core/database/types";
import type { BlogPost } from "../types";

export class BlogStorage {
  constructor(private readonly deps: CommonStorageModuleDeps) {}

  async getPost(slug: string): Promise<BlogPost | null> {
    const { data, error } = await this.deps.storage
      .from("blog_posts")
      .select("data")
      .eq("slug", slug)
      .maybeSingle();
    if (error) {
      throw new Error(error.message, { cause: error });
    }
    if (!data) {
      return null;
    }
    return data.data as unknown as BlogPost;
  }
}
