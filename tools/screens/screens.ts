// Screenshots of the stage (`npm run screens`; the browser comes from `npx playwright install chromium`): a few steps
// of each example at 1280x720, 1440x800 and 1920x1080, in `out/screens/`.
//   npm run screens -- [example ...]     (default: hello recursion structs objects)
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const port = 4174;
const url = `http://localhost:${port}/`;
const examples = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['hello', 'recursion', 'structs', 'objects'];
const sizes = [
  [1280, 720],
  [1440, 800],
  [1920, 1080],
];
const STEPS = [0, 3, 12];

execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], {
  stdio: 'inherit',
});
try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      if (i > 50) throw new Error('The preview server did not start.');
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  mkdirSync('out/screens', { recursive: true });
  const browser = await chromium.launch();
  for (const [w, h] of sizes) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
    await page.goto(url);
    await page.selectOption('#speed', '0');
    for (const id of examples) {
      await page.selectOption('#example', id);
      await page.waitForFunction(() => document.getElementById('status')!.textContent === 'paused', null, {
        timeout: 60_000,
      });
      let done = 0;
      for (const target of STEPS) {
        for (; done < target; done++) await page.click('#into');
        await page.waitForFunction(
          () => {
            const into = document.querySelector<HTMLButtonElement>('#into')!;
            return !into.disabled || document.getElementById('status')!.textContent !== 'paused';
          },
          null,
          { timeout: 10_000 },
        );
        await page.screenshot({ path: `out/screens/${id}-${w}x${h}-step${target}.png` });
      }
    }
    await page.close();
  }
  await browser.close();
  console.log('screens: written to out/screens/');
} finally {
  server.kill();
}
