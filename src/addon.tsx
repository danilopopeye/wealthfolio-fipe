import type { AddonContext, AddonEnableFunction } from '@wealthfolio/addon-sdk';
import { registerTranslations } from '@wealthfolio/addon-sdk';
import { startAddon, type AddonHandles, type PageProps } from './lib/addonShell';
import { TRANSLATIONS } from './lib/translations';
import { VehiclesPage } from './pages';

// The host owns the single React root per addon and mounts the route component
// itself, with no access to the addon context: the shell captures what the page
// needs at enable time. (Do NOT call createRoot yourself.)
let handles: AddonHandles | undefined;

function AddonRoute(_props: PageProps) {
  return <VehiclesPage handles={handles!} />;
}

// Pinned addon: the manifest declares no `contributes`, so the route and the
// sidebar entry are registered here and enable() runs on every app start. It
// only wires the shell; the startup sync runs detached from it.
const enable: AddonEnableFunction = (ctx: AddonContext) => {
  registerTranslations(TRANSLATIONS);
  handles = startAddon(ctx, { component: AddonRoute }).handles;
};

export default enable;
