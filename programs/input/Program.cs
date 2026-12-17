using System;

// Reads standard input through the real Console: lines until the end, and one read of a single character.
int total = 0, lines = 0;
string? line;
while ((line = Console.ReadLine()) != null)
{
    lines++;
    if (int.TryParse(line, out int n)) total += n;
    else Console.WriteLine("text: " + line);
}
Console.WriteLine("lines " + lines + " total " + total);
Console.Error.WriteLine("done");
return lines;
