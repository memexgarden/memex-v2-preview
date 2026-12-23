import type { CommonStorageModuleDeps } from "@app/common/features/core/database/types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import type { BlogPost } from "../types";

const toCommonJson = (value: unknown): CommonJson => value as CommonJson;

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

  async upsertBlogPost(blogPost: BlogPost) {
    const now = getNowIso();

    const { error } = await this.deps.storage.from("blog_posts").upsert({
      id: blogPost.slug,
      slug: blogPost.slug,
      title: blogPost.title,
      content: blogPost.content_markdown || blogPost.content_html,
      published_at: blogPost.published_at || now,
      updated_at: now,
      data: toCommonJson(blogPost),
    });

    if (error) {
      throw error;
    }
  }
}
