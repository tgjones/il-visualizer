import { ClrError } from './errors.ts';
import { PeImage } from './image.ts';
import { coded, schema, Table, type CodedKind, type ColumnKind } from './schema.ts';

export const makeToken = (table: number, row: number): number => (table << 24) | row;
export const tokenTable = (token: number): number => token >>> 24;
export const tokenRow = (token: number): number => token & 0xffffff;

interface Col {
  name: string;
  kind: ColumnKind;
  offset: number;
  width: number;
}
interface TableInfo {
  rows: number;
  start: number;
  rowSize: number;
  cols: Col[];
  byName: Map<string, Col>;
}

const decoder = new TextDecoder('utf-8');

/** The metadata of one assembly. Tables are read in place: nothing is copied until a value is asked for. */
export class Metadata {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  readonly versionString: string;
  readonly rowCounts: number[] = new Array<number>(64).fill(0);
  private readonly tables: TableInfo[] = [];
  private readonly strings: { start: number; size: number } = { start: 0, size: 0 };
  private readonly blobs: { start: number; size: number } = { start: 0, size: 0 };
  private readonly guids: { start: number; size: number } = { start: 0, size: 0 };
  private readonly userStrings: { start: number; size: number } = { start: 0, size: 0 };
  private readonly stringCache = new Map<number, string>();

  constructor(image: PeImage) {
    this.bytes = image.bytes;
    this.view = image.view;
    const base = image.rvaToOffset(image.metadataRva);
    if (base < 0) throw new ClrError('BadImage', 'Metadata is outside any section.');
    const v = this.view;
    if (v.getUint32(base, true) !== 0x424a5342) throw new ClrError('BadImage', 'Bad metadata signature.');
    const verLen = v.getUint32(base + 12, true);
    this.versionString = decoder
      .decode(this.bytes.subarray(base + 16, base + 16 + verLen))
      .replace(/\0.*$/s, '');
    let p = base + 16 + verLen + 2;
    const nStreams = v.getUint16(p, true);
    p += 2;
    let tablesStart = -1;
    for (let i = 0; i < nStreams; i++) {
      const off = v.getUint32(p, true);
      const size = v.getUint32(p + 4, true);
      let q = p + 8;
      let name = '';
      while (this.bytes[q] !== 0) name += String.fromCharCode(this.bytes[q++]);
      p += 8 + ((name.length + 4) & ~3); // the name and its NUL, padded to 4 bytes
      const s = { start: base + off, size };
      if (name === '#~' || name === '#-') tablesStart = base + off;
      else if (name === '#Strings') Object.assign(this.strings, s);
      else if (name === '#Blob') Object.assign(this.blobs, s);
      else if (name === '#GUID') Object.assign(this.guids, s);
      else if (name === '#US') Object.assign(this.userStrings, s);
    }
    if (tablesStart < 0) throw new ClrError('BadImage', 'No metadata tables stream.');
    this.readTables(tablesStart);
  }

  private readTables(at: number): void {
    const v = this.view;
    const heapSizes = v.getUint8(at + 6);
    const valid = v.getBigUint64(at + 8, true);
    let p = at + 24;
    for (let t = 0; t < 64; t++) {
      if ((valid >> BigInt(t)) & 1n) {
        this.rowCounts[t] = v.getUint32(p, true);
        p += 4;
      }
    }
    if (heapSizes & 0x40) p += 4; // extra data word
    const strW = heapSizes & 1 ? 4 : 2;
    const guidW = heapSizes & 2 ? 4 : 2;
    const blobW = heapSizes & 4 ? 4 : 2;
    const codedWidth = (kind: CodedKind): number => {
      const [bits, tabs] = coded[kind];
      let max = 0;
      for (const t of tabs) if (t >= 0) max = Math.max(max, this.rowCounts[t]);
      return max < 1 << (16 - bits) ? 2 : 4;
    };
    for (let t = 0; t < 64; t++) {
      const spec = schema[t];
      const cols: Col[] = [];
      let off = 0;
      for (const [name, kind] of spec ?? []) {
        let width: number;
        if (kind === 'u1') width = 1;
        else if (kind === 'u2') width = 2;
        else if (kind === 'u4') width = 4;
        else if (kind === 'str') width = strW;
        else if (kind === 'guid') width = guidW;
        else if (kind === 'blob') width = blobW;
        else if (kind.startsWith('T')) width = this.rowCounts[Number(kind.slice(1))] < 65536 ? 2 : 4;
        else width = codedWidth(kind.slice(2) as CodedKind);
        cols.push({ name, kind, offset: off, width });
        off += width;
      }
      const rows = this.rowCounts[t];
      if (rows > 0 && !spec)
        throw new ClrError('BadImage', `Unsupported metadata table 0x${t.toString(16)}.`);
      this.tables[t] = { rows, start: p, rowSize: off, cols, byName: new Map(cols.map((c) => [c.name, c])) };
      p += rows * off;
    }
  }

