// Sorting and searching over arrays: int[], struct arrays, jagged and rectangular arrays. Exit code only.
struct Item
{
    public int Key;
    public int Id;
    public Item(int key, int id) { Key = key; Id = id; }
}

static class Program
{
    static uint seed = 12345;

    static int Next()
    {
        seed = seed * 1103515245u + 12345u;
        return (int)((seed >> 16) & 0x7FFF);
    }

    static int[] Random(int n)
    {
        var a = new int[n];
        for (int i = 0; i < n; i++) a[i] = Next() % 1000 - 500;
        return a;
    }

    static void Swap(ref int a, ref int b) { int t = a; a = b; b = t; }

    static void Bubble(int[] a)
    {
        for (int i = 0; i < a.Length; i++)
            for (int j = 0; j + 1 < a.Length - i; j++)
                if (a[j] > a[j + 1]) Swap(ref a[j], ref a[j + 1]);
    }

    static void Insertion(int[] a)
    {
        for (int i = 1; i < a.Length; i++)
        {
            int v = a[i], j = i - 1;
            while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; }
            a[j + 1] = v;
        }
    }

    static void Selection(int[] a)
    {
        for (int i = 0; i < a.Length; i++)
        {
            int m = i;
            for (int j = i + 1; j < a.Length; j++) if (a[j] < a[m]) m = j;
            Swap(ref a[i], ref a[m]);
        }
    }

    static void Quick(int[] a, int lo, int hi)
    {
        if (lo >= hi) return;
        int p = a[(lo + hi) / 2], i = lo, j = hi;
        while (i <= j)
        {
            while (a[i] < p) i++;
            while (a[j] > p) j--;
            if (i <= j) { Swap(ref a[i], ref a[j]); i++; j--; }
        }
        Quick(a, lo, j);
        Quick(a, i, hi);
    }

    static void Merge(int[] a, int[] tmp, int lo, int hi)
    {
        if (hi - lo < 1) return;
        int mid = (lo + hi) / 2;
        Merge(a, tmp, lo, mid);
        Merge(a, tmp, mid + 1, hi);
        int i = lo, j = mid + 1, k = lo;
        while (i <= mid && j <= hi) tmp[k++] = a[i] <= a[j] ? a[i++] : a[j++];
        while (i <= mid) tmp[k++] = a[i++];
        while (j <= hi) tmp[k++] = a[j++];
        for (k = lo; k <= hi; k++) a[k] = tmp[k];
    }

    static void Heap(int[] a)
    {
        int n = a.Length;
        for (int i = n / 2 - 1; i >= 0; i--) Sift(a, i, n);
        for (int end = n - 1; end > 0; end--) { Swap(ref a[0], ref a[end]); Sift(a, 0, end); }
    }

    static void Sift(int[] a, int i, int n)
    {
        for (;;)
        {
            int l = 2 * i + 1, r = l + 1, m = i;
            if (l < n && a[l] > a[m]) m = l;
            if (r < n && a[r] > a[m]) m = r;
            if (m == i) return;
            Swap(ref a[i], ref a[m]);
            i = m;
        }
    }

    static bool IsSorted(int[] a)
    {
        for (int i = 1; i < a.Length; i++) if (a[i - 1] > a[i]) return false;
        return true;
    }

    static int Search(int[] a, int v)
    {
        int lo = 0, hi = a.Length - 1;
        while (lo <= hi)
        {
            int mid = lo + (hi - lo) / 2;
            if (a[mid] == v) return mid;
            if (a[mid] < v) lo = mid + 1; else hi = mid - 1;
        }
        return -1;
    }

    static void SortItems(Item[] items)
    {
        for (int i = 1; i < items.Length; i++)
        {
            Item v = items[i];
            int j = i - 1;
            while (j >= 0 && items[j].Key > v.Key) { items[j + 1] = items[j]; j--; }
            items[j + 1] = v;
        }
    }

    static int Checksum(int[] a)
    {
        int h = 17;
        foreach (int x in a) h = h * 31 + x;
        return h;
    }

    static int Matrix()
    {
        const int n = 6;
        var a = new int[n, n];
        var b = new int[n, n];
        var c = new int[n, n];
        for (int i = 0; i < n; i++)
            for (int j = 0; j < n; j++) { a[i, j] = i + j; b[i, j] = i - j; }
        for (int i = 0; i < n; i++)
            for (int j = 0; j < n; j++)
            {
                int s = 0;
                for (int k = 0; k < n; k++) s += a[i, k] * b[k, j];
                c[i, j] = s;
            }
        int sum = 0;
        for (int i = 0; i < n; i++) sum += c[i, i] + c[i, n - 1 - i];
        return sum + c.Length;
    }

    static int Jagged()
    {
        var rows = new int[5][];
        for (int i = 0; i < rows.Length; i++)
        {
            rows[i] = new int[i + 1];
            for (int j = 0; j <= i; j++) rows[i][j] = i * j;
        }
        int sum = 0;
        foreach (var r in rows) foreach (int x in r) sum += x;
        return sum;
    }

    static int Main()
    {
        int sum = 0;
        var algorithms = 6;
        for (int which = 0; which < algorithms; which++)
        {
            var a = Random(200);
            switch (which)
            {
                case 0: Bubble(a); break;
                case 1: Insertion(a); break;
                case 2: Selection(a); break;
                case 3: Quick(a, 0, a.Length - 1); break;
                case 4: Merge(a, new int[a.Length], 0, a.Length - 1); break;
                default: Heap(a); break;
            }
            if (!IsSorted(a)) return 255;
            sum += Checksum(a);
            sum += Search(a, a[77]) >= 0 ? 1 : 0;
            sum += Search(a, 100000);
        }
        var items = new Item[50];
        for (int i = 0; i < items.Length; i++) items[i] = new Item(Next() % 100, i);
        SortItems(items);
        for (int i = 1; i < items.Length; i++) if (items[i - 1].Key > items[i].Key) return 254;
        sum += items[0].Id * 7 + items[49].Id;
        sum += Matrix() + Jagged();
        return sum & 0xFF;
    }
}
