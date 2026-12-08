export declare const LINUX: RegExp;
export declare function keepMatching(options: {
  committedDir: string;
  renderedDir: string;
  snapshotDir: string;
  matches: (rendered: Buffer, snapshot: string) => boolean;
}): { kept: string[]; changed: string[] };
