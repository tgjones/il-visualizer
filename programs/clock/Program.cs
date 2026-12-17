using System;
using System.Collections.Generic;
using System.Linq;

// Seeded Random matches dotnet exactly. The clock and the GUID source cannot match a real run, so they print only
// what does not vary (the formats, and what repeats within a run).
class P
{
    static void Main()
    {
        var r = new Random(42);
        Console.WriteLine(r.Next() + " " + r.Next(100) + " " + r.Next(5, 10) + " " + r.NextDouble() + " " + r.NextInt64(1000000000000) + " " + r.NextSingle());
        var b = new byte[6]; r.NextBytes(b); Console.WriteLine(string.Join(",", b));
        var items = Enumerable.Range(1, 10).ToArray(); r.Shuffle(items); Console.WriteLine(string.Join(",", items));
        var r0 = new Random(0); Console.WriteLine(r0.Next(1, 7) + " " + r0.Next(1, 7) + " " + r0.Next(1, 7));
        var un = new Random(); int u = un.Next(10); Console.WriteLine(u >= 0 && u < 10);
        Console.WriteLine(Random.Shared.Next(3) < 3);
        var fixedDate = new DateTime(2024, 2, 28, 13, 45, 30, DateTimeKind.Utc);
        Console.WriteLine(fixedDate.AddDays(2)); Console.WriteLine(fixedDate.AddMonths(1).ToString("o")); Console.WriteLine(fixedDate.DayOfWeek + " " + fixedDate.DayOfYear + " " + DateTime.IsLeapYear(2024) + " " + DateTime.DaysInMonth(2023, 2));
        Console.WriteLine(fixedDate.ToString("dddd, d MMMM yyyy")); Console.WriteLine(fixedDate.Ticks); Console.WriteLine(fixedDate - new DateTime(2024, 1, 1));
        Console.WriteLine(DateTime.Parse("2020-05-17T08:30:00")); Console.WriteLine(new DateTimeOffset(2024, 1, 2, 3, 4, 5, TimeSpan.FromHours(2)));
        Console.WriteLine(TimeSpan.FromSeconds(3725.5)); Console.WriteLine(new TimeSpan(1, 2, 3, 4).TotalHours); Console.WriteLine(DateOnly.FromDateTime(fixedDate) + " " + TimeOnly.FromDateTime(fixedDate));
        var now = DateTime.UtcNow; Console.WriteLine(now.Year >= 2020); Console.WriteLine(DateTime.Now.Year >= 2020); Console.WriteLine(DateTime.Today.TimeOfDay == TimeSpan.Zero);
        var t0 = Environment.TickCount64; var sw = System.Diagnostics.Stopwatch.StartNew(); sw.Stop(); Console.WriteLine(sw.ElapsedTicks >= 0 && Environment.TickCount64 >= t0);
        Console.WriteLine(DateTimeOffset.UtcNow.Year >= 2020);
        var g1 = Guid.NewGuid(); var g2 = Guid.NewGuid(); Console.WriteLine(g1 != g2); Console.WriteLine(g1.ToString().Length + " " + g1.ToString()[14] + " " + "89ab".Contains(g1.ToString()[19]));
        var g = new Guid("12345678-1234-5678-9abc-def012345678"); Console.WriteLine(g + " " + g.ToString("N") + " " + g.ToByteArray().Length + " " + Guid.Parse("{00000000-0000-0000-0000-000000000001}") + " " + Guid.Empty);
        Console.WriteLine("abc".GetHashCode() == "abc".GetHashCode()); Console.WriteLine(new object().GetHashCode() == new object().GetHashCode());
        Console.WriteLine(HashCode.Combine(1, 2) == HashCode.Combine(1, 2));
        Console.WriteLine(Environment.ProcessorCount > 0); Console.WriteLine(Environment.NewLine.Length);
    }
}
