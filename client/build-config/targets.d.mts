export type Touchpoint = "extension" | "web" | "in-page-runtimes" | "obsidian";

export function getTouchpointForTarget(target: string | undefined): Touchpoint;
export function getViteConfigPath(target: string | undefined): string;
export function getViteConfigArgs(target: string | undefined): string[];
