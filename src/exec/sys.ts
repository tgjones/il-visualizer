import type { Interpreter } from './interp.ts';
import { enumConstants } from './enums.ts';
import { ExecError } from './errors.ts';
import { arg, native, pinvoke } from './natives.ts';
import { cell, defineState } from './state.ts';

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

// The clock comes from the host. `GetSystemTimeAsTicks` counts 100 ns ticks from 0001-01-01; the timestamp counts
// nanoseconds from any start.
const UNIX_EPOCH_TICKS = 621_355_968_000_000_000n;
pinvoke('SystemNative_GetSystemTimeAsTicks', (it) => it.host.clock() / 100n + UNIX_EPOCH_TICKS);
pinvoke('SystemNative_GetTimestampResolution', () => 1_000_000_000n);
pinvoke('SystemNative_GetTimestamp', (it) => it.host.clock());
pinvoke('SystemNative_GetLowResolutionTimestamp', (it) => it.host.clock() / 1_000_000n);

// There is one thread, so there is one processor.
native('System.Environment::GetProcessorCount', () => 1);

// There are no files: every lookup of a path says that it does not exist. The local time zone then falls back to UTC.
const noFile: Parameters<typeof pinvoke>[1] = (it) => {
  it.errno = 2; // ENOENT
  return -1;
};
pinvoke('SystemNative_Stat', noFile);
pinvoke('SystemNative_LStat', noFile);
pinvoke('SystemNative_Open', noFile);

pinvoke('SystemNative_SchedGetCpu', () => 0);

pinvoke('SystemNative_GetHostName', (it, _m, base) => {
  const name = new TextEncoder().encode('localhost');
  const buf = it.readNat(base);
  if (it.dv.getInt32(base + 8, true) <= name.length) return -1;
  it.mem.u8.set(name, buf);
  it.mem.writeU8(buf + name.length, 0);
  return 0;
});

// Error numbers: the operating system has its own, and the libraries use the portable ones of `Interop.Error`, whose
// names are the same. Only the errors that the interpreter itself reports are known here.
const ERRNO: Record<number, string> = {
  2: 'ENOENT',
  9: 'EBADF',
  13: 'EACCES',
  17: 'EEXIST',
  22: 'EINVAL',
  32: 'EPIPE',
};
const pal = (it: Interpreter): Map<string, number> => {
  const { names, values } = enumConstants(it.ts.loadByName('Interop+Error', [it.ts.corelib]));
  return new Map(names.map((n, i) => [n, Number(values[i])]));
};
pinvoke('SystemNative_ConvertErrorPlatformToPal', (it, _m, base) => {
  const name = ERRNO[it.dv.getInt32(base, true)];
  // An error without a portable name is `ENONSTANDARD`.
  return pal(it).get(name ?? 'ENONSTANDARD') ?? 0x1ffff;
});
pinvoke('SystemNative_ConvertErrorPalToPlatform', (it, _m, base) => {
  const code = it.dv.getInt32(base, true);
  for (const [errno, name] of Object.entries(ERRNO)) if (pal(it).get(name) === code) return Number(errno);
  return -1;
});

// The one thread. The runtime makes its `Thread` object at start-up, with managed thread id 1 and normal priority;
// here it is made when the program first asks for it.
const mainThread = defineState({
  name: 'mainThread',
  init: () => ({ addr: 0 }),
  clone: (s) => ({ ...s }),
  roots: (s, visit) =>
    cell(
      () => s.addr,
      (v) => (s.addr = v),
      visit,
    ),
});
native('System.Threading.Thread::GetCurrentThread', (it, _m, base) => {
  const st = it.state(mainThread);
  let t = st.addr;
  if (t === 0) {
    const type = it.ts.core('System.Threading', 'Thread');
    t = it.heap.allocObject(type);
    const set = (name: string, v: number): void =>
      it.dv.setInt32(t! + type.instanceFields.find((f) => f.name === name)!.offset, v, true);
    set('_managedThreadId', 1);
    set('_priority', 2);
    // The pointer to the native thread: any value but 0.
    it.writeNat(t + type.instanceFields.find((f) => f.name === '_DONT_USE_InternalThread')!.offset, 1);
    st.addr = t;
  }
  it.heap.writeRef(arg(it, base, 0), t);
});

// `LowLevelMonitor` is the lock and condition variable under `Thread.Sleep`, `Monitor.Wait` and the wait handles.
// There is one thread, so nothing is ever contended, a signal wakes nobody, and a wait with a time ends at once with a
// timeout. A wait without a time would never end.
pinvoke('SystemNative_LowLevelMonitor_Create', (it) => it.heap.allocPermanent(8));
pinvoke('SystemNative_LowLevelMonitor_Destroy', () => undefined);
pinvoke('SystemNative_LowLevelMonitor_Acquire', () => undefined);
pinvoke('SystemNative_LowLevelMonitor_Release', () => undefined);
pinvoke('SystemNative_LowLevelMonitor_Signal_Release', () => undefined);
pinvoke('SystemNative_LowLevelMonitor_TimedWait', () => 0);
pinvoke('SystemNative_LowLevelMonitor_Wait', () => {
  throw new ExecError(
    'unsupported',
    'The program waits for a signal that no other thread can send (a deadlock).',
  );
});
// The state of a thread that waits (for `ThreadState`) needs no record: nothing else looks at it.
native('System.Threading.Thread::SetWaitSleepJoinState', () => undefined);
native('System.Threading.Thread::ClearWaitSleepJoinState', () => undefined);
native('System.Threading.Thread::GetIsBackground', () => 0);
native('System.Threading.Thread::SetIsBackground', () => undefined);
native('System.Threading.Thread::GetThreadState', () => 0); // ThreadState.Running
native('System.Threading.Thread::GetPriorityNative', () => 2); // ThreadPriority.Normal
native('System.Threading.Thread::SetPriorityNative', () => undefined);
native('System.Threading.Thread::GetIsThreadPoolThread', () => 0);
native('System.Threading.Thread::SetThreadName', () => undefined);
pinvoke('ThreadNative_InformThreadNameChange', () => undefined);
native('System.Threading.Thread::YieldInternal', () => 0);
native('System.Threading.Thread::SpinWaitInternal', () => undefined);
native('System.Diagnostics.Debugger::IsManagedDebuggerAttached', () => 0);