  rows(table: number): number {
    return this.rowCounts[table] ?? 0;
  }

  private col(table: number, row: number, name: string): { c: Col; at: number } {
    const t = this.tables[table];
    const c = t?.byName.get(name);
    if (!t || !c) throw new Error(`No column ${name} in table ${table}.`);
    if (row < 1 || row > t.rows)
      throw new RangeError(`Row ${row} out of range for table ${table} (${t.rows} rows).`);
    return { c, at: t.start + (row - 1) * t.rowSize + c.offset };
  }

  /** The raw value of a column: a number, a heap offset, a row index, or an undecoded coded index. */
  get(table: number, row: number, name: string): number {
    const { c, at } = this.col(table, row, name);
    return c.width === 1
      ? this.view.getUint8(at)
      : c.width === 2
        ? this.view.getUint16(at, true)
        : this.view.getUint32(at, true);
  }

  /** A table-index or coded-index column as a token (0 when null). */
  token(table: number, row: number, name: string): number {
    const { c } = this.col(table, row, name);
    const raw = this.get(table, row, name);
    if (c.kind.startsWith('T')) return raw === 0 ? 0 : makeToken(Number(c.kind.slice(1)), raw);
    const [bits, tabs] = coded[c.kind.slice(2) as CodedKind];
    const idx = raw >>> bits;
    const tab = tabs[raw & ((1 << bits) - 1)];
    if (idx === 0) return 0;
    if (tab === undefined || tab < 0) throw new ClrError('BadImage', 'Bad coded index.');
    return makeToken(tab, idx);
  }

  string(table: number, row: number, name: string): string {
    return this.stringAt(this.get(table, row, name));
  }

  stringAt(offset: number): string {
    const cached = this.stringCache.get(offset);
    if (cached !== undefined) return cached;
    const start = this.strings.start + offset;
    let end = start;
    while (this.bytes[end] !== 0) end++;
    const s = decoder.decode(this.bytes.subarray(start, end));
    this.stringCache.set(offset, s);
    return s;
  }

  blob(table: number, row: number, name: string): Uint8Array {
    return this.blobAt(this.get(table, row, name));
  }

  /** Reads the compressed length that starts a #Blob or #US entry: [length, position of the data]. */
  private heapLength(p: number): [number, number] {
    const b = this.bytes[p];
    if ((b & 0x80) === 0) return [b, p + 1];
    if ((b & 0xc0) === 0x80) return [((b & 0x3f) << 8) | this.bytes[p + 1], p + 2];
    return [
      ((b & 0x1f) << 24) | (this.bytes[p + 1] << 16) | (this.bytes[p + 2] << 8) | this.bytes[p + 3],
      p + 4,
    ];
  }

  blobAt(offset: number): Uint8Array {
    if (offset === 0) return new Uint8Array(0);
    const [len, p] = this.heapLength(this.blobs.start + offset);
    return this.bytes.subarray(p, p + len);
  }

  /** The 16 bytes of a GUID by its 1-based index. */
  guidAt(index: number): Uint8Array {
    return this.bytes.subarray(this.guids.start + (index - 1) * 16, this.guids.start + index * 16);
  }

  /** A string of the #US heap (a string literal of the program), by the offset in an `ldstr` token. */
  userString(offset: number): string {
    const [len, p] = this.heapLength(this.userStrings.start + offset);
    // The last byte is a flag; the rest is UTF-16.
    return String.fromCharCode(...new Uint16Array(this.bytes.slice(p, p + len - 1).buffer));
  }

  // ---- Navigation over list columns -------------------------------------------------------------------------

  /** The rows [first, end) of a child table owned by `row` through a list column such as TypeDef.FieldList. */
  listRange(table: number, row: number, column: string, childTable: number): [number, number] {
    const first = this.get(table, row, column);
    const end = row < this.rows(table) ? this.get(table, row + 1, column) : this.rows(childTable) + 1;
    return [first, Math.max(first, end)];
  }
  fieldsOf(typeDef: number): [number, number] {
    return this.listRange(Table.TypeDef, typeDef, 'FieldList', Table.Field);
  }
  methodsOf(typeDef: number): [number, number] {
    return this.listRange(Table.TypeDef, typeDef, 'MethodList', Table.MethodDef);
  }
  paramsOf(method: number): [number, number] {
    return this.listRange(Table.MethodDef, method, 'ParamList', Table.Param);
  }
}
