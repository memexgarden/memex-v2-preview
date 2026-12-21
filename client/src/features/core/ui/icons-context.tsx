import { createContext } from "react";
import type { IconKeys } from "@/features/icons/types";

export const IconsContext = createContext<
  Partial<Record<IconKeys, string | null>>
>({});
