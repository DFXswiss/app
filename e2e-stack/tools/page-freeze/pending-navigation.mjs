// Does a page still run while its next document does not come? A page that counts by itself (a request to /tick every
// 200 ms) is sent to a document the server never answers, and while that navigation is under way the page is asked
// through Playwright (page.evaluate) and directly (Runtime.evaluate of a DevTools session), and the ticks that reach the
// server are counted. Ticks without answers mean: the page's script runs, and only the questions do not get through.
//   cd e2e-stack && node tools/page-freeze/pending-navigation.mjs
// Loopback only, made-up pages. Each case: how the requests are routed (not at all, fetched and fulfilled as the request
// guard does, or continued), whether the debugger is enabled, and who starts the navigation (the test or the page).
import * as http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/`);
const { chromium } = require('@playwright/test');

const HOLD_MS = Number(process.env.HOLD_MS ?? 9000);
const ticks = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const within = (work, ms) =>
  Promise.race([
    work.then(
      () => 'answered',
      () => 'failed',
    ),
    sleep(ms).then(() => 'no answer'),
  ]);

const PAGE = `<!doctype html><title>counting</title><h1>counting</h1><script>
let n = 0;
setInterval(function tick() { n += 1; fetch('/tick?n=' + n).catch(function () {}); }, 200);
</script>`;

const server = http.createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://x');
  if (pathname === '/tick') {
    ticks.push(Date.now());
    response.writeHead(204);
    response.end();
  } else if (pathname === '/held') {
    // No answer: the connection stays open until the client closes it.
  } else {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGE);
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
console.log(`chromium ${browser.version()}`);

for (const routing of ['none', 'fetch and fulfil', 'continue']) {
  for (const debuggerOn of [false, true]) {
    for (const starter of ['test', 'page']) {
      const context = await browser.newContext();
      if (routing === 'fetch and fulfil') {
        await context.route('**/*', async (route) => {
          try {
            const answer = await route.fetch({ timeout: HOLD_MS });
            await route.fulfill({ response: answer });
          } catch {
            await route.abort('timedout').catch(() => undefined);
          }
        });
      } else if (routing === 'continue') {
        await context.route('**/*', (route) => route.continue());
      }
      const page = await context.newPage();
      const session = await context.newCDPSession(page);
      let stops = 0;
      session.on('Debugger.paused', () => {
        stops += 1;
        void session.send('Debugger.resume').catch(() => undefined);
      });
      if (debuggerOn) await session.send('Debugger.enable');
      await page.goto(`${base}/`);
      await sleep(1000);
      const before = ticks.length;
      const started = Date.now();
      const navigation =
        starter === 'test'
          ? page.goto(`${base}/held`, { timeout: HOLD_MS + 3000 }).then(
              () => 'arrived',
              (error) => String(error.message).split('\n')[0].slice(0, 80),
            )
          : page.evaluate(() => void setTimeout(() => (location.href = '/held'), 0)).then(() => 'started by the page');
      const questions = [];
      for (let i = 0; i < 4; i += 1) {
        await sleep(1200);
        const [playwright, direct] = await Promise.all([
          within(page.evaluate('1'), 3000),
          within(session.send('Runtime.evaluate', { expression: '1', returnByValue: true }), 2000),
        ]);
        questions.push(`${Date.now() - started} ms: playwright ${playwright}, direct ${direct}`);
      }
      if (debuggerOn) void session.send('Debugger.pause').catch(() => undefined);
      await sleep(1500);
      const window = Date.now() - started;
      const ticked = ticks.length - before;
      console.log(
        JSON.stringify({
          routing,
          debugger: debuggerOn,
          started_by: starter,
          ticks_while_waiting: ticked,
          expected_ticks: Math.round(window / 200),
          window_ms: window,
          questions,
          stops_of_the_script: debuggerOn ? stops : 'not asked',
          navigation: await Promise.race([navigation, sleep(HOLD_MS + 5000).then(() => 'still waiting')]),
          after: await within(page.evaluate('1'), 3000),
        }),
      );
      await context.close();
    }
  }
}
await browser.close();
server.close();
