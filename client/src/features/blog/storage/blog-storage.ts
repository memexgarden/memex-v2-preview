import type { BlogPost } from "@app/common/features/blog/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";

export class BlogStorage {
  constructor(private readonly deps: { db: CommonDataClient }) {}

  async getPost(slug: string): Promise<BlogPost | null> {
    const { data, error } = await this.deps.db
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

  async getAllPosts(): Promise<BlogPost[]> {
    const { data, error } = await this.deps.db
      .from("blog_posts")
      .select("data")
      .order("published_at", { ascending: false });
    if (error) {
      throw new Error(error.message, { cause: error });
    }
    return data.map((row) => row.data as unknown as BlogPost);
  }
}
