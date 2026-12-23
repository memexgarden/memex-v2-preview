import type { ExtUIContextType } from "@/features/core/live/ui/types";

// The gate subscribes to the user it shows, so callers do not pass `globalState`.
export interface ShareDisplayNameGateOverlayProps extends Omit<
  ExtUIContextType,
  "globalState"
> {
  isOpen: boolean;
  onCancel: () => void;
  onSaved: () => void | Promise<void>;
  title?: string;
  description?: string;
  displayNameRequiredError?: string;
  cancelLabel?: string;
  saveLabel?: string;
}
