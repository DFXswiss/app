import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FrameLocator, Page } from '@playwright/test';

/**
 * An embedding partner: a page on another origin that frames the URL it is given. It is a real server on loopback,
 * because Chromium's private network checks refuse a frame of the stack's private address inside a page they consider
 * public. The server closes with the page.
 *
 * Returns `frame(src)`, which opens the embedding page for `src` and returns the frame of the app (`#app`).
 */
export async function startEmbedder(page: Page): Promise<{ frame: (src: string) => Promise<FrameLocator> }> {
  const server = createServer((request, response) => {
    const src = new URL(request.url ?? '/', 'http://embedder').searchParams.get('src') ?? '';
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(
      `<!doctype html><html><body><iframe id="app" src="${src.replace(/"/g, '&quot;')}" style="width:480px;height:1200px;border:0"></iframe></body></html>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const embedder = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  page.once('close', () => server.close());

  return {
    frame: async (src: string) => {
      await page.goto(`${embedder}/embed?src=${encodeURIComponent(src)}`);
      return page.frameLocator('#app');
    },
  };
}
