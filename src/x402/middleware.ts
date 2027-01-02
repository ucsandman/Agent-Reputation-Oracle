import { paymentMiddlewareFromHTTPServer } from '@x402/express';
import {
  HTTPFacilitatorClient,
  prepareHttpServer,
  x402HTTPResourceServer,
  x402ResourceServer,
} from '@x402/core/server';
import type { HTTPProcessResult, RoutesConfig } from '@x402/core/server';
import { registerExactEvmScheme } from '@x402/evm/exact/server';
import type { AppConfig } from '../types/index.js';
import { createPricingConfig } from './pricing.js';
import type { Network } from '@x402/core/types';

type ProcessArgs = Parameters<x402HTTPResourceServer['processHTTPRequest']>;

/**
 * The x402 middleware answers facilitator failures itself, with 500 or 502.
 * Turn them into the 503 that paid routes are documented to return. A failed
 * facilitator sync is retried on the next paid request.
 */
class OracleHttpServer extends x402HTTPResourceServer {
  private readonly ready: () => Promise<void>;

  constructor(server: x402ResourceServer, routes: RoutesConfig, syncOnStart: boolean) {
    super(server, routes);
    this.ready = prepareHttpServer(this, undefined, syncOnStart).init;
  }

  override async processHTTPRequest(...args: ProcessArgs): Promise<HTTPProcessResult> {
    try {
      await this.ready();
      return await super.processHTTPRequest(...args);
    } catch (err: unknown) {
      console.error('x402 facilitator error:', err instanceof Error ? err.message : err);
      return {
        type: 'payment-error',
        response: {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
          body: { error: 'Payment verification unavailable' },
        },
      };
    }
  }
}

export function createPaymentMiddleware(config: AppConfig) {
  const pricing = createPricingConfig(config);
  const network = config.x402.network as Network;

  const facilitatorClient = new HTTPFacilitatorClient({
    url: config.x402.facilitatorUrl,
  });

  const server = new x402ResourceServer(facilitatorClient);
  registerExactEvmScheme(server);

  // Route config: more specific routes FIRST (x402 matches in order).
  // Keep legacy unversioned routes during the /v1 transition.
  const routes = {
    'GET /v1/reputation/*/summary': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.reputationSummary,
        maxTimeoutSeconds: 60,
      },
      description: 'Lightweight reputation summary',
      mimeType: 'application/json',
    },
    'GET /v1/reputation/*/attestations': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.attestationQuery,
        maxTimeoutSeconds: 60,
      },
      description: 'Paginated event history',
      mimeType: 'application/json',
    },
    'GET /v1/reputation/*': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.reputationQuery,
        maxTimeoutSeconds: 60,
      },
      description: 'Full reputation vector with signed receipt',
      mimeType: 'application/json',
    },
    'POST /v1/reputation/event': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.eventSubmit,
        maxTimeoutSeconds: 60,
      },
      description: 'Submit signed reputation event',
      mimeType: 'application/json',
    },
    'GET /reputation/*/summary': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.reputationSummary,
        maxTimeoutSeconds: 60,
      },
      description: 'Lightweight reputation summary',
      mimeType: 'application/json',
    },
    'GET /reputation/*/attestations': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.attestationQuery,
        maxTimeoutSeconds: 60,
      },
      description: 'Paginated event history',
      mimeType: 'application/json',
    },
    'GET /reputation/*': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.reputationQuery,
        maxTimeoutSeconds: 60,
      },
      description: 'Full reputation vector with signed receipt',
      mimeType: 'application/json',
    },
    'POST /reputation/event': {
      accepts: {
        scheme: config.x402.scheme,
        network,
        payTo: config.x402.payTo,
        price: pricing.eventSubmit,
        maxTimeoutSeconds: 60,
      },
      description: 'Submit signed reputation event',
      mimeType: 'application/json',
    },
  };

  // Free writes (price 0) bootstrap the data flywheel: drop the submit routes so x402 never gates them.
  if (Number(config.pricing.eventSubmit) === 0) {
    delete (routes as Record<string, unknown>)['POST /v1/reputation/event'];
    delete (routes as Record<string, unknown>)['POST /reputation/event'];
  }

  // OracleHttpServer owns the facilitator sync, so the middleware must not start its own.
  const httpServer = new OracleHttpServer(server, routes, config.x402.syncOnStart);
  const mw = paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false);
  // Anything else the middleware throws must fail the request, not the process.
  return ((req, res, next) => {
    Promise.resolve(mw(req, res, next)).catch((err: unknown) => {
      console.error('x402 middleware error:', err instanceof Error ? err.message : err);
      if (!res.headersSent) res.status(503).json({ error: 'Payment verification unavailable' });
    });
  }) as typeof mw;
}
