declare module 'gifenc' {
  export interface GifEncoderInstance {
    writeFrame(
      index: Uint8Array,
      width: number,
      height: number,
      options?: {
        palette?: number[][];
        delay?: number;
        repeat?: number;
        transparent?: boolean;
        transparentIndex?: number;
        dispose?: number;
      }
    ): void;
    finish(): void;
    bytes(): Uint8Array;
    bytesView(): Uint8Array;
  }

  export interface GifencModule {
    GIFEncoder: () => GifEncoderInstance;
    quantize: (
      rgba: Uint8Array | Uint8ClampedArray,
      maxColors: number,
      options?: { format?: 'rgb565' | 'rgb444' | 'rgba4444' }
    ) => number[][];
    applyPalette: (
      rgba: Uint8Array | Uint8ClampedArray,
      palette: number[][],
      format?: 'rgb565' | 'rgb444' | 'rgba4444'
    ) => Uint8Array;
  }

  const gifenc: GifencModule;
  export default gifenc;
}
