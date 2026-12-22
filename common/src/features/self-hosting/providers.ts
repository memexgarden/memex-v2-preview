import { z } from "zod";
import type { MemexSocialOperation, MemexSocialProviderMode } from "./types";

const memexSocialOperationSchema = z.enum([
  "youtube-transcript",
  "youtube-video",
  "youtube-audio",
  "youtube-channel",
  "youtube-channel-search",
  "youtube-channel-videos",
  "substack-publication-search",
  "x-post",
  "x-profile",
  "x-authenticated-profile",
  "instagram-post",
  "instagram-profile",
  "tiktok-post",
  "rumble-video",
  "rumble-channel",
  "facebook-post",
  "linkedin-post",
  "linkedin-company",
  "linkedin-profile",
  "reddit-post",
  "reddit-comments",
  "reddit-subreddit",
  "web-json",
]) satisfies z.ZodType<MemexSocialOperation>;

export const memexSocialProviderModeSchema = z.enum([
  "memex",
  "socialcrawl",
  "disabled",
]) satisfies z.ZodType<MemexSocialProviderMode>;

export const memexSocialProviderCapabilitiesSchema = z.object({
  mode: memexSocialProviderModeSchema,
  operations: z.array(memexSocialOperationSchema),
  configured: z.boolean(),
});

export type MemexSocialProviderCapabilities = z.infer<
  typeof memexSocialProviderCapabilitiesSchema
>;
