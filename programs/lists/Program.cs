using System;
using System.Collections.Generic;

// List<T>, Stack, Queue, HashSet and arrays with the real collection code. Output through Console.
var list = new List<int>();
for (int i = 0; i < 20; i++) list.Add((i * 7) % 11);
Console.WriteLine("count " + list.Count);
list.Sort();
foreach (var x in list) Console.Write(x + " ");
Console.WriteLine();
list.Reverse();
list.RemoveAt(0);
list.Insert(2, 100);
Console.WriteLine(string.Join(",", list));
Console.WriteLine(list.IndexOf(100));
Console.WriteLine(list.Contains(5));

var names = new List<string> { "pear", "apple", "fig", "banana" };
names.Sort();
Console.WriteLine(string.Join(" ", names));
names.Sort((a, b) => a.Length - b.Length);
Console.WriteLine(string.Join(" ", names));

var stack = new Stack<string>();
stack.Push("a"); stack.Push("b"); stack.Push("c");
Console.WriteLine(stack.Pop() + stack.Peek() + stack.Count);

var queue = new Queue<int>();
for (int i = 0; i < 5; i++) queue.Enqueue(i * i);
int sum = 0;
while (queue.Count > 0) sum += queue.Dequeue();
Console.WriteLine("sum " + sum);

var set = new HashSet<int>();
for (int i = 0; i < 30; i++) set.Add(i % 7);
Console.WriteLine("set " + set.Count);

int[] arr = { 5, 3, 9, 1 };
Array.Sort(arr);
Console.WriteLine(string.Join(",", arr));
Console.WriteLine(Array.IndexOf(arr, 9));
return list.Count;
