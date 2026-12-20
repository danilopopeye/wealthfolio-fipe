import type { NetworkRequest, NetworkResponse } from '@wealthfolio/addon-sdk';

/** What a scripted call does: answer, reject, or decide from the request. */
export type ScriptedCall =
  | NetworkResponse
  | { rejects: unknown }
  | ((request: NetworkRequest) => NetworkResponse | Promise<NetworkResponse>);

/**
 * A scripted stand-in for ctx.api.network.request for tests. Every call is
 * recorded and answered by the next scripted call; a call without a script
 * rejects, so a test can never pass on an answer nobody wrote down.
 */
export class FakeRequest {
  readonly calls: NetworkRequest[] = [];

  private readonly script: ScriptedCall[] = [];

  /** Scripts the answers of the next calls, in order. */
  enqueue(...calls: ScriptedCall[]): this {
    this.script.push(...calls);
    return this;
  }

  /** Scripts a JSON answer. */
  enqueueJson(status: number, body: unknown, headers: Record<string, string> = {}): this {
    return this.enqueue({ status, headers, body: JSON.stringify(body) });
  }

  get urls(): string[] {
    return this.calls.map((call) => call.url);
  }

  request = (request: NetworkRequest): Promise<NetworkResponse> => {
    this.calls.push(request);
    const next = this.script.shift();
    if (!next) {
      return Promise.reject(
        new Error(`FakeRequest: no scripted answer for ${request.method ?? 'GET'} ${request.url}`),
      );
    }
    if (typeof next === 'function') return Promise.resolve(next(request));
    if ('rejects' in next) return Promise.reject(next.rejects);
    return Promise.resolve(next);
  };
}
