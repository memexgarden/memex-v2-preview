import { toastManager } from "@/features/core/ui/coss/toast";
import { useEffect } from "react";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { InstagramVideoProgressControllerManager } from "./video-progress-controller-manager";

export const InstagramVideoProgressController = () => {
  const { bgModules, services } = useUIContext();

  // Effect: video controllers injected into the Instagram page, with their observers and listeners, held while mounted.
  useEffect(() => {
    if (!isInstagramLocation()) {
      return undefined;
    }

    const manager = new InstagramVideoProgressControllerManager(
      bgModules.instagram,
      services.webExtension,
      (error) => {
        bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "instagram:save-video-muted-preference",
            errorClass: "yellow",
          },
        });
        toastManager.add({
          title: "Could not save your Instagram mute preference",
          type: "error",
        });
      },
    );
    manager.start();

    return () => manager.dispose();
  }, [bgModules.errorHandling, bgModules.instagram, services.webExtension]);

  return null;
};

function isInstagramLocation(location: Location = window.location): boolean {
  const hostname = location.hostname.toLowerCase();
  return hostname === "instagram.com" || hostname.endsWith(".instagram.com");
}
