import type { AddonContext, AddonRouteLocation } from '@wealthfolio/addon-sdk';
import type { ComponentType } from 'react';
import { createFipeApi, type FipeApi, type Request } from './fipe/api';
import { describeValue } from './guards';
import { createSyncRunner, type RunOutcome, type SyncRunner } from './sync/runner';
import { createHostPort, type HostApi, type HostPort } from './wf/port';

export const ADDON_ID = 'fipe-vehicles';
export const ROUTE = `/addons/${ADDON_ID}`;

/** What the host passes to the page component: the current location, re-passed on each navigation. */
export interface PageProps {
  location: AddonRouteLocation;
}

/** The slice of the addon context the shell uses; narrow, so a test can fake it whole. */
export type ShellContext = Pick<AddonContext, 'router' | 'sidebar' | 'onDisable'> & {
  api: HostApi & { navigation: Pick<AddonContext['api']['navigation'], 'navigate'> };
};

/** What the shell builds from the context; a test injects its own. */
export interface ShellDeps {
  request: Request;
  host: HostPort;
  now: () => Date;
}

/** What the page needs: the runner, the two ports, the signal of the addon's life and the host navigation. */
export interface AddonHandles {
  runner: SyncRunner;
  host: HostPort;
  api: FipeApi;
  signal: AbortSignal;
  navigate: (route: string) => Promise<void>;
}

export interface AddonShell {
  handles: AddonHandles;
  /** The startup sync; it never rejects. */
  startup: Promise<RunOutcome>;
}

/**
 * Wires the addon to its host context: builds the runner over the host's
 * transport and API, registers the route and the sidebar entry, and starts
 * the startup sync detached. The host drops an addon whose enable() takes
 * more than 10 seconds, so nothing here waits for the network; disabling the
 * addon aborts the signal, and the runner writes nothing more from then on.
 */
export function startAddon(
  ctx: ShellContext,
  route: { component: ComponentType<PageProps> },
  overrides: Partial<ShellDeps> = {},
): AddonShell {
  const controller = new AbortController();
  const host = overrides.host ?? createHostPort(ctx.api);
  const api = createFipeApi(overrides.request ?? ((call) => ctx.api.network.request(call)));
  const runner = createSyncRunner({ api, host, now: overrides.now ?? (() => new Date()) });

  ctx.router.add({ id: ADDON_ID, path: ROUTE, component: route.component });
  // The sidebar is host chrome: the icon has to be one of the names the SDK ships, and `car` is among them.
  const sidebarItem = ctx.sidebar.addItem({ id: ADDON_ID, label: 'Veículos FIPE', icon: 'car', route: ROUTE, order: 100 });
  ctx.onDisable(() => {
    controller.abort();
    sidebarItem.remove();
  });

  const startup = runner.run({ kind: 'startup' }, controller.signal).catch((error: unknown) => {
    host.log.error(`FIPE sync: the startup check failed: ${describeValue(error)}`);
    return { status: 'aborted' } as RunOutcome;
  });

  return {
    handles: { runner, host, api, signal: controller.signal, navigate: (path) => ctx.api.navigation.navigate(path) },
    startup,
  };
}
