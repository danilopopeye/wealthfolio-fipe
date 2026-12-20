import type { AddonTranslationApi, AddonTranslationBundle, AddonTranslationResources } from '@wealthfolio/addon-sdk';
import { useAddonTranslation } from '@wealthfolio/addon-sdk';
import { useMemo } from 'react';
import { isRecord } from './guards';

/** The language of the bundled catalogue, used when the host runtime is not there (tests, previews). */
export const BUNDLED_LANGUAGE = 'pt';

const en: AddonTranslationBundle = {
  title: 'Veículos FIPE',
  intro: 'Monthly FIPE table valuation of each vehicle, recorded in the quote history of its asset.',
  check: {
    last: 'Last completed check: {{when}}',
    never: 'No check has been completed yet.',
    automatic: 'Automatic checks run when Wealthfolio opens, at most once every 24 hours.',
  },
  action: {
    update: 'Update now',
    updating: 'Updating…',
    refresh: 'Reload',
    remove: 'Remove association',
    settings: 'Open Settings → Addons',
    find: 'Find the year',
    finding: 'Looking up…',
    associate: 'Associate and sync',
  },
  outcome: {
    ran: 'Check finished.',
    failed: 'The check failed; the reason is shown above.',
    aborted: 'The addon was disabled during the check.',
    checked_recently: 'The last check was less than 24 hours ago.',
    soft_retry_wait: 'A previous attempt failed; the next automatic check is at {{when}}.',
    rate_limited: "The FIPE API's request limit was reached; the next attempt is at {{when}}.",
    nothing_to_do: 'No vehicle is associated yet.',
  },
  host: {
    notApproved: 'The FIPE API host ({{host}}) is not approved yet, so no price can be read.',
  },
  runError: 'Error of the last check',
  vehicle: {
    title: 'Associated vehicles',
    missingAsset: 'The asset is no longer among the alternative assets',
    synced: 'Updated {{when}}',
    pending: 'Not synced yet',
    removeDone: 'Association removed.',
  },
  associate: {
    title: 'Associate a vehicle',
    hint: 'Create the vehicle first in Wealthfolio as an alternative asset of kind vehicle, in BRL, ideally with its purchase date.',
    asset: 'Vehicle',
    fipeCode: 'FIPE code',
    fipeCodeHelp: 'Look it up on veiculos.fipe.org.br.',
    modelYear: 'Model year',
    modelYearHelp: 'Use 32000 for a zero km vehicle.',
    invalidCode: 'A FIPE code has six digits, a dash and one digit, like 004278-1.',
    invalidYear: 'Enter the model year as a number.',
    notFound: 'The FIPE table has no year {{year}} for this code. Available years: {{years}}.',
    chooseFuel: 'More than one FIPE year matches {{year}}. Choose the fuel:',
    none: 'Every vehicle asset is already associated, or none exists yet.',
    found: 'Found: {{label}}',
  },
  error: {
    ASSET_MISSING: 'The asset is no longer among the alternative assets.',
    ASSET_NOT_VEHICLE: 'The asset is not of kind vehicle.',
    ASSET_NOT_BRL: 'The asset is not in BRL.',
    MISSING_PURCHASE_DATE: 'The asset has no purchase date. Fill it in on the asset details page; nothing is recorded without it.',
    FIPE_CODE_NOT_FOUND: 'FIPE code not found.',
    PRICE_NOT_FOUND: 'No price for this code, year and fuel.',
    IDENTITY_MISMATCH: 'The FIPE API answered about another vehicle. Associate the vehicle again.',
    BAD_REQUEST: 'The FIPE API refused the request.',
    UNEXPECTED_STATUS: 'The FIPE API answered with a status outside the expected flow.',
    HOST_NOT_APPROVED: 'The host {{host}} is not approved yet. Approve it under Settings → Addons.',
    REFERENCES_UNREADABLE: 'The FIPE reference list came back empty or unreadable.',
    NETWORK_ERROR: 'Network failure. Retried automatically in a few minutes.',
    BAD_RESPONSE: 'The FIPE API returned an invalid response. Retried automatically in a few minutes.',
    HTTP_5XX: 'The FIPE API is having trouble. Retried automatically in a few minutes.',
    REFERENCE_MISMATCH: 'The price came for another month than the selected reference, probably a cache lag. Retried automatically soon.',
    HOST_API_ERROR: 'Wealthfolio failed to answer. Retried automatically in a few minutes.',
    RATE_LIMITED: 'The FIPE API request limit was reached. The next attempt waits for the limit.',
  },
  skipped: {
    MANUAL_QUOTE_PRESERVED:
      '{{month}} was not recorded: a valuation of yours is already dated {{date}}, and it stays as the current value. Update to re-evaluate.',
    QUOTE_DATE_COLLISION:
      '{{month}} was not recorded: a FIPE quote of another month is already dated {{date}}. Update to re-evaluate.',
  },
  notes: {
    title: 'How valuations work',
    manual:
      'FIPE quotes are recorded as manual valuations in the asset history, one per reference month, dated on the first day of the month or on the purchase date when it is later. The current value is the latest quote: a valuation of yours dated after the first day holds until the next FIPE quote. A valuation of yours dated exactly on a FIPE quote date is preserved and the month gets no FIPE quote; press Update to re-evaluate. No quote is ever dated before the purchase.',
  },
};

