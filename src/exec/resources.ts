import { Table, type Assembly } from '../pe/index.ts';

/**
 * Reads the string resources of an assembly (the manifest resource with one of `names`), the table behind `SR`. The
 * runtime's own `ResourceManager` needs real assemblies and streams, so the interpreter answers `SR` from this table.
 */
export function readStringResources(asm: Assembly, names: string[]): Map<string, string> {
  const md = asm.md;
  const image = asm.image;
  const out = new Map<string, string>();
  for (let r = 1; r <= md.rows(Table.ManifestResource); r++) {
    if (!names.includes(md.string(Table.ManifestResource, r, 'Name'))) continue;
    const start = image.rvaToOffset(image.resourcesRva) + md.get(Table.ManifestResource, r, 'Offset');
    // The data of a resource starts with its length.
    const bytes = image.bytes.subarray(start + 4);
    return parse(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes, out);
  }
  return out;
}

function parse(view: DataView, bytes: Uint8Array, out: Map<string, string>): Map<string, string> {
  let pos = 0;
  const u32 = (): number => {
    const v = view.getUint32(pos, true);
    pos += 4;
    return v;
  };
  const len7 = (): number => {
    let n = 0;
    for (let shift = 0; ; shift += 7) {
      const b = bytes[pos++];
      n |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return n;
    }
  };
  if (u32() !== 0xbeefcace) return out;
  u32(); // header version
  pos = 12 + u32();
  u32(); // resource set version
  const count = u32();
  const typeCount = u32();
  for (let i = 0; i < typeCount; i++) pos += len7();
  pos = (pos + 7) & ~7;
  pos += 8 * count; // hashes and name offsets
  const dataStart = u32();
  const utf8 = new TextDecoder();
  const utf16 = new TextDecoder('utf-16le');
  for (let i = 0; i < count; i++) {
    const n = len7();
    const name = utf16.decode(bytes.subarray(pos, pos + n));
    pos += n;
    const offset = u32();
    const save = pos;
    pos = dataStart + offset;
    const code = len7();
    if (code === 1) {
      const sn = len7();
      out.set(name, utf8.decode(bytes.subarray(pos, pos + sn)));
    }
    pos = save;
  }
  return out;
}
