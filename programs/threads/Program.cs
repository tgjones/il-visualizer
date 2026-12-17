using System;
using System.Threading;
// The one thread: its object, sleeping, locks and the synchronisation types, all on their real code.
class P { static int cnt = 3; static void Main() {
  Thread.Sleep(10); Console.WriteLine("slept");
  var t = Thread.CurrentThread; Console.WriteLine(t.ManagedThreadId + " " + Environment.CurrentManagedThreadId + " " + (t.Name ?? "null") + " " + t.IsBackground + " " + t.IsAlive + " " + t.IsThreadPoolThread + " " + t.Priority);
  t.Name = "main"; Console.WriteLine(Thread.CurrentThread.Name);
  Thread.Sleep(TimeSpan.FromMilliseconds(5)); Thread.Yield(); Thread.SpinWait(10);
  var o = new object(); lock (o) { Monitor.Enter(o); Console.WriteLine(Monitor.IsEntered(o)); Monitor.Exit(o); }
  var tl = new ThreadLocal<int>(() => 5); Console.WriteLine(tl.Value);
  Console.WriteLine(Volatile.Read(ref cnt) + " " + Interlocked.Increment(ref cnt) + " " + Interlocked.Add(ref cnt, 10) + " " + Interlocked.Decrement(ref cnt) + " " + Interlocked.Exchange(ref cnt, 1) + " " + Interlocked.CompareExchange(ref cnt, 9, 1) + " " + cnt);
  long big = 1L << 40; Console.WriteLine(Interlocked.Add(ref big, 5) + " " + Interlocked.Increment(ref big));
  var m = new Mutex(); var s = new SemaphoreSlim(1); s.Wait(); s.Release(); var ev = new ManualResetEventSlim(true); ev.Wait(); Console.WriteLine("sync ok");
}}
