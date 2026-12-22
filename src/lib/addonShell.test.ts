import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddonRouteLocation, RouteConfig, SidebarItemConfig } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'vitest';
import { FakeHostApi } from './testing/fakeHostApi';
import { FakeRequest } from './testing/fakeRequest';
import { createHostPort } from './wf/port';
import { EMPTY_SYNC_STATE, type VehicleConfig } from './sync/plan';
import { ADDON_ID, ROUTE, startAddon, type PageProps, type ShellContext } from './addonShell';

const SAMPLES = join(import.meta.dirname, '..', '..', 'docs', 'samples', 'fipe');
const sample = (name: string) => readFileSync(join(SAMPLES, name), 'utf8');

const NOW = Date.parse('2026-12-20T15:00:00Z');
const REFERENCES_URL = 'https://fipe.parallelum.com.br/api/v2/references';
const CORSA_PRICE_URL = 'https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1?reference=340';

const corsa: VehicleConfig = {
  assetId: 'asset-1',
  vehicleType: 'cars',
  fipeCode: '004278-1',
  yearId: '2006-1',
  fuelLabel: 'Gasolina',
};

function Page(_props: PageProps) {
  return null;
}

/** The slice of the addon context the shell uses, with every call recorded. */
function fakeContext() {
  const host = new FakeHostApi();
  const request = new FakeRequest();
  const routes: RouteConfig[] = [];
  const items: SidebarItemConfig[] = [];
  const removed: string[] = [];
  const disableCallbacks: Array<() => void> = [];
  const navigations: string[] = [];
  const ctx: ShellContext = {
    router: { add: (route) => void routes.push(route) },
    sidebar: {
      addItem: (config) => {
        items.push(config);
        return { remove: () => void removed.push(config.id) };
      },
    },
    onDisable: (callback) => void disableCallbacks.push(callback),
    api: Object.assign(host, {
      network: { ...host.network, request: request.request },
      navigation: { navigate: async (path: string) => void navigations.push(path) },
    }),
  };
  const configure = () => {
    host.stored.set('vehicles', JSON.stringify([corsa]));
    host.stored.set('sync', JSON.stringify(EMPTY_SYNC_STATE));
    host.assets = [
      {
        id: 'asset-1',
        kind: 'vehicle',
        name: 'Corsa',
        symbol: 'CORSA',
        currency: 'BRL',
        marketValue: '15000',
        purchaseDate: '2026-12-01', // bought on the first day of the selected month: no earlier month to fill
        valuationDate: '2026-12-01',
      },
    ];
  };
  return { ctx, host, request, routes, items, removed, disableCallbacks, navigations, configure };
}

/** The test's own transport, host and clock, in the shape the shell accepts. */
const injected = (f: ReturnType<typeof fakeContext>) => ({
  request: f.request.request,
  host: createHostPort(f.host),
  now: () => new Date(NOW),
});

const until = async (condition: () => boolean): Promise<void> => {
  for (let i = 0; i < 500 && !condition(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};

describe('startAddon', () => {
  it('registers the route and the sidebar entry, with the car icon the host draws', () => {
    const f = fakeContext();
    startAddon(f.ctx, { component: Page }, injected(f));

    expect(f.routes).toEqual([{ id: ADDON_ID, path: ROUTE, component: Page }]);
    expect(f.items).toEqual([{ id: ADDON_ID, label: 'Veículos FIPE', icon: 'car', route: ROUTE, order: 100 }]);
  });

  it('returns before any network call, and the startup sync runs afterwards', async () => {
    const f = fakeContext();
    f.configure();
    f.request.enqueue({ status: 200, headers: {}, body: sample('references.json') }).enqueue({
      status: 200,
      headers: {},
      body: sample('cars-004278-1-years-2006-1.json'),
    });

    const shell = startAddon(f.ctx, { component: Page }, injected(f));
    expect(f.request.calls).toEqual([]);

    expect(await shell.startup).toMatchObject({ status: 'ran', result: { ok: true } });
    expect(f.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL]);
    expect(f.host.quoteUpdates).toHaveLength(1);
  });

  it('takes the transport and the host from the context when nothing is injected', async () => {
    const f = fakeContext();
    f.configure();
    f.request.enqueue({ status: 200, headers: {}, body: sample('references.json') }).enqueue({
      status: 200,
      headers: {},
      body: sample('cars-004278-1-years-2006-1.json'),
    });

    const shell = startAddon(f.ctx, { component: Page });

    expect((await shell.startup).status).toBe('ran');
    expect(f.request.urls).toEqual([REFERENCES_URL, CORSA_PRICE_URL]);
    expect(f.host.quoteUpdates).toHaveLength(1);
    expect(shell.handles.signal.aborted).toBe(false);
  });

  it('stops the sync and removes the sidebar entry when the addon is disabled', async () => {
    const f = fakeContext();
    f.configure();
    const syncBefore = f.host.stored.get('sync');
    f.request.enqueue({ status: 200, headers: {}, body: sample('references.json') });
    let release = (): void => {};
    f.request.enqueue(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, headers: {}, body: sample('cars-004278-1-years-2006-1.json') });
        }),
    );
    const shell = startAddon(f.ctx, { component: Page }, injected(f));
    await until(() => f.request.calls.length === 2);

    expect(f.disableCallbacks).toHaveLength(1);
    f.disableCallbacks[0]();
    release();

    expect(shell.handles.signal.aborted).toBe(true);
    expect(f.removed).toEqual([ADDON_ID]);
    expect(await shell.startup).toEqual({ status: 'aborted' });
    expect(f.host.quoteUpdates).toEqual([]);
    expect(f.host.stored.get('sync')).toBe(syncBefore);
  });

  it('navigates through the host', async () => {
    const f = fakeContext();
    const shell = startAddon(f.ctx, { component: Page }, injected(f));

    await shell.handles.navigate('/settings/addons');

    expect(f.navigations).toEqual(['/settings/addons']);
  });
});
