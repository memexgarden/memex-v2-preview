import type { ReactNode } from "react";
import { ObsidianSidebarEmbedBridgeService } from "@/features/obsidian/services/obsidian-sidebar-embed-bridge-service";
import { ObsidianHostedDashboardSurface as SidebarEmbedSurface } from "@/features/obsidian/ui/sidebar-embed";

const bridgeService = new ObsidianSidebarEmbedBridgeService({ window });

export function ObsidianHostedDashboardSurface(props: { children: ReactNode }) {
  return (
    <SidebarEmbedSurface bridgeService={bridgeService}>
      {props.children}
    </SidebarEmbedSurface>
  );
}
