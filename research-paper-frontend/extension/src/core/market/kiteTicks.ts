import { AppError } from '@ocl/shared';

export type KiteMode = 'ltp' | 'quote' | 'full';

export interface KiteDepthLevel {
  quantity: number;
  price: number;
  orders: number;
}

export interface KiteTick {
  instrumentToken: number;
  mode: KiteMode;
  lastPrice: number;
  lastTradedQuantity?: number;
  averageTradedPrice?: number;
  volumeTraded?: number;
  totalBuyQuantity?: number;
  totalSellQuantity?: number;
  ohlc?: { open: number; high: number; low: number; close: number };
  change?: number;
  lastTradeTime?: number;
  openInterest?: number;
  openInterestDayHigh?: number;
  openInterestDayLow?: number;
  exchangeTimestamp?: number;
  depth?: { buy: KiteDepthLevel[]; sell: KiteDepthLevel[] };
}

export interface KiteTickFrame {
  ticks: KiteTick[];
  unknownPackets: number;
  heartbeat: boolean;
}

function priceDivisor(token: number): number {
  switch (token & 0xff) {
    case 3: // CDS
      return 10_000_000;
    case 6: // BCD
    case 12: // NCO
      return 10_000;
    default:
      return 100;
  }
}

function malformed(): AppError {
  return new AppError('WS_PACKET_INVALID');
}

export function parseKiteTickFrame(buffer: ArrayBuffer): KiteTickFrame {
  const view = new DataView(buffer);
  if (view.byteLength < 2) return { ticks: [], unknownPackets: 0, heartbeat: true };

  const packetCount = view.getUint16(0);
  let offset = 2;
  let unknownPackets = 0;
  const ticks: KiteTick[] = [];

  for (let i = 0; i < packetCount; i++) {
    if (offset + 2 > view.byteLength) throw malformed();
    const length = view.getUint16(offset);
    offset += 2;
    if (length === 0 || offset + length > view.byteLength) throw malformed();
    const packetOffset = offset;
    if (![8, 28, 32, 44, 184].includes(length)) {
      unknownPackets++;
      offset += length;
      continue;
    }
    const token = view.getUint32(packetOffset);
    const divisor = priceDivisor(token);
    const raw = (at: number): number => view.getUint32(packetOffset + at);
    const price = (at: number): number => raw(at) / divisor;
    let tick: KiteTick | undefined;

    if (length === 8) {
      tick = { instrumentToken: token, mode: 'ltp', lastPrice: price(4) };
    } else if (length === 28 || length === 32) {
      tick = {
        instrumentToken: token,
        mode: length === 32 ? 'full' : 'quote',
        lastPrice: price(4),
        ohlc: { high: price(8), low: price(12), open: price(16), close: price(20) },
        change: raw(24) / divisor,
        ...(length === 32 ? { exchangeTimestamp: raw(28) } : {}),
      };
    } else if (length === 44 || length === 184) {
      tick = {
        instrumentToken: token,
        mode: length === 184 ? 'full' : 'quote',
        lastPrice: price(4),
        lastTradedQuantity: raw(8),
        averageTradedPrice: price(12),
        volumeTraded: raw(16),
        totalBuyQuantity: raw(20),
        totalSellQuantity: raw(24),
        ohlc: { open: price(28), high: price(32), low: price(36), close: price(40) },
      };
      if (length === 184) {
        const depthLevel = (at: number): KiteDepthLevel => ({
          quantity: raw(at),
          price: price(at + 4),
          orders: view.getUint16(packetOffset + at + 8),
        });
        tick.lastTradeTime = raw(44);
        tick.openInterest = raw(48);
        tick.openInterestDayHigh = raw(52);
        tick.openInterestDayLow = raw(56);
        tick.exchangeTimestamp = raw(60);
        tick.depth = {
          buy: Array.from({ length: 5 }, (_, n) => depthLevel(64 + n * 12)),
          sell: Array.from({ length: 5 }, (_, n) => depthLevel(124 + n * 12)),
        };
      }
    }

    if (tick !== undefined) ticks.push(tick);
    offset += length;
  }

  if (offset !== view.byteLength) throw malformed();
  return { ticks, unknownPackets, heartbeat: false };
}
