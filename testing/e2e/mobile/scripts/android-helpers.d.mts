export interface AndroidHelper {
  packageName: string;
  versionCode: number;
  apkPath: string;
}

export function projectHelpers(projectRoot: string): AndroidHelper[];

export function replaceNewerHelpers(options: {
  serial: string;
  projectRoot: string;
  log: (message: string) => void;
  adb?: (args: string[]) => string;
  claimed?: () => Set<string>;
}): void;
