import { describe, expect, it } from 'vitest';
import { parseKiteTickFrame } from '../../src/core/market/kiteTicks';

function u32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value);
}

function packet(length: number, token: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  u32(view, 0, token);
  return bytes;
}

function frame(...packets: Uint8Array[]): ArrayBuffer {
  const length = 2 + packets.reduce((total, item) => total + 2 + item.length, 0);
  const buffer = new ArrayBuffer(length);
  const view = new DataView(buffer);
  view.setUint16(0, packets.length);
  let offset = 2;
  for (const item of packets) {
    view.setUint16(offset, item.length);
    offset += 2;
    new Uint8Array(buffer, offset, item.length).set(item);
    offset += item.length;
  }
  return buffer;
}

describe('Kite binary tick format', () => {
  it('decodes big-endian LTP, quote, and full trade packets including OI and depth', () => {
    const ltp = packet(8, 0x0100_0001);
    u32(new DataView(ltp.buffer), 4, 1_234_500);
    const quote = packet(44, 0x0100_0002);
    const quoteView = new DataView(quote.buffer);
    u32(quoteView, 4, 1_000_000);
    u32(quoteView, 8, 17);
    u32(quoteView, 12, 995_000);
    u32(quoteView, 16, 200);
    u32(quoteView, 20, 33);
    u32(quoteView, 24, 44);
    u32(quoteView, 28, 900_000);
    u32(quoteView, 32, 1_100_000);
    u32(quoteView, 36, 800_000);
    u32(quoteView, 40, 950_000);
    const full = packet(184, 0x0100_0001);
    const fullView = new DataView(full.buffer);
    u32(fullView, 4, 2_500_000);
    u32(fullView, 44, 100);
    u32(fullView, 48, 5000);
    u32(fullView, 52, 6000);
    u32(fullView, 56, 4000);
    u32(fullView, 60, 200);
    u32(fullView, 64, 2);
    u32(fullView, 68, 2_499_000);
    fullView.setUint16(72, 4);

    const result = parseKiteTickFrame(frame(ltp, quote, full));
    expect(result.heartbeat).toBe(false);
    expect(result.ticks[0]).toMatchObject({
      instrumentToken: 0x0100_0001,
      mode: 'ltp',
      lastPrice: 12_345,
    });
    expect(result.ticks[1]).toMatchObject({
      instrumentToken: 0x0100_0002,
      mode: 'quote',
      lastPrice: 10_000,
      lastTradedQuantity: 17,
      ohlc: { open: 9000, high: 11_000, low: 8000, close: 9500 },
    });
    expect(result.ticks[2]).toMatchObject({
      instrumentToken: 0x0100_0001,
      mode: 'full',
      lastPrice: 25_000,
      openInterest: 5000,
    });
    expect(result.ticks[2]?.depth?.buy[0]).toEqual({ quantity: 2, price: 24_990, orders: 4 });
  });

  it('can skip unused depth allocations while retaining full-tick OI and volume', () => {
    const full = packet(184, 0x0100_0001);
    const view = new DataView(full.buffer);
    u32(view, 4, 2_500_000);
    u32(view, 16, 300);
    u32(view, 48, 5000);
    const tick = parseKiteTickFrame(frame(full), {
      includeDepth: false,
      includeOhlc: false,
    }).ticks[0];
    expect(tick).toMatchObject({
      lastPrice: 25_000,
      volumeTraded: 300,
      openInterest: 5000,
    });
    expect(tick).not.toHaveProperty('depth');
    expect(tick).not.toHaveProperty('ohlc');
  });

  it('decodes index quote/full packet lengths, currency divisors, and empty heartbeat', () => {
    const indexQuote = packet(28, 0x0100_0009);
    const indexQuoteView = new DataView(indexQuote.buffer);
    u32(indexQuoteView, 4, 2_450_000);
    u32(indexQuoteView, 24, 40_000);
    const index = packet(32, 0x0100_0009);
    const indexView = new DataView(index.buffer);
    u32(indexView, 4, 2_450_000);
    u32(indexView, 8, 2_500_000);
    u32(indexView, 12, 2_400_000);
    u32(indexView, 16, 2_420_000);
    u32(indexView, 20, 2_410_000);
    u32(indexView, 24, 40_000);
    u32(indexView, 28, 123);
    const currency = packet(8, 0x0100_0003);
    u32(new DataView(currency.buffer), 4, 1_000_000);
    expect(parseKiteTickFrame(new ArrayBuffer(1))).toMatchObject({ heartbeat: true, ticks: [] });
    const decoded = parseKiteTickFrame(frame(indexQuote, index, currency));
    expect(decoded.ticks[0]).toMatchObject({ mode: 'quote', lastPrice: 24_500 });
    expect(decoded.ticks[1]).toMatchObject({
      mode: 'full',
      lastPrice: 24_500,
      change: 400,
      exchangeTimestamp: 123,
    });
    expect(decoded.ticks[2]?.lastPrice).toBe(0.1);
  });

  it('skips unknown bounded packets but rejects truncated frames', () => {
    expect(parseKiteTickFrame(frame(new Uint8Array([1, 2, 3]))).unknownPackets).toBe(1);
    const invalid = new ArrayBuffer(4);
    new DataView(invalid).setUint16(0, 1);
    new DataView(invalid).setUint16(2, 8);
    expect(() => parseKiteTickFrame(invalid)).toThrowError(/WS_PACKET_INVALID/);
  });
});
