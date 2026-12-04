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

export interface KiteTickParserOptions {
  includeDepth?: boolean;
  includeOhlc?: boolean;
}

function packetRaw(view: DataView, offset: number, at: number): number {
  return view.getUint32(offset + at);
}

function packetPrice(view: DataView, offset: number, at: number, divisor: number): number {
  return packetRaw(view, offset, at) / divisor;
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

export function parseKiteTickFrame(
  buffer: ArrayBuffer,
  options: KiteTickParserOptions = {},
): KiteTickFrame {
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
    let tick: KiteTick | undefined;

    if (length === 8) {
      tick = {
        instrumentToken: token,
        mode: 'ltp',
        lastPrice: packetPrice(view, packetOffset, 4, divisor),
      };
    } else if (length === 28 || length === 32) {
      tick = {
        instrumentToken: token,
        mode: length === 32 ? 'full' : 'quote',
        lastPrice: packetPrice(view, packetOffset, 4, divisor),
        ...(options.includeOhlc === false
          ? {}
          : {
              ohlc: {
                high: packetPrice(view, packetOffset, 8, divisor),
                low: packetPrice(view, packetOffset, 12, divisor),
                open: packetPrice(view, packetOffset, 16, divisor),
                close: packetPrice(view, packetOffset, 20, divisor),
              },
            }),
        change: packetRaw(view, packetOffset, 24) / divisor,
        ...(length === 32 ? { exchangeTimestamp: packetRaw(view, packetOffset, 28) } : {}),
      };
    } else if (length === 44 || length === 184) {
      tick = {
        instrumentToken: token,
        mode: length === 184 ? 'full' : 'quote',
        lastPrice: packetPrice(view, packetOffset, 4, divisor),
        lastTradedQuantity: packetRaw(view, packetOffset, 8),
        averageTradedPrice: packetPrice(view, packetOffset, 12, divisor),
        volumeTraded: packetRaw(view, packetOffset, 16),
        totalBuyQuantity: packetRaw(view, packetOffset, 20),
        totalSellQuantity: packetRaw(view, packetOffset, 24),
        ...(options.includeOhlc === false
          ? {}
          : {
              ohlc: {
                open: packetPrice(view, packetOffset, 28, divisor),
                high: packetPrice(view, packetOffset, 32, divisor),
                low: packetPrice(view, packetOffset, 36, divisor),
                close: packetPrice(view, packetOffset, 40, divisor),
              },
            }),
      };
      if (length === 184) {
        tick.lastTradeTime = packetRaw(view, packetOffset, 44);
        tick.openInterest = packetRaw(view, packetOffset, 48);
        tick.openInterestDayHigh = packetRaw(view, packetOffset, 52);
        tick.openInterestDayLow = packetRaw(view, packetOffset, 56);
        tick.exchangeTimestamp = packetRaw(view, packetOffset, 60);
        if (options.includeDepth !== false) {
          const depthLevel = (at: number): KiteDepthLevel => ({
            quantity: packetRaw(view, packetOffset, at),
            price: packetPrice(view, packetOffset, at + 4, divisor),
            orders: view.getUint16(packetOffset + at + 8),
          });
          tick.depth = {
            buy: Array.from({ length: 5 }, (_, n) => depthLevel(64 + n * 12)),
            sell: Array.from({ length: 5 }, (_, n) => depthLevel(124 + n * 12)),
          };
        }
      }
    }

    if (tick !== undefined) ticks.push(tick);
    offset += length;
  }

  if (offset !== view.byteLength) throw malformed();
  return { ticks, unknownPackets, heartbeat: false };
}