const pt: AddonTranslationBundle = {
  title: 'Veículos FIPE',
  intro: 'Avaliação mensal pela Tabela FIPE de cada veículo, registrada no histórico de cotações do ativo.',
  check: {
    last: 'Última verificação concluída: {{when}}',
    never: 'Nenhuma verificação concluída ainda.',
    automatic: 'Verificações automáticas acontecem quando o Wealthfolio abre, no máximo uma vez a cada 24 horas.',
  },
  action: {
    update: 'Atualizar agora',
    updating: 'Atualizando…',
    refresh: 'Recarregar',
    remove: 'Remover associação',
    settings: 'Abrir Configurações → Addons',
    find: 'Procurar ano',
    finding: 'Procurando…',
    associate: 'Associar e sincronizar',
  },
  outcome: {
    ran: 'Verificação concluída.',
    failed: 'A verificação falhou; o motivo está acima.',
    aborted: 'O addon foi desativado durante a verificação.',
    checked_recently: 'A última verificação foi há menos de 24 horas.',
    soft_retry_wait: 'Uma tentativa anterior falhou; a próxima verificação automática é {{when}}.',
    rate_limited: 'O limite de requisições da FIPE foi atingido; a próxima tentativa é {{when}}.',
    nothing_to_do: 'Nenhum veículo associado ainda.',
  },
  host: {
    notApproved: 'O host da FIPE ({{host}}) ainda não foi aprovado, então nenhum preço pode ser lido.',
  },
  runError: 'Erro da última verificação',
  vehicle: {
    title: 'Veículos associados',
    missingAsset: 'O ativo não está mais entre os ativos alternativos',
    synced: 'Atualizado em {{when}}',
    pending: 'Ainda não sincronizado',
    removeDone: 'Associação removida.',
  },
  associate: {
    title: 'Associar um veículo',
    hint: 'Cadastre o veículo primeiro no Wealthfolio como ativo alternativo do tipo veículo, em BRL, de preferência com a data de compra.',
    asset: 'Veículo',
    fipeCode: 'Código FIPE',
    fipeCodeHelp: 'Consulte em veiculos.fipe.org.br.',
    modelYear: 'Ano-modelo',
    modelYearHelp: 'Use 32000 para veículo zero km.',
    invalidCode: 'Um código FIPE tem seis dígitos, um traço e um dígito, como 004278-1.',
    invalidYear: 'Informe o ano-modelo como número.',
    notFound: 'A Tabela FIPE não tem o ano {{year}} para esse código. Anos disponíveis: {{years}}.',
    chooseFuel: 'Mais de um ano FIPE corresponde a {{year}}. Escolha o combustível:',
    none: 'Todos os ativos de veículo já estão associados, ou nenhum existe ainda.',
    found: 'Encontrado: {{label}}',
  },
  error: {
    ASSET_MISSING: 'O ativo não existe mais entre os ativos alternativos.',
    ASSET_NOT_VEHICLE: 'O ativo não é do tipo veículo.',
    ASSET_NOT_BRL: 'O ativo não está em BRL.',
    MISSING_PURCHASE_DATE: 'O ativo não tem data de compra. Preencha na página de detalhes do ativo; nada é gravado sem ela.',
    FIPE_CODE_NOT_FOUND: 'Código FIPE não encontrado.',
    PRICE_NOT_FOUND: 'Preço não encontrado para esse código, ano e combustível.',
    IDENTITY_MISMATCH: 'A FIPE respondeu sobre outro veículo. Refaça a associação.',
    BAD_REQUEST: 'A API da FIPE recusou a requisição.',
    UNEXPECTED_STATUS: 'A API da FIPE respondeu com um status fora do fluxo esperado.',
    HOST_NOT_APPROVED: 'O host {{host}} ainda não foi aprovado. Aprove em Configurações → Addons.',
    REFERENCES_UNREADABLE: 'A lista de referências da FIPE veio vazia ou ilegível.',
    NETWORK_ERROR: 'Falha de rede. Nova tentativa automática em alguns minutos.',
    BAD_RESPONSE: 'A API da FIPE devolveu uma resposta inválida. Nova tentativa automática em alguns minutos.',
    HTTP_5XX: 'A API da FIPE está com problemas. Nova tentativa automática em alguns minutos.',
    REFERENCE_MISMATCH: 'O preço veio de outro mês que a referência selecionada, provavelmente por cache. Nova tentativa automática em breve.',
    HOST_API_ERROR: 'Falha ao falar com o Wealthfolio. Nova tentativa automática em alguns minutos.',
    RATE_LIMITED: 'O limite de requisições da FIPE foi atingido. A próxima tentativa espera o limite.',
  },
  skipped: {
    MANUAL_QUOTE_PRESERVED:
      '{{month}} não foi registrado: já existe uma avaliação sua em {{date}}, e ela continua como valor vigente. Clique em Atualizar para reavaliar.',
    QUOTE_DATE_COLLISION:
      '{{month}} não foi registrado: uma cotação FIPE de outro mês já está em {{date}}. Clique em Atualizar para reavaliar.',
  },
  notes: {
    title: 'Como as avaliações funcionam',
    manual:
      'As cotações FIPE são gravadas como avaliações manuais no histórico do ativo, uma por mês de referência, datadas no dia 1º do mês ou na data de compra, quando ela for posterior. O valor vigente é a cotação mais recente: uma avaliação sua datada depois do dia 1º vale até a próxima cotação FIPE. Uma avaliação sua datada exatamente na data de uma cotação FIPE é preservada e o mês fica sem cotação FIPE; clique em Atualizar para reavaliar. Nenhuma cotação é datada antes da compra do veículo.',
  },
};

