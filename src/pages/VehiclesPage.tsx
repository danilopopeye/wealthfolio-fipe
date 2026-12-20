import { useEffect, useState, type ReactNode } from 'react';
import type { AlternativeAssetHolding } from '@wealthfolio/addon-sdk';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@wealthfolio/ui';
import type { AddonHandles } from '../lib/addonShell';
import { FIPE_HOST, FipeApiError } from '../lib/fipe/api';
import { normalizeFipeCode, resolveYearOptions, type YearResolution } from '../lib/fipe/rules';
import { formatDay, formatInstant, formatMonth } from '../lib/format';
import { describeValue } from '../lib/guards';
import { isBlocking, type SyncErrorCode, type SyncState, type VehicleConfig } from '../lib/sync/plan';
import type { RunOutcome } from '../lib/sync/runner';
import { useTranslations } from '../lib/translations';
import { modelYearLabel, unassociatedAssets } from '../lib/view';

/** What looking up the model year produced: the FIPE options, or why it failed. */
type Lookup = YearResolution | { kind: 'failed'; code: SyncErrorCode; message: string } | null;

const FIRST_MODEL_YEAR = 1900;
const LAST_MODEL_YEAR = 2100;
const SETTINGS_ADDONS_ROUTE = '/settings/addons';

/**
 * The addon's page: the state of every associated vehicle, the manual update,
 * and the association of a vehicle asset with its FIPE entry. It only reads
 * state and calls the runner; every decision stays in the plan.
 */
