import type { BrowserContext } from '@playwright/test';

export declare const EXTERNAL_DIR: string;
export declare function isExternalImage(url: URL): boolean;
export declare function externalCopy(url: URL, dir?: string): string | undefined;
export declare function assertCopies(missing: string[]): void;
export declare function answerExternalImages(
  context: Pick<BrowserContext, 'route' | 'on'>,
  options?: { dir?: string; record?: string },
): Promise<string[]>;