/** Every text of the page, in the i18next resource shape the addon sandbox registers. */
export const TRANSLATIONS: AddonTranslationResources = { en, pt };

/** A message of the catalogue in the bundled shape, for when the host runtime is not there. */
export function translate(language: string, key: string, options: Record<string, unknown> = {}): string {
  const bundle = TRANSLATIONS[language] ?? TRANSLATIONS[BUNDLED_LANGUAGE];
  const text = key.split('.').reduce<unknown>((node, part) => (isRecord(node) ? node[part] : undefined), bundle);
  if (typeof text !== 'string') return key;
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_placeholder, name: string) =>
    options[name] === undefined || options[name] === null ? '' : String(options[name]),
  );
}

const useBundledTranslations = (): AddonTranslationApi =>
  useMemo(
    () => ({ language: BUNDLED_LANGUAGE, t: (key, options) => translate(BUNDLED_LANGUAGE, key, options) }),
    [],
  );

// The sandbox installs the translation runtime before any addon code runs, and
// useAddonTranslation throws outside it, so the hook is chosen once, at load.
const useHostTranslations: () => AddonTranslationApi = useAddonTranslation;

/** The page's translator: the host's languages inside Wealthfolio, the bundled Portuguese anywhere else. */
export const useTranslations: () => AddonTranslationApi = globalThis.__wealthfolioAddonI18n
  ? useHostTranslations
  : useBundledTranslations;
