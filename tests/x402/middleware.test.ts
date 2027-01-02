import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createOracleApp, type OracleApp } from '../../src/app.js';
import type { AppConfig } from '../../src/types/index.js';

const NETWORK = 'eip155:84532';
const PAY_TO = '0x2222222222222222222222222222222222222222';
const PAID_ROUTE = '/v1/reputation/0x1111111111111111111111111111111111111111';

function productionConfig(facilitatorUrl: string, syncOnStart: boolean): AppConfig {
  return {
    port: 3402,
    nodeEnv: 'production',
    x402: { network: NETWORK, payTo: PAY_TO, facilitatorUrl, scheme: 'exact', syncOnStart },
    pricing: {
      reputationQuery: '0.001',
      reputationSummary: '0.0005',
      attestationQuery: '0.001',
      eventSubmit: '0',
    },
    db: { path: ':memory:' },
    server: { privateKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' },
    security: { maxEventsPerAgentPerHour: 100 },
  };
}

describe('x402 payment middleware', () => {
  let oracle: OracleApp | undefined;
  let facilitator: Server;
  let facilitatorUrl: string;
  let facilitatorUp: boolean;

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    facilitatorUp = true;
    facilitator = createServer((_req, res) => {
      res.statusCode = facilitatorUp ? 200 : 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(facilitatorUp
        ? { kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK }], extensions: [], signers: {} }
        : { error: 'down' }));
    });
    await new Promise<void>((resolve) => facilitator.listen(0, '127.0.0.1', resolve));
    facilitatorUrl = `http://127.0.0.1:${(facilitator.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    oracle?.close();
    oracle = undefined;
    await new Promise((resolve) => facilitator.close(resolve));
    vi.restoreAllMocks();
  });

  it('asks for payment on a paid route', async () => {
    oracle = createOracleApp(productionConfig(facilitatorUrl, true));
    const res = await request(oracle.app).get(PAID_ROUTE).expect(402);

    const required = JSON.parse(Buffer.from(String(res.headers['payment-required']), 'base64').toString('utf8'));
    expect(required.accepts).toHaveLength(1);
    expect(required.accepts[0]).toMatchObject({ scheme: 'exact', network: NETWORK, payTo: PAY_TO, amount: '1000' });
  });

  it('leaves free routes open', async () => {
    oracle = createOracleApp(productionConfig(facilitatorUrl, true));
    await request(oracle.app).get('/v1/events').expect(200);
    // Event submission costs 0, so it reaches validation instead of the paywall.
    await request(oracle.app).post('/v1/reputation/event').send({}).expect(400);
  });

  it('answers 503 when the supported kinds were never synced', async () => {
    oracle = createOracleApp(productionConfig(facilitatorUrl, false));
    const res = await request(oracle.app).get(PAID_ROUTE).expect(503);
    expect(res.body).toEqual({ error: 'Payment verification unavailable' });
  });

  it('answers 503 while the facilitator is down, then recovers', async () => {
    facilitatorUp = false;
    oracle = createOracleApp(productionConfig(facilitatorUrl, true));
    const res = await request(oracle.app).get(PAID_ROUTE).expect(503);
    expect(res.body).toEqual({ error: 'Payment verification unavailable' });

    facilitatorUp = true;
    await request(oracle.app).get(PAID_ROUTE).expect(402);
  });
});
