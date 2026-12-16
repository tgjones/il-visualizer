import { ClrError } from './errors.ts';
import type { PeImage } from './image.ts';

export type EhKind = 'catch' | 'filter' | 'finally' | 'fault';

export interface EhRegion {
  kind: EhKind;
  tryOffset: number;
  tryLength: number;
  handlerOffset: number;
  handlerLength: number;
  /** The exception type token of a `catch`, otherwise 0. */
  catchToken: number;
  /** The start of the filter code of a `filter`, otherwise 0. */
  filterOffset: number;
}

export interface MethodBody {
  /** A view of the IL bytes inside the image. */
  code: Uint8Array;
  maxStack: number;
  initLocals: boolean;
  /** The StandAloneSig token of the local variables, or 0. */
  localSigToken: number;
  eh: EhRegion[];
}

const KINDS: Record<number, EhKind> = { 0: 'catch', 1: 'filter', 2: 'finally', 4: 'fault' };

/** Reads the body of a method from its RVA: tiny or fat header, code, and exception regions. */
export function readMethodBody(image: PeImage, rva: number): MethodBody {
  const v = image.view;
  let p = image.rvaToOffset(rva);
  if (p < 0)
    throw new ClrError('BadImage', `Method body at RVA 0x${rva.toString(16)} is outside any section.`);
  const first = v.getUint8(p);
  if ((first & 3) === 2) {
    const size = first >> 2;
    return {
      code: image.bytes.subarray(p + 1, p + 1 + size),
      maxStack: 8,
      initLocals: false,
      localSigToken: 0,
      eh: [],
    };
  }
  if ((first & 3) !== 3) throw new ClrError('BadImage', 'Bad method body header.');
  const flags = v.getUint16(p, true);
  const headerSize = (flags >> 12) * 4;
  const maxStack = v.getUint16(p + 2, true);
  const codeSize = v.getUint32(p + 4, true);
  const localSigToken = v.getUint32(p + 8, true);
  const codeStart = p + headerSize;
  const code = image.bytes.subarray(codeStart, codeStart + codeSize);
  const eh: EhRegion[] = [];
  if (flags & 0x08) {
    // Extra data sections follow the code, aligned to 4 bytes.
    p = (codeStart + codeSize + 3) & ~3;
    for (;;) {
      const kind = v.getUint8(p);
      const fat = (kind & 0x40) !== 0;
      const size = fat ? v.getUint32(p, true) >>> 8 : v.getUint8(p + 1);
      if (kind & 1) {
        let q = p + 4;
        const n = (size - 4) / (fat ? 24 : 12);
        for (let i = 0; i < n; i++) {
          let k: number, to: number, tl: number, ho: number, hl: number, cls: number;
          if (fat) {
            k = v.getUint32(q, true);
            to = v.getUint32(q + 4, true);
            tl = v.getUint32(q + 8, true);
            ho = v.getUint32(q + 12, true);
            hl = v.getUint32(q + 16, true);
            cls = v.getUint32(q + 20, true);
            q += 24;
          } else {
            k = v.getUint16(q, true);
            to = v.getUint16(q + 2, true);
            tl = v.getUint8(q + 4);
            ho = v.getUint16(q + 5, true);
            hl = v.getUint8(q + 7);
            cls = v.getUint32(q + 8, true);
            q += 12;
          }
          const kindName = KINDS[k];
          if (!kindName) throw new ClrError('BadImage', `Bad exception clause kind ${k}.`);
          eh.push({
            kind: kindName,
            tryOffset: to,
            tryLength: tl,
            handlerOffset: ho,
            handlerLength: hl,
            catchToken: kindName === 'catch' ? cls : 0,
            filterOffset: kindName === 'filter' ? cls : 0,
          });
        }
      }
      if (!(kind & 0x80)) break;
      p += size;
    }
  }
  return { code, maxStack, initLocals: (flags & 0x10) !== 0, localSigToken, eh };
}
