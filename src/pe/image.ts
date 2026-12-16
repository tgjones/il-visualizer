import { ClrError } from './errors.ts';

interface Section {
  rva: number;
  virtualSize: number;
  rawOffset: number;
  rawSize: number;
}

/** A PE file: headers, sections, and the CLI header. Everything is read in place from `bytes`. */
export class PeImage {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly sections: Section[] = [];
  readonly is64: boolean;
  readonly machine: number;
  /** Data directory entries as [rva, size]. */
  readonly dataDirectories: [number, number][] = [];
  // CLI header
  readonly cliFlags: number;
  readonly entryPointToken: number;
  readonly metadataRva: number;
  readonly metadataSize: number;
  readonly resourcesRva: number;
  readonly resourcesSize: number;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const bad = (m: string) => new ClrError('BadImage', `Not a valid .NET assembly: ${m}.`);
    if (bytes.length < 0x40 || this.view.getUint16(0, true) !== 0x5a4d) throw bad('no MZ header');
    const peOff = this.view.getUint32(0x3c, true);
    if (peOff + 24 > bytes.length || this.view.getUint32(peOff, true) !== 0x00004550)
      throw bad('no PE signature');
    this.machine = this.view.getUint16(peOff + 4, true);
    const nSections = this.view.getUint16(peOff + 6, true);
    const optSize = this.view.getUint16(peOff + 20, true);
    const opt = peOff + 24;
    const magic = this.view.getUint16(opt, true);
    if (magic !== 0x10b && magic !== 0x20b) throw bad('unknown optional header');
    this.is64 = magic === 0x20b;
    const ddOff = opt + (this.is64 ? 112 : 96);
    const nDirs = this.view.getUint32(ddOff - 4, true);
    for (let i = 0; i < Math.min(nDirs, 16); i++) {
      this.dataDirectories.push([
        this.view.getUint32(ddOff + i * 8, true),
        this.view.getUint32(ddOff + i * 8 + 4, true),
      ]);
    }
    let sec = opt + optSize;
    for (let i = 0; i < nSections; i++, sec += 40) {
      this.sections.push({
        virtualSize: this.view.getUint32(sec + 8, true),
        rva: this.view.getUint32(sec + 12, true),
        rawSize: this.view.getUint32(sec + 16, true),
        rawOffset: this.view.getUint32(sec + 20, true),
      });
    }
    const [cliRva, cliSize] = this.dataDirectories[14] ?? [0, 0];
    if (cliRva === 0 || cliSize === 0) {
      throw new ClrError(
        'NativeLauncher',
        'This file is a native executable, not a .NET assembly (it may be the launcher that `dotnet publish` writes). Use the .dll next to it.',
      );
    }
    const cli = this.rvaToOffset(cliRva);
    if (cli < 0) throw bad('CLI header outside any section');
    this.cliFlags = this.view.getUint32(cli + 16, true);
    this.entryPointToken = this.view.getUint32(cli + 20, true);
    this.metadataRva = this.view.getUint32(cli + 8, true);
    this.metadataSize = this.view.getUint32(cli + 12, true);
    this.resourcesRva = this.view.getUint32(cli + 24, true);
    this.resourcesSize = this.view.getUint32(cli + 28, true);
    // COMIMAGE_FLAGS_ILONLY = 1; a clear bit means native code is mixed in (C++/CLI).
    if ((this.cliFlags & 1) === 0 || (this.cliFlags & 0x10) !== 0) {
      throw new ClrError(
        'MixedMode',
        'This assembly contains native code (mixed mode, such as C++/CLI), which cannot be interpreted.',
      );
    }
  }

  /** The file offset of an RVA, or -1 when no section contains it. */
  rvaToOffset(rva: number): number {
    for (const s of this.sections) {
      const size = Math.max(s.virtualSize, s.rawSize);
      if (rva >= s.rva && rva < s.rva + size) return s.rawOffset + (rva - s.rva);
    }
    return -1;
  }
}
