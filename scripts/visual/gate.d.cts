export interface LiveBackendSpec {
  file: string;
  reason: string;
}
export declare const E2E_DIR: string;
export declare const LIVE_BACKEND_FILE: string;
export declare function liveBackendSpecs(file?: string): LiveBackendSpec[];
export declare function gateSpecs(dir?: string, live?: LiveBackendSpec[]): string[];
export declare function screenshotOptions(source: string): string;
export declare function setsTolerance(source: string): boolean;
