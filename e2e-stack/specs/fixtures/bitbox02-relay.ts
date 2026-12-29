/**
 * The cable between a page and a BitBox02 firmware simulator (compose.yml): it passes the 64-byte HID reports between a
 * WebSocket of the page and the TCP socket of one simulator instance. The page side is the `navigator.hid` of
 * fixtures/bitbox02-hid.ts. The relay runs in the test process (page.routeWebSocket ends the page's socket there, as
 * for the stand-in of Trezor Suite), so a test plugs, unplugs and holds with a call.
 *
 * One WebSocket per document. Binary messages are reports, text messages are JSON:
 * - to the page: `{"type":"plugged","plugged":boolean}` once at the start and on every change, `{"type":"opened"}` or
 *   `{"type":"refused"}` as the answer to an open;
 * - from the page: `{"type":"open"}`, `{"type":"close"}`.
 *
 * Holding keeps back the reports on their way to the device, not its answers: a held request has not been carried out,
 * like one a real device shows while its user has not pressed yet. Releasing it is the user's confirmation; unplugging
 * drops it, and the device has done nothing.
 */
import * as net from 'net';

export const REPORT_BYTES = 64;

export interface SimulatorAddress {
  host: string;
  port: number;
}

/** What the relay needs of the page's socket; Playwright's WebSocketRoute has it. */
export interface PageSocket {
  send(message: string | Buffer): void;
  onMessage(handler: (message: string | Buffer) => void): void;
  onClose(handler: () => void): void;
}

export class BitBox02Relay {
  private instance: SimulatorAddress | undefined;
  private readonly pages = new Set<PageSocket>();
  private owner: PageSocket | undefined;
  private device: net.Socket | undefined;
  private holding = false;
  /** Requests that still pass before the holding starts; undefined while no hold is ordered. */
  private passing: number | undefined;
  private held: Buffer[] = [];
  private heldWaiters: (() => void)[] = [];

  /** Whether a page has the device open. */
  get connected(): boolean {
    return this.owner !== undefined;
  }

  /** Reports passed to the device since the relay exists. */
  passed = 0;

  /** The first byte of every request a page has sent since the relay exists: the firmware's framing opcode. */
  readonly opcodes: number[] = [];

  /** Connects `instance` to the cable; an instance that was connected is unplugged first. */
  plugIn(instance: SimulatorAddress): void {
    if (this.instance) this.unplug();
    this.instance = instance;
    this.announce();
  }

  /** Pulls the cable: the connection ends, held reports are dropped, and every page learns that the device is gone. */
  unplug(): void {
    this.instance = undefined;
    this.disconnect();
    this.announce();
  }

  /**
   * Keeps back every report to the device, after `requests` further requests have passed. With one, the device begins
   * the next request and never gets what it needs to end it.
   */
  hold(requests = 0): void {
    this.passing = requests;
    this.holding = requests === 0;
  }

  /** Resolves once the relay holds a report: the page has sent a request, and the device has not seen it. */
  async requestHeld(): Promise<void> {
    if (this.held.length > 0) return;
    await new Promise<void>((resolve) => this.heldWaiters.push(resolve));
  }

  /** Passes the held reports on, in their order, and stops holding. */
  release(): void {
    this.passing = undefined;
    this.holding = false;
    const reports = this.held;
    this.held = [];
    for (const report of reports) this.pass(report);
  }

  /**
   * Ends the cable with its page. A simulator serves one connection at a time, so one that outlives its test would keep
   * the next test from the instance; the end of a browser context does not close the sockets a test routes.
   */
  close(): void {
    this.pages.clear();
    this.instance = undefined;
    this.disconnect();
  }

  /** Serves the socket of one document. */
  serve(page: PageSocket): void {
    this.pages.add(page);
    page.onMessage((message) => {
      if (typeof message !== 'string') {
        this.fromPage(page, message);
        return;
      }
      const { type } = JSON.parse(message) as { type: string };
      if (type === 'open') this.open(page);
      else if (type === 'close' && this.owner === page) this.disconnect();
    });
    page.onClose(() => {
      this.pages.delete(page);
      if (this.owner === page) this.disconnect();
    });
    page.send(this.state());
  }

  private state(): string {
    return JSON.stringify({ type: 'plugged', plugged: this.instance !== undefined });
  }

  private announce(): void {
    for (const page of this.pages) page.send(this.state());
  }

  private open(page: PageSocket): void {
    const refuse = () => page.send(JSON.stringify({ type: 'refused' }));
    // One connection at a time, as the operating system gives a HID device to one program.
    if (!this.instance || this.owner) {
      refuse();
      return;
    }
    this.owner = page;
    const device = net.connect(this.instance);
    this.device = device;
    let received = Buffer.alloc(0);
    device.once('connect', () => {
      if (this.device === device) page.send(JSON.stringify({ type: 'opened' }));
    });
    device.on('data', (chunk) => {
      if (this.device !== device) return;
      received = Buffer.concat([received, chunk]);
      while (received.length >= REPORT_BYTES) {
        page.send(received.subarray(0, REPORT_BYTES));
        received = received.subarray(REPORT_BYTES);
      }
    });
    device.on('error', () => undefined);
    device.on('close', () => {
      // An end the relay did not order: the simulator refused the connection or stopped.
      if (this.device !== device) return;
      const connected = device.bytesRead > 0 || device.bytesWritten > 0;
      if (connected) {
        this.unplug();
      } else {
        this.disconnect();
        refuse();
      }
    });
  }

  private fromPage(page: PageSocket, report: Buffer): void {
    if (this.owner !== page) return;
    if (report.length !== REPORT_BYTES) throw new Error(`a report of ${report.length} bytes, not ${REPORT_BYTES}`);
    // The first report of a request carries channel (4 bytes), command (highest bit set) and length (2), then its data;
    // a further one carries channel and a sequence number below 128.
    if (report[4] & 0x80) {
      this.opcodes.push(report[7]);
      if (this.passing === 0) this.holding = true;
      else if (this.passing !== undefined) this.passing -= 1;
    }
    if (!this.holding) {
      this.pass(report);
      return;
    }
    this.held.push(report);
    const waiters = this.heldWaiters;
    this.heldWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private pass(report: Buffer): void {
    if (!this.device) return;
    this.passed += 1;
    this.device.write(report);
  }

  private disconnect(): void {
    const device = this.device;
    this.device = undefined;
    this.owner = undefined;
    this.held = [];
    device?.destroy();
  }
}
