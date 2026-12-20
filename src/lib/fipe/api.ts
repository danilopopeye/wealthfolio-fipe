import type { NetworkRequest, NetworkResponse } from '@wealthfolio/addon-sdk';
import type { ReferenceEntry, YearOption } from './rules';

export const FIPE_HOST = 'fipe.parallelum.com.br';
export const FIPE_API_BASE_URL = `https://${FIPE_HOST}/api/v2`;

/** The transport seam: the shape of ctx.api.network.request. */
export type Request = (request: NetworkRequest) => Promise<NetworkResponse>;

export type FipeApiErrorCode =
  | 'NETWORK_ERROR'
  | 'HTTP_5XX'
  | 'BAD_RESPONSE'
  | 'RATE_LIMITED'
  | 'FIPE_CODE_NOT_FOUND'
  | 'PRICE_NOT_FOUND'
  | 'BAD_REQUEST'
  | 'UNEXPECTED_STATUS'
  | 'HOST_NOT_APPROVED';

interface FipeApiErrorDetails {
  status?: number | null;
  rateLimitResetSecs?: number | null;
}

/** A FipeAPI call that produced no usable body. `code` tells the sync how to treat it. */
export class FipeApiError extends Error {
  readonly code: FipeApiErrorCode;
  /** HTTP status, or null when the request never got a response. */
  readonly status: number | null;
  /** Seconds until the rate limit ends, from x-ratelimit-reset of a 429; null when absent or unreadable. */
  readonly rateLimitResetSecs: number | null;

  constructor(code: FipeApiErrorCode, message: string, details: FipeApiErrorDetails = {}) {
    super(message);
    this.name = 'FipeApiError';
    this.code = code;
    this.status = details.status ?? null;
    this.rateLimitResetSecs = details.rateLimitResetSecs ?? null;
  }
}

export interface FipeApi {
  /** GET /references */
  getReferences(): Promise<ReferenceEntry[]>;
  /** GET /cars/{fipeCode}/years */
  getYears(fipeCode: string): Promise<YearOption[]>;
  /** GET /cars/{fipeCode}/years/{yearId}?reference={referenceCode}; validatePriceResponse checks the body. */
  getPrice(fipeCode: string, yearId: string, referenceCode: string): Promise<unknown>;
}

type Endpoint = 'references' | 'years' | 'price';

/** What a 404 means on each endpoint; /references is not supposed to miss at all. */
const NOT_FOUND_CODE: Record<Endpoint, FipeApiErrorCode> = {
  references: 'UNEXPECTED_STATUS',
  years: 'FIPE_CODE_NOT_FOUND',
  price: 'PRICE_NOT_FOUND',
};

/** The broker rejects with this code when the user has not approved the host. */
const HOST_NOT_APPROVED = 'ADDON_HOST_NOT_APPROVED';
const RATE_LIMIT_RESET_HEADER = 'x-ratelimit-reset';
const EXCERPT_LENGTH = 200;

const describeValue = (value: unknown): string =>
  value instanceof Error
    ? value.message
    : typeof value === 'string'
      ? value
      : (JSON.stringify(value) ?? String(value));

/** The error text the API sent, else an excerpt of the body. */
const describeBody = (body: string): string => {
  const text = body.trim();
  if (!text) return 'empty body';
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && 'error' in parsed && typeof parsed.error === 'string') {
      return parsed.error;
    }
  } catch {
    // Not JSON: the excerpt is all there is to show.
  }
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}...` : text;
};

const rateLimitResetSecs = (headers: Record<string, string>): number | null => {
  const raw = headers[RATE_LIMIT_RESET_HEADER];
  if (raw === undefined) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
};

const transportFailure = (error: unknown, url: string): FipeApiError => {
  const notApproved =
    typeof error === 'object' && error !== null && 'code' in error && error.code === HOST_NOT_APPROVED;
  return new FipeApiError(
    notApproved ? 'HOST_NOT_APPROVED' : 'NETWORK_ERROR',
    `GET ${url} failed: ${describeValue(error)}`,
  );
};

interface Reply {
  status: number;
  body: unknown;
}

/**
 * The FipeAPI over an injected transport. Every HTTP status comes back from
 * the transport as a response, so the adapter sorts them into the codes the
 * sync treats them with; only transport, limit, validation and host approval
 * failures reject, and those become NETWORK_ERROR or HOST_NOT_APPROVED.
 */
export function createFipeApi(request: Request): FipeApi {
  const send = async (endpoint: Endpoint, path: string): Promise<Reply> => {
    const url = `${FIPE_API_BASE_URL}${path}`;
    let response: NetworkResponse;
    try {
      response = await request({ url, method: 'GET' });
    } catch (error) {
      throw transportFailure(error, url);
    }
    const { status, headers, body } = response;
    const failed = (code: FipeApiErrorCode, what: string): FipeApiError =>
      new FipeApiError(code, `GET ${url} returned ${status}${what ? ` ${what}` : ''}: ${describeBody(body)}`, {
        status,
        rateLimitResetSecs: status === 429 ? rateLimitResetSecs(headers) : null,
      });
    if (status === 0) throw new FipeApiError('NETWORK_ERROR', `GET ${url} did not reach the host`, { status: 0 });
    if (status === 429) throw failed('RATE_LIMITED', 'and hit the rate limit');
    if (status >= 500) throw failed('HTTP_5XX', '');
    if (status === 400) throw failed('BAD_REQUEST', 'and refused the request as invalid');
    if (status === 404) throw failed(NOT_FOUND_CODE[endpoint], 'and found nothing');
    if (status < 200 || status >= 300) throw failed('UNEXPECTED_STATUS', 'which is not part of the flow');
    try {
      return { status, body: JSON.parse(body) as unknown };
    } catch {
      throw new FipeApiError(
        'BAD_RESPONSE',
        `GET ${url} returned ${status} with a body that is not JSON: ${describeBody(body)}`,
        { status },
      );
    }
  };
  const sendList = async (endpoint: Endpoint, path: string): Promise<unknown[]> => {
    const { status, body } = await send(endpoint, path);
    if (!Array.isArray(body)) {
      throw new FipeApiError(
        'BAD_RESPONSE',
        `GET ${FIPE_API_BASE_URL}${path} returned ${status} with a body that is not a list`,
        { status },
      );
    }
    return body;
  };
  const segment = encodeURIComponent;
  return {
    getReferences: async () => (await sendList('references', '/references')) as ReferenceEntry[],
    getYears: async (fipeCode) => (await sendList('years', `/cars/${segment(fipeCode)}/years`)) as YearOption[],
    getPrice: async (fipeCode, yearId, referenceCode) =>
      (await send('price', `/cars/${segment(fipeCode)}/years/${segment(yearId)}?reference=${segment(referenceCode)}`)).body,
  };
}
