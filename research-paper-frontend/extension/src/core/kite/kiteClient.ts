// Kite Connect session calls used by login (Step 4.2) and the connection lifecycle (Step 4.3):
// token exchange, profile check with an explicit token, token invalidation. Since Step 4.4 they
// run on the shared HTTP core (rest/kiteHttp.ts): same rate-limit buckets, timeouts, error map
// and redacted logging as the market-data client. Facts: EF-A, re-verified against Zerodha's
// official clients (pykiteconnect 2f67c46, gokiteconnect / kiteconnectjs master 2026-11-29).
// POST /session/token and DELETE /session/token are never retried (request_token is single use;
// invalidation is one attempt by design, KITE 3.4); the profile GET is retried like any GET.
import { z } from 'zod';
import type { KiteHttp } from './rest/kiteHttp';

export type { FetchLike } from './rest/kiteHttp';

/** Only the fields we keep from /session/token (KITE 3.3: enctoken, public_token, email... dropped). */
export const KiteSessionData = z.object({
  access_token: z.string().min(10).max(512),
  user_id: z.string().min(1).max(32),
  user_shortname: z.string().max(100).optional(),
  login_time: z.string().max(40).optional(),
});
export type KiteSessionData = z.infer<typeof KiteSessionData>;

export const KiteProfileData = z.object({ user_id: z.string().min(1).max(32) });

export interface KiteClient {
  /** POST /session/token. Never retried: a request_token works once. */
  exchangeToken(apiKey: string, requestToken: string, checksum: string): Promise<KiteSessionData>;
  getProfile(apiKey: string, accessToken: string): Promise<z.infer<typeof KiteProfileData>>;
  /** DELETE /session/token (KITE 3.4). Never retried; does not log the user out of Kite web. */
  invalidateToken(apiKey: string, accessToken: string): Promise<void>;
}

export function createKiteClient(options: { http: KiteHttp }): KiteClient {
  const { http } = options;
  return {
    exchangeToken: (apiKey, requestToken, checksum) =>
      http.json(
        {
          endpoint: 'sessionToken',
          method: 'POST',
          route: '/session/token',
          form: { api_key: apiKey, request_token: requestToken, checksum },
        },
        KiteSessionData,
      ),
    getProfile: (apiKey, accessToken) =>
      http.json(
        {
          endpoint: 'profile',
          method: 'GET',
          route: '/user/profile',
          auth: { apiKey, accessToken },
        },
        KiteProfileData,
      ),
    invalidateToken: async (apiKey, accessToken) => {
      // EF-A: api_key + access_token as query parameters (the official client also sends the
      // Authorization header). The core logs only the route, never this query.
      await http.json(
        {
          endpoint: 'sessionInvalidate',
          method: 'DELETE',
          route: '/session/token',
          query: new URLSearchParams({ api_key: apiKey, access_token: accessToken }),
          auth: { apiKey, accessToken },
        },
        z.unknown(),
      );
    },
  };
}

/** EF-A "Checksum formula": lower-case hex SHA-256 of api_key + request_token + api_secret. */
export async function kiteChecksum(
  apiKey: string,
  requestToken: string,
  apiSecret: string,
  cryptoImpl: Crypto = globalThis.crypto,
): Promise<string> {
  const digest = await cryptoImpl.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(apiKey + requestToken + apiSecret),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
