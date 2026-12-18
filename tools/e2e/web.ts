// End-to-end check of the site: builds it, serves it, and drives it in Chromium (`npm run e2e`; the browser comes from
// `npx playwright install chromium`).
//   - the page runs `hello` and shows its output
//   - a second load fetches no library: Cache Storage has them all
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
  if (errors.length) fail(`Page errors:\n${errors.join('\n')}`);
  console.log(`e2e ok: first load fetched ${first.fetched} libraries, second ${second.fetched}`);
  await browser.close();
} finally {
  server.kill();
}
