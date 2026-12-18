// End-to-end check of the site: builds it, serves it, and drives it in Chromium (`npm run e2e`; the browser comes from
// `npx playwright install chromium`).
//   - the page runs `hello` and shows its output
//   - a second load fetches no library: Cache Storage has them all
//   - every example runs to its end at "instant" (one Run, in slices)
//   - a hundred animated steps at 4x end on the same screen as the same steps at "instant"
//   - Run at 4x can be paused, and the keys work
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const port = 4173;
const url = `http://localhost:${port}/`;
execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], {
  stdio: 'inherit',
});
const fail = (message: string): never => {
  throw new Error(message);
};
try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      if (i > 50) fail('The preview server did not start.');
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const errors: string[] = [];
  const visit = async (): Promise<{ text: string; fetched: number; requests: number }> => {
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    let requests = 0;
    page.on('request', (r) => r.url().endsWith('.dll.gz') && requests++);
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('status')!.textContent === 'paused', null, {
      timeout: 60_000,
    });
    await page.selectOption('#speed', '0');
    await page.click('#run');
    await page.waitForFunction(
      () => /exit code/.test(document.getElementById('status')!.textContent ?? ''),
      null,
      {
        timeout: 60_000,
      },
    );
    const text = (await page.textContent('#out')) ?? '';
    const fetched = Number(await page.getAttribute('#status', 'data-fetched'));
    await page.close();
    return { text, fetched, requests };
  };
  const first = await visit();
  if (first.text !== 'Hello\n') fail(`hello printed ${JSON.stringify(first.text)}`);
  if (first.fetched === 0) fail('The first load fetched no library.');
  const second = await visit();
  if (second.text !== 'Hello\n') fail(`hello printed ${JSON.stringify(second.text)} on the second load`);
  if (second.fetched !== 0 || second.requests !== 0)
    fail(`The second load fetched ${second.fetched} libraries (${second.requests} requests).`);

  // Every example, to its end, at instant speed.
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  const ids = await page.$$eval('#example option', (o) => o.map((x) => (x as HTMLOptionElement).value));
  const ready = (): Promise<unknown> =>
    page.waitForFunction(() => document.getElementById('status')!.textContent === 'paused', null, {
      timeout: 60_000,
    });
  await ready();
  await page.selectOption('#speed', '0');
  for (const id of ids) {
    await page.selectOption('#example', id);
    await ready();
    await page.click('#run');
    await page.waitForFunction(
      () => /exit code|error/.test(document.getElementById('status')!.textContent ?? ''),
      null,
      { timeout: 120_000 },
    );
  }

  const screen = (): Promise<string[]> =>
    page.evaluate(() =>
      ['stack', 'args', 'locals', 'cards', 'stripTitle', 'count'].map(
        (id) => document.getElementById(id)!.innerHTML,
      ),
    );
  // A share link opens at the same engine step, and the page keeps its address current.
  await page.goto(`${url}#fib@40`);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('count')!.textContent === 'step 40', null, {
    timeout: 60_000,
  });
  const linked = await screen();
  await page.click('#share');
  if (!page.url().endsWith('#fib@40')) fail(`The address is ${page.url()}.`);
  await page.selectOption('#speed', '0');
  await page.click('#reset');
  await page.waitForFunction(() => document.getElementById('count')!.textContent === 'step 0');
  for (let i = 0; i < 40; i++) await page.click('#into');
  await page.waitForFunction(() => document.getElementById('count')!.textContent === 'step 40');
  if (JSON.stringify(await screen()) !== JSON.stringify(linked))
    fail('The shared link does not open at the same screen as stepping there.');

  // A hundred animated steps against the same steps at instant speed.
  const STEPS = 100;
  const walk = async (speed: string): Promise<string[]> => {
    await page.selectOption('#speed', '0');
    await page.selectOption('#example', 'fib');
    await ready();
    await page.selectOption('#speed', speed);
    for (let i = 1; i <= STEPS; i++) {
      await page.click('#into');
      await page.waitForFunction(
        (n) =>
          document.getElementById('count')!.textContent === `step ${n}` &&
          document.getElementById('overlay')!.childElementCount === 0,
        i,
        { timeout: 30_000 },
      );
    }
    return screen();
  };
  const animated = await walk('4');
  const instant = await walk('0');
  if (JSON.stringify(animated) !== JSON.stringify(instant))
    fail('The animated screen differs from the instant one.');

  // Run at 4x animates Step over; Pause stops it; the keys step.
  await page.selectOption('#speed', '0');
  await page.selectOption('#example', 'fib');
  await ready();
  await page.selectOption('#speed', '4');
  await page.click('#run');
  await page.waitForFunction(() => document.getElementById('run')!.textContent === 'Pause');
  await page.waitForFunction(
    () => /step [1-9]/.test(document.getElementById('count')!.textContent ?? ''),
    null,
    {
      timeout: 30_000,
    },
  );
  await page.click('#run');
  await page.waitForFunction(
    () =>
      document.getElementById('run')!.textContent === 'Run' &&
      document.getElementById('status')!.textContent === 'paused',
    null,
    { timeout: 30_000 },
  );
  const before = await page.textContent('#count');
  await page.selectOption('#speed', '0');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((b) => document.getElementById('count')!.textContent !== b, before);
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((b) => document.getElementById('count')!.textContent === b, before);
  await page.close();

  if (errors.length) fail(`Page errors:\n${errors.join('\n')}`);
  console.log(`e2e ok: first load fetched ${first.fetched} libraries, second ${second.fetched}`);
  await browser.close();
} finally {
  server.kill();
}
