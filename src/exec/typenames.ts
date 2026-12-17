import { Table, type Assembly } from '../pe/index.ts';
import type { LoadedType } from '../types/index.ts';
import { arg, native } from './natives.ts';

// The names of types. The real code builds them in the runtime (`RuntimeTypeHandle.ConstructName`, a QCall) from the
// type and the flags below; the rest (the cache, `Name`, `FullName`, `ToString`) runs as it is. The text is made
// from the loaded type.

const FORMAT_NAMESPACE = 1;
const FORMAT_FULL_INST = 2;
const FORMAT_ASSEMBLY = 4;

/** SHA-1 of a byte string (the public key token of an assembly is made from it). */
function sha1(data: Uint8Array): Uint8Array {
  const rotl = (x: number, n: number): number => (x << n) | (x >>> (32 - n));
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, (data.length * 8) >>> 0);
  view.setUint32(padded.length - 8, Math.floor((data.length * 8) / 4294967296));
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476, 0xc3d2e1f0 | 0];
  const w = new Int32Array(80);
  for (let i = 0; i < padded.length; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getInt32(i + 4 * t);
    for (let t = 16; t < 80; t++) w[t] = rotl(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
    let [a, b, c, d, e] = [h0, h1, h2, h3, h4];
    for (let t = 0; t < 80; t++) {
      const [f, k] =
        t < 20
          ? [(b & c) | (~b & d), 0x5a827999]
          : t < 40
            ? [b ^ c ^ d, 0x6ed9eba1]
            : t < 60
              ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc | 0]
              : [b ^ c ^ d, 0xca62c1d6 | 0];
      const tmp = (rotl(a, 5) + f + e + k + w[t]) | 0;
      [e, d, c, b, a] = [d, c, rotl(b, 30), a, tmp];
    }
    [h0, h1, h2, h3, h4] = [(h0 + a) | 0, (h1 + b) | 0, (h2 + c) | 0, (h3 + d) | 0, (h4 + e) | 0];
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => ov.setInt32(4 * i, h));
  return out;
}

/** `System.Private.CoreLib, Version=11.0.0.0, Culture=neutral, PublicKeyToken=7cec85d7bea7798e`. */
function assemblyName(asm: Assembly): string {
  const key = asm.md.blob(Table.Assembly, 1, 'PublicKey');
  const token =
    key.length === 0
      ? 'null'
      : [...sha1(key).slice(-8).reverse()].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${asm.name}, Version=${asm.version.join('.')}, Culture=neutral, PublicKeyToken=${token}`;
}

/** The name of a type as the runtime writes it, for the format flags of `TypeNameFormatFlags`. */
export function typeName(t: LoadedType, flags: number): string {
  let text: string;
  if (t.kind === 'szarray') text = `${typeName(t.element!, flags & ~FORMAT_ASSEMBLY)}[]`;
  else if (t.kind === 'array')
    text = `${typeName(t.element!, flags & ~FORMAT_ASSEMBLY)}[${','.repeat(t.rank - 1)}]`;
  else if (t.kind === 'ptr') text = `${typeName(t.element!, flags & ~FORMAT_ASSEMBLY)}*`;
  else if (t.kind === 'byref') text = `${typeName(t.element!, flags & ~FORMAT_ASSEMBLY)}&`;
  else {
    // `Ns.Outer+Inner`1<args>`: the definition name, then the arguments.
    const full = t.name.replace(/<.*$/s, '');
    text =
      flags & FORMAT_NAMESPACE
        ? full
        : full.slice(Math.max(full.lastIndexOf('.'), full.lastIndexOf('+')) + 1);
    if (flags & FORMAT_NAMESPACE && t.typeArgs.length > 0) {
      const argFlags =
        flags & FORMAT_FULL_INST ? FORMAT_NAMESPACE | FORMAT_FULL_INST | FORMAT_ASSEMBLY : FORMAT_NAMESPACE;
      const args = t.typeArgs.map((a) =>
        flags & FORMAT_FULL_INST ? `[${typeName(a, argFlags)}]` : typeName(a, argFlags),
      );
      text += `[${args.join(',')}]`;
    }
  }
  let root = t;
  while (root.element) root = root.element;
  if (flags & FORMAT_ASSEMBLY && root.asm) text += `, ${assemblyName(root.asm)}`;
  return text;
}

// `ConstructName(QCallTypeHandle, TypeNameFormatFlags, StringHandleOnStack)`: the type pointer is the second slot.
native('System.RuntimeTypeHandle::ConstructName', (it, _m, base) => {
  const t = it.heap.typeTable.type(it.readNat(base + 8));
  it.heap.writeRef(arg(it, base, 3), it.heap.newString(typeName(t, it.dv.getInt32(base + 16, true))));
});
