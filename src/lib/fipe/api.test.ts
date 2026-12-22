import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeRequest } from '../testing/fakeRequest';
import { FIPE_API_BASE_URL, FipeApiError, type FipeApi, createFipeApi } from './api';

const SAMPLES = join(import.meta.dirname, '..', '..', '..', 'docs', 'samples', 'fipe');
const sample = (name: string) => readFileSync(join(SAMPLES, name), 'utf8');

/** The error a failed call left behind; a call that succeeds fails the test instead. */
const failure = async (promise: Promise<unknown>): Promise<FipeApiError> => {
  try {
    await promise;
  } catch (error) {
    return error as FipeApiError;
  }
  throw new Error('expected the call to fail');
};

const corsa = (api: FipeApi, method: 'getReferences' | 'getYears' | 'getPrice'): Promise<unknown> =>
  method === 'getReferences'
    ? api.getReferences()
    : method === 'getYears'
      ? api.getYears('004278-1')
      : api.getPrice('004278-1', '2006-1', '340');

describe('createFipeApi', () => {
  it('reads /references and parses the entries', async () => {
    const request = new FakeRequest().enqueue({ status: 200, headers: {}, body: sample('references.json') });
    const references = await createFipeApi(request.request).getReferences();
    expect(references[0]).toEqual({ code: '340', month: 'dezembro/2026' });
    expect(references).toHaveLength(312);
    expect(request.calls).toEqual([{ url: `${FIPE_API_BASE_URL}/references`, method: 'GET' }]);
  });

  it('reads the years of a FIPE code', async () => {
    const request = new FakeRequest().enqueue({ status: 200, headers: {}, body: sample('cars-004278-1-years.json') });
    const years = await createFipeApi(request.request).getYears('004278-1');
    expect(years).toEqual([
      { code: '2005-1', name: '2005 Gasolina' },
      { code: '2006-1', name: '2006 Gasolina' },
    ]);
    expect(request.urls).toEqual([`${FIPE_API_BASE_URL}/cars/004278-1/years`]);
  });

  it('asks the price for an explicit reference', async () => {
    const request = new FakeRequest().enqueue({
      status: 200,
      headers: {},
      body: sample('cars-004278-1-years-2006-1-reference-339.json'),
    });
    const body = await createFipeApi(request.request).getPrice('004278-1', '2006-1', '339');
    expect(request.urls).toEqual([`${FIPE_API_BASE_URL}/cars/004278-1/years/2006-1?reference=339`]);
    expect(body).toMatchObject({ price: 'R$ 17.322,00', referenceMonth: 'novembro de 2026' });
  });

  it('encodes path segments and the reference', async () => {
    const request = new FakeRequest().enqueueJson(200, {});
    await createFipeApi(request.request).getPrice('../x', '2006 1', '3&4');
    expect(request.urls).toEqual([`${FIPE_API_BASE_URL}/cars/..%2Fx/years/2006%201?reference=3%264`]);
  });

  it('maps every HTTP status to the code the sync treats it with', async () => {
    const cases = [
      { method: 'getPrice', status: 400, body: sample('error-400-invalid-reference.json'), code: 'BAD_REQUEST' },
      { method: 'getReferences', status: 401, body: sample('error-401-invalid-token.json'), code: 'UNEXPECTED_STATUS' },
      { method: 'getYears', status: 404, body: sample('error-404-year-not-found.json'), code: 'FIPE_CODE_NOT_FOUND' },
      { method: 'getPrice', status: 404, body: sample('error-404-fuel-not-found.json'), code: 'PRICE_NOT_FOUND' },
      { method: 'getReferences', status: 404, body: sample('error-404-route-not-found.json'), code: 'UNEXPECTED_STATUS' },
      { method: 'getPrice', status: 500, body: 'oops', code: 'HTTP_5XX' },
      { method: 'getPrice', status: 302, body: '', code: 'UNEXPECTED_STATUS' },
    ] as const;
    for (const testCase of cases) {
      const request = new FakeRequest().enqueue({ status: testCase.status, headers: {}, body: testCase.body });
      const error = await failure(corsa(createFipeApi(request.request), testCase.method));
      expect(error).toBeInstanceOf(FipeApiError);
      expect(error.code).toBe(testCase.code);
      expect(error.status).toBe(testCase.status);
      expect(error.message).toContain(String(testCase.status));
    }
  });

  it('quotes the error text of the API in the message', async () => {
    const request = new FakeRequest().enqueue({
      status: 404,
      headers: {},
      body: sample('error-404-code-not-found.json'),
    });
    const error = await failure(createFipeApi(request.request).getYears('004278-9'));
    expect(error.message).toContain('recurso não encontrado para a referência informada');
  });

  it('reads the rate limit reset of a 429, and defaults to none', async () => {
    const limitOf = async (headers: Record<string, string>) => {
      const request = new FakeRequest().enqueue({ status: 429, headers, body: '' });
      return failure(createFipeApi(request.request).getPrice('004278-1', '2006-1', '340'));
    };
    const limited = await limitOf({ 'x-ratelimit-reset': '86400' });
    expect(limited.code).toBe('RATE_LIMITED');
    expect(limited.rateLimitResetSecs).toBe(86400);
    expect((await limitOf({})).rateLimitResetSecs).toBeNull();
    expect((await limitOf({ 'x-ratelimit-reset': 'soon' })).rateLimitResetSecs).toBeNull();
  });

  it('is a retryable bad response when a 2xx body is not the JSON expected', async () => {
    const html = new FakeRequest().enqueue({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: sample('../fipe-official/error-404-html-post-with-empty-form.html'),
    });
    expect((await failure(createFipeApi(html.request).getPrice('004278-1', '2006-1', '340'))).code).toBe('BAD_RESPONSE');
    const object = new FakeRequest().enqueueJson(200, { error: 'not a list' });
    expect((await failure(createFipeApi(object.request).getReferences())).code).toBe('BAD_RESPONSE');
  });

  it('tells a host the user has not approved from a transport failure', async () => {
    const notApproved = new FakeRequest().enqueue({
      rejects: { code: 'ADDON_HOST_NOT_APPROVED', message: 'fipe.parallelum.com.br is not approved' },
    });
    const refused = await failure(createFipeApi(notApproved.request).getReferences());
    expect(refused.code).toBe('HOST_NOT_APPROVED');
    expect(refused.status).toBeNull();

    const timeout = new FakeRequest().enqueue({ rejects: new Error('request timed out') });
    const network = await failure(createFipeApi(timeout.request).getReferences());
    expect(network.code).toBe('NETWORK_ERROR');
    expect(network.message).toContain('request timed out');

    const unreachable = new FakeRequest().enqueue({ status: 0, headers: {}, body: '' });
    expect((await failure(createFipeApi(unreachable.request).getReferences())).code).toBe('NETWORK_ERROR');
  });
});
