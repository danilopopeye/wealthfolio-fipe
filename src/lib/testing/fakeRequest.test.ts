import { describe, expect, it } from 'bun:test';
import { FakeRequest } from './fakeRequest';

const outcome = (promise: Promise<unknown>) => promise.then(() => 'resolved', (error: unknown) => error);

describe('FakeRequest', () => {
  it('records every call and answers them in script order', async () => {
    const request = new FakeRequest()
      .enqueueJson(200, { a: 1 })
      .enqueue({ status: 500, headers: {}, body: 'boom' });
    const first = await request.request({ url: 'https://a.test/1', method: 'GET' });
    const second = await request.request({ url: 'https://a.test/2' });
    expect(first).toEqual({ status: 200, headers: {}, body: '{"a":1}' });
    expect(second.status).toBe(500);
    expect(request.calls).toEqual([
      { url: 'https://a.test/1', method: 'GET' },
      { url: 'https://a.test/2' },
    ]);
    expect(request.urls).toEqual(['https://a.test/1', 'https://a.test/2']);
  });

  it('rejects with the scripted value', async () => {
    const request = new FakeRequest().enqueue({ rejects: { code: 'ADDON_HOST_NOT_APPROVED' } });
    expect(await outcome(request.request({ url: 'https://a.test' }))).toEqual({ code: 'ADDON_HOST_NOT_APPROVED' });
  });

  it('lets a function answer from the request', async () => {
    const request = new FakeRequest().enqueue((call) => ({ status: 200, headers: {}, body: call.url }));
    expect((await request.request({ url: 'https://a.test/echo' })).body).toBe('https://a.test/echo');
  });

  it('refuses an unscripted call instead of answering something plausible', async () => {
    const request = new FakeRequest();
    expect(await outcome(request.request({ url: 'https://a.test/unexpected' }))).toBeInstanceOf(Error);
    expect(request.urls).toEqual(['https://a.test/unexpected']);
  });
});