export function VehiclesPage({ handles }: { handles: AddonHandles }) {
  const { t, language } = useTranslations();
  const [configs, setConfigs] = useState<VehicleConfig[]>([]);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [assets, setAssets] = useState<AlternativeAssetHolding[]>([]);
  const [approvedHosts, setApprovedHosts] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [assetId, setAssetId] = useState('');
  const [fipeCode, setFipeCode] = useState('');
  const [modelYear, setModelYear] = useState('');
  const [lookup, setLookup] = useState<Lookup>(null);
  const [lookupCode, setLookupCode] = useState('');
  const [lookupYear, setLookupYear] = useState(0);
  const [choice, setChoice] = useState('');
  const [looking, setLooking] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = async (): Promise<void> => {
    try {
      const [nextConfigs, nextSync, nextAssets] = await Promise.all([
        handles.host.getVehicles(),
        handles.host.getSync(),
        handles.host.listVehicles(),
      ]);
      setConfigs(nextConfigs);
      setSync(nextSync);
      setAssets(nextAssets);
      setLoadError(null);
    } catch (error) {
      setLoadError(describeValue(error));
    }
  };

  useEffect(() => {
    // The handles live as long as the addon runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    void refresh();
    handles.host.getApprovedHosts().then(setApprovedHosts, () => setApprovedHosts(null));
  }, []);

  const when = (instant: string | null | undefined): string =>
    instant ? formatInstant(instant, language) : '';

  /** The page's own words for an error code; the code itself if the catalogue lacks it. */
  const errorText = (code: SyncErrorCode): string => {
    const key = `error.${code}`;
    const text = t(key, { host: FIPE_HOST });
    return text === key ? code : text;
  };

  const describeOutcome = (outcome: RunOutcome): string => {
    if (outcome.status === 'aborted') return t('outcome.aborted');
    if (outcome.status === 'ran') return t(outcome.result.ok ? 'outcome.ran' : 'outcome.failed');
    switch (outcome.reason) {
      case 'checked_recently':
        return t('outcome.checked_recently');
      case 'soft_retry_wait':
        return t('outcome.soft_retry_wait', { when: when(sync?.softRetryNotBefore) });
      case 'rate_limited':
        return t('outcome.rate_limited', { when: when(sync?.rateLimitUntil) });
      default:
        return t('outcome.nothing_to_do');
    }
  };

  const update = async (): Promise<void> => {
    setBusy(true);
    try {
      setNotice(describeOutcome(await handles.runner.run({ kind: 'manual' }, handles.signal)));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const findYear = async (): Promise<void> => {
    const code = normalizeFipeCode(fipeCode);
    const year = Number(modelYear);
    if (!code) {
      setFormError(t('associate.invalidCode'));
      return;
    }
    if (!Number.isInteger(year) || year < FIRST_MODEL_YEAR || year > LAST_MODEL_YEAR) {
      setFormError(t('associate.invalidYear'));
      return;
    }
    setFormError(null);
    setLookup(null);
    setChoice('');
    setLooking(true);
    try {
      const years = await handles.api.getYears(code);
      setLookupCode(code);
      setLookupYear(year);
      setLookup(resolveYearOptions(years, year));
    } catch (error) {
      setLookup({
        kind: 'failed',
        code: error instanceof FipeApiError ? error.code : 'NETWORK_ERROR',
        message: describeValue(error),
      });
    } finally {
      setLooking(false);
    }
  };

  /** The FIPE year the association will use: the single one found, or the one chosen among several. */
  const selectedChoice =
    lookup?.kind === 'resolved'
      ? lookup.choice
      : lookup?.kind === 'ambiguous'
        ? lookup.choices.find((candidate) => candidate.yearId === choice)
        : undefined;

  const confirmAssociation = async (): Promise<void> => {
    if (!selectedChoice || !assetId) return;
    setBusy(true);
    try {
      const config: VehicleConfig = {
        assetId,
        vehicleType: 'cars',
        fipeCode: lookupCode,
        yearId: selectedChoice.yearId,
        fuelLabel: selectedChoice.fuelLabel,
      };
      setNotice(describeOutcome(await handles.runner.associate(config, handles.signal)));
      setAssetId('');
      setFipeCode('');
      setModelYear('');
      setLookup(null);
      setChoice('');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const removeAssociation = async (config: VehicleConfig): Promise<void> => {
    setBusy(true);
    try {
      await handles.host.setVehicles(configs.filter((existing) => existing.assetId !== config.assetId));
      setNotice(t('vehicle.removeDone'));
      await refresh();
    } catch (error) {
      setLoadError(describeValue(error));
    } finally {
      setBusy(false);
    }
  };

  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const candidates = unassociatedAssets(assets, configs);
  const lastError = sync?.lastRunError ?? null;
  const hostNotApproved =
    lastError?.code === 'HOST_NOT_APPROVED' ||
    (approvedHosts !== null && !approvedHosts.includes(FIPE_HOST));

  const vehicleStatus = (config: VehicleConfig): ReactNode => {
    const entry = sync?.vehicles[config.assetId];
    if (entry?.lastError) {
      return (
        <Alert variant={isBlocking(entry.lastError.code) ? 'destructive' : 'warning'}>
          <AlertTitle>{errorText(entry.lastError.code)}</AlertTitle>
          {entry.lastError.message && <AlertDescription>{entry.lastError.message}</AlertDescription>}
        </Alert>
      );
    }
    if (entry?.skipped) {
      return t(`skipped.${entry.skipped.reason}`, {
        month: formatMonth(entry.skipped.referenceKey, language),
        date: formatDay(entry.skipped.quoteDate, language),
      });
    }
    if (entry?.lastSyncedAt) return t('vehicle.synced', { when: when(entry.lastSyncedAt) });
    return t('vehicle.pending');
  };

  return (
    <div className="space-y-6 p-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('intro')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {sync?.lastSuccessfulCheckAt
              ? t('check.last', { when: when(sync.lastSuccessfulCheckAt) })
              : t('check.never')}{' '}
            {t('check.automatic')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void update()} disabled={busy}>
              {busy ? t('action.updating') : t('action.update')}
            </Button>
            <Button variant="outline" onClick={() => void refresh()} disabled={busy}>
              {t('action.refresh')}
            </Button>
            {notice && <span className="text-sm text-muted-foreground">{notice}</span>}
          </div>
          {loadError && <p className="text-sm text-destructive">{loadError}</p>}
        </CardContent>
      </Card>

      {hostNotApproved && (
        <Alert variant="warning">
          <AlertTitle className="flex flex-wrap items-center justify-between gap-4">
            <span>{t('error.HOST_NOT_APPROVED', { host: FIPE_HOST })}</span>
            <Button variant="outline" size="sm" onClick={() => void handles.navigate(SETTINGS_ADDONS_ROUTE)}>
              {t('action.settings')}
            </Button>
          </AlertTitle>
        </Alert>
      )}

      {lastError && lastError.code !== 'HOST_NOT_APPROVED' && (
        <Alert variant={isBlocking(lastError.code) ? 'destructive' : 'warning'}>
          <AlertTitle>
            {t('runError')}: {errorText(lastError.code)}
          </AlertTitle>
          {lastError.message && <AlertDescription>{lastError.message}</AlertDescription>}
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('vehicle.title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {configs.length === 0 && <p className="text-sm text-muted-foreground">{t('outcome.nothing_to_do')}</p>}
          {configs.map((config) => {
            const asset = assetsById.get(config.assetId);
            return (
              <div key={config.assetId} className="space-y-2 rounded-lg border p-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="font-medium">{asset?.name ?? config.assetId}</p>
                    {!asset && <p className="text-sm text-destructive">{t('vehicle.missingAsset')}</p>}
                    <Badge variant="outline">
                      {config.fipeCode} · {modelYearLabel(config.yearId, config.fuelLabel)}
                    </Badge>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void removeAssociation(config)}
                    disabled={busy}
                  >
                    {t('action.remove')}
                  </Button>
                </div>
                <div className="text-sm">{vehicleStatus(config)}</div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('associate.title')}</CardTitle>
          <CardDescription>{t('associate.hint')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('associate.none')}</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label>{t('associate.asset')}</Label>
                <Select
                  items={candidates.map((asset) => ({ value: asset.id, label: asset.name }))}
                  value={assetId}
                  onValueChange={(value) => setAssetId(value ?? '')}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t('associate.asset')} />
                  </SelectTrigger>
                  <SelectContent>
                    {candidates.map((asset) => (
                      <SelectItem key={asset.id} value={asset.id}>
                        {asset.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="fipe-code">{t('associate.fipeCode')}</Label>
                <Input
                  id="fipe-code"
                  value={fipeCode}
                  onChange={(event) => setFipeCode(event.target.value)}
                  placeholder="004278-1"
                />
                <p className="text-xs text-muted-foreground">{t('associate.fipeCodeHelp')}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="model-year">{t('associate.modelYear')}</Label>
                <Input
                  id="model-year"
                  inputMode="numeric"
                  value={modelYear}
                  onChange={(event) => setModelYear(event.target.value)}
                  placeholder="2014"
                />
                <p className="text-xs text-muted-foreground">{t('associate.modelYearHelp')}</p>
              </div>
            </div>
          )}

          {candidates.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => void findYear()}
                  disabled={busy || looking || !assetId}
                >
                  {looking ? t('action.finding') : t('action.find')}
                </Button>
                {formError && <span className="text-sm text-destructive">{formError}</span>}
              </div>

              {lookup?.kind === 'resolved' && (
                <p className="text-sm">{t('associate.found', { label: modelYearLabel(lookup.choice.yearId, lookup.choice.fuelLabel) })}</p>
              )}

              {lookup?.kind === 'ambiguous' && (
                <div className="space-y-2">
                  <p className="text-sm">{t('associate.chooseFuel', { year: lookupYear })}</p>
                  <RadioGroup value={choice} onValueChange={setChoice}>
                    {lookup.choices.map((candidate) => (
                      <div key={candidate.yearId} className="flex items-center gap-2">
                        <RadioGroupItem value={candidate.yearId} id={`year-${candidate.yearId}`} />
                        <Label htmlFor={`year-${candidate.yearId}`}>
                          {modelYearLabel(candidate.yearId, candidate.fuelLabel)}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                </div>
              )}

              {lookup?.kind === 'not_found' && (
                <p className="text-sm text-destructive">
                  {t('associate.notFound', { year: lookupYear, years: lookup.availableYears.join(', ') })}
                </p>
              )}

              {lookup?.kind === 'failed' && (
                <Alert variant={isBlocking(lookup.code) ? 'destructive' : 'warning'}>
                  <AlertTitle>{errorText(lookup.code)}</AlertTitle>
                  <AlertDescription>{lookup.message}</AlertDescription>
                </Alert>
              )}

              <Button onClick={() => void confirmAssociation()} disabled={busy || !selectedChoice}>
                {t('action.associate')}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('notes.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t('notes.manual')}</p>
        </CardContent>
      </Card>
    </div>
  );
}
