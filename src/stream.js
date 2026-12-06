import { config } from './config.js';
import { log } from './log.js';
import { api, countStreamMessage } from './cg.js';

const CHANNEL = JSON.stringify({ channel: 'OnchainSimpleTokenPrice' });
const POLL_MS = 3000;
// Busy pools tick every few seconds. A socket silent this long has stalled.
const STALL_MS = 20_000;

// Live token prices from the Coingecko WebSocket (channel OnchainSimpleTokenPrice).
// The key goes in a header, never in the URL. If the socket fails, poll the REST
// price endpoint instead.
export class PriceStream {
  constructor(onTick) {
    this.onTick = onTick;
    this.ws = null;
    this.mints = [];
    this.active = false;
    this.pollTimer = null;
    this.mode = 'off';
    this.reconnects = 0;
    this.lastMessageAt = 0;
    this.watchdog = null;
  }

  start(mints) {
    this.stop();
    this.mints = [...mints];
    this.active = true;
    this.reconnects = 0;
    this.connect();
    this.watchdog = setInterval(() => {
      if (this.mode === 'stream' && Date.now() - this.lastMessageAt > STALL_MS) {
        log.warn('stream: no prices for 20 s');
        this.dropSocket();
        this.fallback();
      }
    }, 2000);
  }

  connect() {
    let ws;
    try {
      ws = new WebSocket(config.streamUrl, { headers: { 'x-cg-pro-api-key': config.apiKey } });
    } catch {
      log.warn('stream: could not open the socket');
      this.fallback();
      return;
    }
    this.ws = ws;
    this.mode = 'connecting';
    const giveUp = setTimeout(() => {
      if (this.ws === ws && this.mode === 'connecting') {
        log.warn('stream: no subscription after 10 s');
        this.dropSocket();
        this.fallback();
      }
    }, 10000);

    ws.onopen = () => ws.send(JSON.stringify({ command: 'subscribe', identifier: CHANNEL }));
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'confirm_subscription') {
        clearTimeout(giveUp);
        this.mode = 'stream';
        this.lastMessageAt = Date.now();
        const data = { 'network_id:token_addresses': this.mints.map((a) => `solana:${a}`), action: 'set_tokens' };
        ws.send(JSON.stringify({ command: 'message', identifier: CHANNEL, data: JSON.stringify(data) }));
        return;
      }
      if (m.c !== 'G1') return;
      countStreamMessage();
      this.lastMessageAt = Date.now();
      const price = Number(m.p);
      if (this.mints.includes(m.ta) && Number.isFinite(price) && price > 0) {
        this.onTick({ mint: m.ta, price, at: Date.now(), source: 'stream' });
      }
    };
    // Socket errors are not logged in detail: they can carry connection data.
    ws.onerror = () => {};
    ws.onclose = () => {
      clearTimeout(giveUp);
      if (!this.active || this.ws !== ws) return;
      this.ws = null;
      if (this.reconnects < 3) {
        this.reconnects++;
        log.warn(`stream: closed, reconnect ${this.reconnects}/3`);
        setTimeout(() => this.active && !this.ws && !this.pollTimer && this.connect(), 1000 * this.reconnects);
      } else {
        this.fallback();
      }
    };
  }

  fallback() {
    if (!this.active || this.pollTimer) return;
    this.mode = 'poll';
    log.warn('stream: polling REST prices instead');
    const poll = async () => {
      try {
        const res = await api.tokenPrices(this.mints);
        const prices = res?.data?.attributes?.token_prices || {};
        for (const [mint, p] of Object.entries(prices)) {
          const price = Number(p);
          if (this.active && Number.isFinite(price) && price > 0) this.onTick({ mint, price, at: Date.now(), source: 'poll' });
        }
      } catch (e) {
        log.warn('stream: price poll failed', e);
      }
    };
    poll();
    this.pollTimer = setInterval(poll, POLL_MS);
  }

  dropSocket() {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify({ command: 'unsubscribe', identifier: CHANNEL }));
    } catch { /* closing anyway */ }
    try { ws.close(); } catch { /* already closed */ }
  }

  stop() {
    this.active = false;
    clearInterval(this.watchdog);
    this.watchdog = null;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.dropSocket();
    this.mode = 'off';
  }
}
