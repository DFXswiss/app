/// <reference types="react-scripts" />

// The encoder under react-qr-code; it ships without types.
declare module 'qr.js/lib/QRCode' {
  export default class QRCode {
    // -1: the smallest code that holds the data.
    constructor(typeNumber: number, errorCorrectLevel: number);
    addData(data: string): void;
    make(): void;
    modules: boolean[][];
  }
}

declare module 'qr.js/lib/ErrorCorrectLevel' {
  const levels: Record<'L' | 'M' | 'Q' | 'H', number>;
  export default levels;
}
