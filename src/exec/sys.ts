import { arg, native, pinvoke } from './natives.ts';

// The operating system layer under the libraries: the `SystemNative_*` calls and the few `kernel32` ones that the
// pinned CoreLib uses on this platform. There is one process with three open files (standard input, output and error),
// always redirected, and no environment variables.

const sys = (name: string, fn: Parameters<typeof native>[1]): void => native(`Interop+Sys::${name}`, fn);

sys('SetErrNo', (it, _m, base) => void (it.errno = it.dv.getInt32(base, true)));
sys('GetErrNo', (it) => it.errno);

pinvoke('GetEnvironmentVariableW', (it) => {
  it.errno = 203; // ERROR_ENVVAR_NOT_FOUND
  return 0;
});
void arg;

native('System.Runtime.InteropServices.Marshal::SetLastPInvokeError', (it, _m, base) => {
  it.lastPInvokeError = it.dv.getInt32(base, true);
});
native('System.Runtime.InteropServices.Marshal::GetLastPInvokeError', (it) => it.lastPInvokeError);

// `Environment.Exit` ends the program at once, with the exit code of its argument.
native('System.Environment::_Exit', (it, _m, base) => it.exit(it.dv.getInt32(base, true)));

pinvoke('SystemNative_InitializeTerminalAndSignalHandling', () => 1);
pinvoke('SystemNative_IsATty', () => 0);
pinvoke('SystemNative_Write', (it, _m, base) => {
  const fd = it.readNat(base);
  const buf = it.readNat(base + 8);
  const n = it.dv.getInt32(base + 16, true);
  if (fd < 0 || fd > 2) {
    it.errno = 9; // EBADF
    return -1;
  }
  it.host.write(fd, it.mem.u8.subarray(buf, buf + n));
  return n;
});

// The C library functions that `SpanHelpers` and `Buffer` import.
pinvoke('memmove', (it, _m, base) => {
  const dst = it.readNat(base);
  it.mem.copy(dst, it.readNat(base + 8), it.readNat(base + 16));
  return dst;
});
pinvoke('memset', (it, _m, base) => {
  const dst = it.readNat(base);
  it.mem.fill(dst, it.readNat(base + 16), it.dv.getInt32(base + 8, true) & 0xff);
  return dst;
});

// Copies a range of references: each one goes through `writeRef`, the one write path of the heap.
native('System.Buffer::BulkMoveWithWriteBarrierInternal', (it, _m, base) => {
  const dst = it.readNat(base);
  const src = it.readNat(base + 8);
  const bytes = it.readNat(base + 16);
  it.mem.copy(dst, src, bytes);
  for (let i = 0; i < bytes; i += 8) it.heap.writeRef(dst + i, it.mem.readRef(dst + i));
});

// Random bytes (for the seed of string hash codes, `Random` and GUIDs) come from a generator with a fixed seed, so
// that every run of a program is the same.
const randomBytes: Parameters<typeof pinvoke>[1] = (it, _m, base) => {
  const dst = it.readNat(base);
  const n = it.dv.getInt32(base + 8, true);
  for (let i = 0; i < n; i++) {
    // xorshift32
    let x = it.randomState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    it.randomState = x >>> 0;
    it.mem.writeU8(dst + i, it.randomState & 0xff);
  }
  return 0;
};
pinvoke('SystemNative_GetNonCryptographicallySecureRandomBytes', randomBytes);
pinvoke('SystemNative_GetCryptographicallySecureRandomBytes', randomBytes);
pinvoke('SystemNative_Read', (it, _m, base) => {
  const fd = it.readNat(base);
  const buf = it.readNat(base + 8);
  const n = it.dv.getInt32(base + 16, true);
  if (fd !== 0) {
    it.errno = 9; // EBADF
    return -1;
  }
  const bytes = it.host.read(n);
  it.mem.u8.set(bytes, buf);
  return bytes.length;
});
