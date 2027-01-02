// Which DevTools commands a page whose script loops for ever still answers, by when its session was opened and when
// the debugger was enabled. Free-standing; nothing is connected.
//   node pause-busy.mjs
import { createRequire } from 'node:module';

const require = createRequire(process.env.PW_DIR ? `${process.env.PW_DIR}/` : import.meta.url);
const { chromium } = require('@playwright/test');

const browser = await chromium.launch();
const timed = async (work, ms = 4000) => {
  const start = Date.now();
  const result = await Promise.race([
    work.then(
      () => 'answered',
      (error) => `error ${String(error.message).split('\n')[0]}`,
    ),
    new Promise((resolve) => setTimeout(() => resolve('no answer'), ms)),
  ]);
  return `${result} after ${Date.now() - start} ms`;
};
for (const variant of ['enabled before', 'session before', 'session after']) {
  const context = await browser.newContext();
  await context.route('**/*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>t</title><script>
      function innerOfTheLoop(n) { return n + 1; }
      function theLoop() { let n = 0; for (;;) n = innerOfTheLoop(n); }
      setTimeout(theLoop, 1500);</script>`,
    }),
  );
  const page = await context.newPage();
  await page.goto('https://app.example.test/');
  let session = variant === 'session after' ? undefined : await context.newCDPSession(page);
  if (variant === 'enabled before') await session.send('Debugger.enable');
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const lines = [];
  if (!session) {
    const opened = context.newCDPSession(page).then((value) => (session = value));
    lines.push(`open session: ${await timed(opened)}`);
  }
  if (session) {
    let frames;
    session.on('Debugger.paused', (event) => (frames = event.callFrames));
    if (variant !== 'enabled before') lines.push(`Debugger.enable: ${await timed(session.send('Debugger.enable'))}`);
    lines.push(`Debugger.pause: ${await timed(session.send('Debugger.pause'))}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    lines.push(
      `paused event: ${frames ? frames.map((frame) => `${frame.functionName}:${frame.location.lineNumber + 1}`).join(' < ') : 'none'}`,
    );
  }
  process.stdout.write(`${variant}: ${lines.join('; ')}\n`);
  await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 3000))]);
}
await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 3000))]);
process.exit(0);
