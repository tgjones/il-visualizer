using System;
using System.Collections.Generic;
using System.Linq;

var nums = Enumerable.Range(1, 20).ToList();
Console.WriteLine(string.Join(",", nums.Where(n => n % 3 == 0)));
Console.WriteLine(nums.Select(n => n * n).Sum());
Console.WriteLine(nums.Max() + " " + nums.Min() + " " + nums.Average());
Console.WriteLine(nums.Any(n => n > 19) + " " + nums.All(n => n > 1));
Console.WriteLine(string.Join(",", nums.OrderByDescending(n => n % 5).ThenBy(n => n).Take(6)));
var words = new[] { "apple", "avocado", "banana", "blueberry", "cherry" };
foreach (var g in words.GroupBy(w => w[0]))
    Console.WriteLine(g.Key + ": " + string.Join("/", g));
Console.WriteLine(words.Select(w => w.Length).Aggregate((a, b) => a * 31 + b));
Console.WriteLine(string.Join(",", nums.Skip(15).Concat(nums.Take(2)).Reverse()));
var lookup = words.ToDictionary(w => w, w => w.Length);
Console.WriteLine(lookup["cherry"]);
Console.WriteLine(words.First(w => w.StartsWith("b")) + words.Count());
return nums.Count(n => n % 2 == 0);
