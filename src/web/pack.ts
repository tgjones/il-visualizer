// The library pack in the browser: which libraries a program needs, and fetching them with a cache.

export interface PackLibrary {
  name: string;
  size: number;
  compressed: number;
  sha256: string;
  /** Simple names of the assemblies it references. */
  references: string[];
}

export interface Manifest {
  dotnet: string;
  rid: string;
  libraries: PackLibrary[];
}

/** What loading the libraries cost: `fetched` came over the network, `cached` from Cache Storage. */
export interface PackStats {
  fetched: number;
  cached: number;
}

/** The core library is always loaded: every other library reaches it through type forwards. */
const ALWAYS = ['System.Private.CoreLib'];

/** The libraries of the pack that a program needs: the ones it references, and theirs, in the order they are found. */
export function closure(manifest: Manifest, references: Iterable<string>): string[] {
  const byName = new Map(manifest.libraries.map((l) => [l.name, l]));
  const seen = new Set<string>();
  const todo = [...ALWAYS, ...references];
  for (let n = todo.shift(); n !== undefined; n = todo.shift()) {
    const lib = byName.get(n);
    if (!lib || seen.has(n)) continue;
    seen.add(n);
    todo.push(...lib.references);
  }
  return [...seen];
}

const CACHE = 'il-pack';

/** Gunzips the body of a response. A server that sends `.gz` files with `Content-Encoding: gzip` (vite preview does) has them decoded by the browser already; the magic bytes tell. */
const gunzip = async (compressed: ArrayBuffer): Promise<Uint8Array> => {
  const head = new Uint8Array(compressed, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(compressed);
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

/**
 * Fetches and decompresses `names` from the pack at `base`. Compressed bytes are kept in Cache Storage under the hash of
 * the library, so a library that has not changed is never fetched again; entries of hashes that the manifest no longer
 * has are deleted. Without Cache Storage (an insecure page) every library is fetched.
 */
export async function loadLibraries(
  base: string,
  manifest: Manifest,
  names: string[],
): Promise<{ libraries: Record<string, Uint8Array>; stats: PackStats }> {
  const key = (sha: string): string => `${base}pack-cache/${sha}`;
  const cache = typeof caches === 'undefined' ? undefined : await caches.open(CACHE);
  const stats: PackStats = { fetched: 0, cached: 0 };
  const byName = new Map(manifest.libraries.map((l) => [l.name, l]));
  const current = new Set(manifest.libraries.map((l) => key(l.sha256)));
  if (cache) for (const r of await cache.keys()) if (!current.has(r.url)) await cache.delete(r);

  const libraries: Record<string, Uint8Array> = {};
  await Promise.all(
    names.map(async (name) => {
      const lib = byName.get(name);
      if (!lib) throw new Error(`The library ${name} is not in the pack.`);
      let response = await cache?.match(key(lib.sha256));
      if (response) stats.cached++;
      else {
        response = await fetch(`${base}pack/${name}.dll.gz`);
        if (!response.ok) throw new Error(`Could not fetch ${name}: ${response.status}`);
        stats.fetched++;
        await cache?.put(key(lib.sha256), response.clone());
      }
      libraries[name] = await gunzip(await response.arrayBuffer());
    }),
  );
  return { libraries, stats };
}
