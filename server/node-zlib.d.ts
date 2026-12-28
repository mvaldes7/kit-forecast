declare module "node:zlib" {
  export function inflateRawSync(
    buffer: Uint8Array,
    options?: { maxOutputLength?: number }
  ): Uint8Array;
  export function crc32(data: Uint8Array | string): number;
  export function deflateRawSync(data: Uint8Array | string): Uint8Array;
}
