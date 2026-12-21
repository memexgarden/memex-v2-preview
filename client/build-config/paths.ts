import { resolve } from "path";

// Every build config path resolves from `client/`, never from the folder of
// the config file that is loading (a touchpoint folder or this one).
export const clientDir = resolve(__dirname, "..");
export const repoRoot = resolve(clientDir, "..");
