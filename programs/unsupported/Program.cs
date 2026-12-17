using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

// Each feature that the interpreter does not support, chosen by the first argument. With no argument it prints
// nothing, so the recorded run is the same everywhere.
class P
{
    [DllImport("libc", EntryPoint = "getpid")] static extern int GetPid();
    static async Task<int> Work() { await Task.Delay(1); return 3; }
    static int Main(string[] args)
    {
        switch (args.Length > 0 ? args[0] : "")
        {
            case "thread": { var t = new Thread(() => Console.WriteLine("in thread")); t.Start(); t.Join(); break; }
            case "task": Task.Run(() => Console.WriteLine("in task")).Wait(); break;
            case "async": Console.WriteLine(Work().Result); break;
            case "pinvoke": Console.WriteLine(GetPid()); break;
            case "reflection": foreach (var m in typeof(P).GetMethods()) Console.WriteLine(m.Name); break;
            case "invoke": Console.WriteLine(typeof(P).GetMethod("Main").Name); break;
        }
        return 0;
    }
}
