// Versioned universe configuration (A5). Update MKT-02 scope by changing this file only.
import { z } from 'zod';

export const MarketUniverseConfig = z.strictObject({
  version: z.literal(1),
  lastUpdated: z.iso.date(),
  sourceUrl: z.string().url(),
  indices: z.array(z.strictObject({
    symbol: z.string().min(1).max(32),
    exchange: z.enum(['NSE', 'BSE']),
  })).min(1),
  nifty50: z.array(z.string().min(1).max(32)).length(50),
});
export type MarketUniverseConfig = z.infer<typeof MarketUniverseConfig>;

export const MARKET_UNIVERSE_CONFIG: MarketUniverseConfig = MarketUniverseConfig.parse({
  version: 1,
  lastUpdated: '2026-11-29',
  sourceUrl: 'https://www.niftyindices.com/Index_Rebalance/ind_nifty50list.csv',
  indices: [
    { symbol: 'NIFTY', exchange: 'NSE' },
    { symbol: 'BANKNIFTY', exchange: 'NSE' },
    { symbol: 'FINNIFTY', exchange: 'NSE' },
    { symbol: 'NIFTYFPI', exchange: 'NSE' },
    { symbol: 'MIDCPNIFTY', exchange: 'NSE' },
    { symbol: 'NIFTYNXT50', exchange: 'NSE' },
    { symbol: 'SENSEX', exchange: 'BSE' },
    { symbol: 'BANKEX', exchange: 'BSE' },
    { symbol: 'SENSEX50', exchange: 'BSE' },
  ],
  nifty50: [
    'ADANIENT','ADANIPORTS','APOLLOHOSP','ASIANPAINT','AXISBANK','BSE','BAJAJ-AUTO','BAJAJFINSV','BAJFINANCE','BEL','BHARTIARTL','CIPLA','COALINDIA','DRREDDY','EICHERMOT','ETERNAL','GRASIM','HCLTECH','HDFCBANK','HDFCLIFE','HINDALCO','HINDUNILVR','ICICIBANK','ITC','INFY','INDIGO','JSWSTEEL','JIOFIN','KOTAKBANK','LT','M&M','MARUTI','MAXHEALTH','NTPC','NESTLEIND','ONGC','POWERGRID','RELIANCE','SBILIFE','SHRIRAMFIN','SBIN','SUNPHARMA','TCS','TATACONSUM','TMPV','TATASTEEL','TECHM','TITAN','TRENT','ULTRACEMCO',
  ],
});
