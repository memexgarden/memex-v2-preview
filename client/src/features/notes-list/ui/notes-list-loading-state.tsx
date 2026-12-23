import { Spinner } from "@/features/core/ui/coss/spinner";

export const NotesListLoadingState = () => (
  <div
    data-feature-part="NotesListLoadingStateContainer"
    className="flex flex-1 items-center justify-center min-h-30 w-full"
    role="status"
    aria-label="Loading notes"
  >
    <Spinner role="status" aria-label="Loading" />
  </div>
);
