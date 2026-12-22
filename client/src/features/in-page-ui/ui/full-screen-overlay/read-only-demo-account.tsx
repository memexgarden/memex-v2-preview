import { resolveMemexPublicEndpoints } from "@app/common/features/core/utils/public-endpoints";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/features/core/ui/components/responsive-dialog";
import { Button } from "@/features/core/ui/coss/button";
import { ExternalLinkIcon } from "@/features/icons/ui";

const { authUrl } = resolveMemexPublicEndpoints(HOSTED_MEMEX_PUBLIC_ORIGIN);

export function ReadOnlyDemoAccountOverlay() {
  return (
    <>
      <DialogHeader className="w-110 max-w-full">
        <DialogTitle>This demo is read-only</DialogTitle>
        <DialogDescription>
          Create your own Memex account to save, organize, and add to your
          library.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button
          render={
            <a
              aria-label="Sign up for Memex"
              href={authUrl}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          Sign up for Memex
          <ExternalLinkIcon aria-hidden="true" />
        </Button>
      </DialogFooter>
    </>
  );
}
