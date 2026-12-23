import { createContext } from "react";
import type { IconKeys } from "@/features/icons/types";

/** The URL of each brand logo and image; null when the host has none. */
export type IconUrls = Partial<Record<IconKeys, string | null>>;

export const IconsContext = createContext<IconUrls>({});
