// Lists what the redraw at the end of each play changes on screen (`npm run audit`; the browser comes from
// `npx playwright install chromium`). A play should end on the screen it drew, so every line is a pop.
//   npm run audit -- [example ...] [--steps=<n>]       (default: every example, 80 steps each)
// Steps into three times, then steps over, at 1x with short phases; prints each kind of change with how often it
// happened and the opcodes it happened on, and writes the whole list to out/audit.txt.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const steps = Number(args.find((a) => a.startsWith('--steps='))?.slice(8) ?? 80);
const only = args.filter((a) => !a.startsWith('--'));
const port = 4174;
const url = `http://localhost:${port}/`;
execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      if (i > 50) throw new Error('The preview server did not start.');
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(`${url}?audit&ms=60`);
  const ready = (): Promise<unknown> =>
    page.waitForFunction(() => document.getElementById('status')!.textContent === 'paused', null, {
      timeout: 60_000,
    });
  await ready();
  const ids = await page.$$eval('#example option', (o) => o.map((x) => (x as HTMLOptionElement).value));
  const kinds = new Map<string, { n: number; ops: Set<string>; where: Set<string> }>();
  const lines: string[] = [];
  for (const id of ids.filter((i) => only.length === 0 || only.includes(i))) {
    await page.selectOption('#example', id);
    await ready();
    for (let i = 0; i < steps; i++) {
      const button = i % 4 === 3 ? '#over' : '#into';
      if (await page.$eval(button, (b) => (b as HTMLButtonElement).disabled)) break;
      const before = await page.textContent('#count');
      await page.click(button);
      await page.waitForFunction(
        (b) =>
          document.getElementById('count')!.textContent !== b &&
          document.getElementById('overlay')!.childElementCount === 0 &&
          document.getElementById('status')!.textContent !== 'playing',
        before,
        { timeout: 30_000 },
      );
    }
    const log = (await page.evaluate(() =>
      (window as unknown as { __audit: unknown[] }).__audit.splice(0),
    )) as {
      op: string;
      step: number;
      changes: string[];
    }[];
    for (const entry of log)
      for (const c of entry.changes) {
        lines.push(`${id} step ${entry.step} ${entry.op}: ${c}`);
        // The kind: what changed, with numbers and values left out.
        const [key, ...rest] = c.split(': ');
        const kind = `${key.replace(/\[\d+\]/g, '[n]').replace(/#\d+/g, '#n')}: ${rest.join(': ').replace(/".*"/g, '"…"').replace(/-?\d+/g, 'n')}`;
        const k = kinds.get(kind) ?? { n: 0, ops: new Set<string>(), where: new Set<string>() };
        k.n++;
        k.ops.add(entry.op);
        k.where.add(id);
        kinds.set(kind, k);
      }
  }
  await browser.close();
  mkdirSync('out', { recursive: true });
  writeFileSync('out/audit.txt', lines.join('\n') + '\n');
  const sorted = [...kinds].sort((a, b) => b[1].n - a[1].n);
  for (const [kind, k] of sorted)
    console.log(
      `${String(k.n).padStart(5)}  ${kind}\n         on ${[...k.ops].slice(0, 8).join(' ')}${k.ops.size > 8 ? ' …' : ''}`,
    );
  console.log(`${lines.length} changes in total, in ${kinds.size} kinds; the whole list is in out/audit.txt`);
} finally {
  server.kill();
}
