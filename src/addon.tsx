import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AddonContext, AddonEnableFunction } from '@wealthfolio/addon-sdk';
import { STARTUP_KEY, runBackgroundTask } from './lib/backgroundTask';
import { PocPage } from './pages';

const ADDON_ID = 'fipe-vehicles';
const ROUTE = `/addons/${ADDON_ID}`;

// The host owns the single React root per addon and mounts the route `component`
// itself, with no access to the addon context: capture it at enable time so the
// route can hand it down. (Do NOT call createRoot yourself.)
let addonCtx: AddonContext | undefined;
let addonSignal: AbortSignal | undefined;

const AddonRoute = () => (
  <QueryClientProvider client={addonCtx!.api.query.getClient() as QueryClient}>
    <PocPage ctx={addonCtx!} signal={addonSignal!} />
  </QueryClientProvider>
);

const enable: AddonEnableFunction = (ctx) => {
  const controller = new AbortController();
  addonCtx = ctx;
  addonSignal = controller.signal;

  // Pinned addon: the manifest declares no `contributes`, so the route and the
  // sidebar entry are registered here and enable() runs on every app start.
  ctx.router.add({ id: ADDON_ID, path: ROUTE, component: AddonRoute });
  const sidebarItem = ctx.sidebar.addItem({ id: ADDON_ID, label: 'Veículos FIPE', route: ROUTE, order: 100 });

  // The host drops the addon when enable() does not resolve within 10 seconds,
  // so the slow part runs detached and re-checks the abort signal before writing.
  void runBackgroundTask(ctx, controller.signal, STARTUP_KEY, 2000)
    .then((result) => ctx.api.logger.info(`[${ADDON_ID}] startup task: ${result}`))
    .catch((error: unknown) => ctx.api.logger.error(`[${ADDON_ID}] startup task failed: ${String(error)}`));

  ctx.onDisable(() => {
    controller.abort();
    sidebarItem.remove();
    addonCtx = undefined;
    addonSignal = undefined;
  });
};

export default enable;
