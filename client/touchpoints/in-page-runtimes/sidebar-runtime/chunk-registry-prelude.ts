// The first part of the core script: installs the chunk registry that the
// core's chunks register with. The post-build step builds it as a classic
// script of its own (`build-config/in-page-runtimes/post-build.ts`).
import { ensureSidebarChunkRegistry } from "./chunk-loader";

ensureSidebarChunkRegistry();
