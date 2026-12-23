# Plano de implementação: addon FIPE para o Wealthfolio (primeira versão)

Plano da primeira versão do addon que registra a avaliação mensal FIPE de veículos pessoais no histórico nativo do Wealthfolio. Substitui as recomendações de arquitetura da investigação, que passa a ser só o registro de evidências em [`fipe-investigation.md`](fipe-investigation.md). Além do scaffold e da prova de conceito da fase 0 (em andamento), nada aqui está implementado, e tudo o que depende de uma instância do Wealthfolio exige um ambiente descartável e autorização do usuário para cada comando.

A convenção de evidência é a mesma da investigação: **[testado]** (executado nesta investigação, payload em `docs/samples/`), **[código upstream]** (lido na tag `v3.14.0`, não executado contra instância real), **[não verificado]** e **[decisão]**.

## 1. Objetivo e escopo

### 1.1 Objetivo central

Associar um veículo cadastrado no Wealthfolio a uma entrada FIPE e registrar sua avaliação mensal no histórico nativo, sem duplicar registros, sem alterar avaliações manuais de terceiros e sem distorcer o patrimônio histórico. O addon não é uma plataforma de consulta FIPE: não tem catálogo, busca de marcas ou modelos, nem experiência própria de pesquisa.

### 1.2 Incluído na primeira versão

- Veículos cadastrados pelo usuário como ativos alternativos nativos do tipo `vehicle`, em BRL.
- Somente carros (`cars`).
- FipeAPI como única fonte automática de preços, sem token e sem infraestrutura além dela.
- Associação de um ativo existente a um código FIPE e a um `yearId`.
- Consulta do preço da referência mais recente, pedida pelo código da referência, e uma cotação por mês de referência no histórico nativo.
- Atualização automática no arranque do app e ao abrir a página do addon, com guarda contra consultas repetidas; botão de atualização manual que força nova tentativa.
- Estado da última sincronização e dos erros, por veículo.
- Persistência somente da configuração e do estado mínimo de sincronização no addon storage.

### 1.3 Adiado para versões futuras

Provedor oficial da FIPE, importação de histórico, motocicletas e caminhões, token e cofre de segredos, gatilho por `events.market.onSyncComplete`, proxy ou API própria, banco de dados próprio. O levantamento de cada um está preservado na investigação (seções 1.4, 2 e 3.7) e as razões de adiar, na seção 7 deste plano. A importação de histórico até a data de compra continua adiada: sem plano pago a FipeAPI só entrega os dois meses anteriores ao vigente (seção 10).

## 2. Arquitetura da primeira versão

```mermaid
flowchart LR
  subgraph addon["Addon em iframe sandbox"]
    shell["index.ts enable"]
    page["Pagina de veiculos"]
    runner["sync/runner"]
    plan["sync/plan"]
    rules["fipe/rules"]
    fipeapi["fipe/api"]
    wfport["wf/port"]
  end
  subgraph host["Wealthfolio host"]
    alt["alternativeAssets.getAll"]
    quotes["quotes.getHistory e quotes.update"]
    storage["storage"]
    broker["network.request"]
  end
  fipe["fipe.parallelum.com.br"]
  shell -->|arranque sem await| runner
  page -->|abertura e botao| runner
  page -->|associacao| fipeapi
  page --> wfport
  runner --> plan
  plan --> rules
  runner --> fipeapi
  runner --> wfport
  fipeapi --> broker
  broker --> fipe
  wfport --> alt
  wfport --> quotes
  wfport --> storage
```

| Módulo | Responsabilidade | Depende de | Como é testado |
| --- | --- | --- | --- |
| `src/addon.tsx` | `enable()`: registra rota e item de sidebar em tempo de execução, dispara a sincronização de arranque **sem `await`** e devolve um `disable()` que aborta as operações pendentes | `ctx` | verificação de tipos e integração (fases 0 e 5) |
| `src/lib/fipe/rules.ts` | Funções puras: parser de mês, seleção da referência, parser de preço, normalização do código FIPE, resolução de `/years`, validação do preço, datas, construção da cotação, seleção da janela de meses e classificação das cotações existentes | nada | testes de unidade com as amostras de `docs/samples` |
| `src/lib/fipe/api.ts` | Adapter da FipeAPI sobre um `request` injetável: `getReferences`, `getYears`, `getPrice`; converte status e falhas de transporte em erros tipados | função `request` com a forma de `NetworkRequest`/`NetworkResponse` | unidade com `request` falso |
| `src/lib/wf/port.ts` | Portas do host: `listVehicles`, `getHistory`, `updateQuote`, `getVehicles`/`setVehicles`, `getSync`/`setSync`, `log` | `ctx.api` | unidade com host falso |
| `src/lib/sync/plan.ts` | Função pura que, dado o estado, as configurações, os holdings, a referência selecionada, o gatilho e o relógio, decide por veículo entre pular, bloquear ou prosseguir | `fipe/rules` | unidade |
| `src/lib/sync/runner.ts` | Executor único do fluxo: aplica a guarda, chama o plano, processa cada veículo de forma independente, reduz o resultado no estado e honra o sinal de cancelamento | `fipe/api`, `wf/port`, `sync/plan` | unidade com falsos de rede e de host |
| `src/pages/VehiclesPage.tsx` | Página: associação, estado por veículo, botão de atualizar e texto sobre avaliações manuais | `sync/runner`, `fipe/api`, `wf/port` | verificação de tipos e integração |

Não há abstração de provedor para outras fontes, nem estado além do descrito na seção 3: tudo o que foi adiado fica fora do código da primeira versão. Os caminhos seguem a estrutura do template oficial (`src/addon.tsx` como entrada, `src/lib/` para regras, adaptadores e orquestração, `src/pages/` para a página), com `pnpm` como gerenciador de pacotes, como o próprio Wealthfolio (até a 0.3.0 era `bun`; ver seção 11), e `scripts/package.py` para gerar o zip, porque a máquina do desenvolvimento não tem o binário `zip`.

### 2.1 Restrições do shell

**`enable()` separa inicialização de sincronização.** O host descarta o addon se `enable()` não resolver em 10 segundos, e o sandbox só avisa `loaded` depois que ele resolve. **[código upstream]** Por isso `enable()` só registra a interface, dispara a sincronização de arranque sem aguardá-la e retorna em seguida. O `disable()` devolvido aborta um `AbortSignal` que o executor confere antes de cada efeito colateral (`quotes.update`, `storage.set`), para que nenhuma operação pendente escreva cotação depois da desativação; um pedido de rede já em voo não pode ser cancelado, mas o resultado é descartado. O callback de desativação precisa ser síncrono, porque o host dá 1 segundo para ele. Esboço ilustrativo, não é código do produto:

```ts
export default function enable(ctx: AddonContext) {
  const controller = new AbortController();
  registerAddonUi(ctx);
  void runSync(depsFromContext(ctx), { trigger: 'startup', signal: controller.signal }).catch((error) =>
    ctx.api.logger.error(`FIPE sync failed: ${String(error)}`),
  );
  return { disable: () => controller.abort() };
}
```

"Resolver sem aguardar rede" é critério de aceite da primeira fase, não detalhe de implementação: está na prova de conceito da fase 0 e nos testes da fase 4.

**Addon *pinned*, validado pela prova de conceito.** O caminho para atualizar já no arranque é não declarar `contributes` e registrar rota e sidebar em tempo de execução com `ctx.router.add({ path: '/addons/<id>', component })` e `ctx.sidebar.addItem({ id, label, route: '/addons/<id>' })`. É o mecanismo documentado para addons sem `contributes`, mas não foi exercitado e o template oficial só cobre o caminho *lazy*. **[código upstream]** A fase 0 provou isso em ambiente descartável: em 2026-12-20, na instância 3.14.0, o item de sidebar e a rota apareceram no arranque, `enable()` resolveu antes da tarefa de fundo executar, e desabilitar o addon na mesma aba impediu a escrita de uma tarefa pendente. **[testado em instância descartável]** *pinned* fica mantido. **[decisão]** Se a prova falhar, a alternativa é ativação *lazy* com `contributes.routes` e sincronização ao abrir a página e por botão; não se constrói uma solução frágil só para preservar o gatilho de arranque. **[decisão]**

**Manifest:** `id` `fipe-vehicles`, nome visível "Veículos FIPE", `sdkVersion` e `minWealthfolioVersion` `3.14.0`, `@wealthfolio/addon-sdk` e `@wealthfolio/ui` `^3.14.0`, `network.allowedHosts` apenas `fipe.parallelum.com.br`, permissões `alternative-assets.getAll`, `quotes.getHistory`, `quotes.update` e `network.request`. O conteúdo completo está na seção 4.2 da investigação. **[decisão]**

## 3. Modelo de configuração e dados

### 3.1 Configuração dos veículos

```ts
type VehicleType = 'cars'; // primeira versão

interface VehicleConfig {
  assetId: string;       // id do ativo alternativo em alternativeAssets.getAll()
  vehicleType: VehicleType;
  fipeCode: string;      // "004278-1"
  yearId: string;        // "2006-1" ou "32000-5"
  fuelLabel: string;     // texto de combustível da opção escolhida em /years, por exemplo "Álcool"
}
```

Em relação à estrutura proposta na primeira revisão, há um acréscimo: `fuelLabel`. A validação do preço precisa comparar o `fuel` da resposta com **a opção devolvida por `/years`** (seção 5.2 da investigação), e guardar esse texto na associação evita uma consulta a `/years` em cada sincronização. O ano-modelo não é armazenado: sai de `yearId` (`Number(yearId.split('-')[0])`, onde `32000` é a entrada zero km).

### 3.2 Referência mensal

```ts
interface Reference {
  code: string;   // opaco, com lacunas e fora de ordem: nunca ordenar nem comparar por ele
  year: number;
  month: number;  // 1 a 12
  key: string;    // "2026-12"
}
```

`parsePtMonth(text)` aceita `dezembro/2026` (formato de `/references`) e `dezembro de 2026` (formato de `referenceMonth` e do histórico), remove acentos e espaços (inclusive NBSP) e não usa `Date.parse` nem o locale do WebView. **[testado: 338 strings reais, zero falhas]**

`selectLatestReference(entries)` interpreta o mês de cada entrada e devolve a de maior (ano, mês). Não usa o maior código: no trecho real dos códigos 100 a 116 o maior código é junho/2005 e o mês mais recente é dezembro/2005. **[testado]** Se a lista vier vazia, sem nenhum mês parseável ou com o mês mais recente repetido em dois códigos, devolve erro `REFERENCES_UNREADABLE`, sem gravação. **[decisão: falhar fechado]**

### 3.3 Avaliação normalizada, cotação e proveniência

> **Revisão da 0.3.0 (seção 10):** a cotação sai sem `notes`, e um mês conta como registrado pela cotação que estiver na data. O marcador e `parseAddonNotes` descritos abaixo são o que as versões 0.2.x faziam.

```ts
interface VehicleValuation {
  fipeCode: string;
  yearId: string;
  modelYear: number;
  fuel: string;
  price: number;          // reais, por exemplo 17199
  currency: 'BRL';
  referenceCode: string;
  referenceMonth: string; // rótulo original
  referenceDate: string;  // "2026-12-01"
  fetchedAt: string;      // ISO, só auditoria
}
```

`parseBrl` é estrito: `R$` opcional, espaços ou NBSP opcionais, grupos de milhar com ponto e vírgula seguida de dois dígitos; rejeita vazio, negativo e formatos ambíguos como `17.199.00` ou `17,199.00`. `R$ 17.199,00` vira `17199`. **[testado]**

A cotação gravada no Wealthfolio segue a forma requerida pelo host (seção 4.1 da investigação):

```ts
const quote: Quote = {
  id: `${assetId}_${quoteDate}_MANUAL`,       // id determinístico que o host regenera para MANUAL
  createdAt: fetchedAt,
  dataSource: 'MANUAL',
  timestamp: `${quoteDate}T12:00:00.000Z`,    // meio-dia UTC: convenção do host para ativos alternativos
  assetId,
  open: price, high: price, low: price, close: price, adjclose: price,
  volume: 0,
  currency: 'BRL',
  notes: null,                            // sem nota desde a 0.3.0; as versões 0.2.x gravavam a proveniência
};
```

As `notes` começam com o identificador de proveniência estável e trazem a competência em formato parseável, seguidos de texto legível:

```text
wealthfolio-fipe ref=2026-12 fipe=004278-1 year=2006-1 · dezembro de 2026 · consultado em 2026-12-19T22:07:00Z
```

`parseAddonNotes(notes)` devolve `{ ref, fipe, yearId }` ou `null`. Uma cotação é do addon quando as `notes` casam com `^wealthfolio-fipe ref=(\d{4}-\d{2})\b`; a presença de `dataSource: MANUAL` sozinha nunca identifica uma cotação como nossa, porque as avaliações nativas, inclusive as que a interface cria ao cadastrar o ativo, também são `MANUAL`. **[decisão]**

### 3.4 Estado de sincronização

```ts
type SyncErrorCode =
  // bloqueantes: sem nova tentativa automática até revisão ou botão manual
  | 'ASSET_MISSING' | 'ASSET_NOT_VEHICLE' | 'ASSET_NOT_BRL'
  | 'MISSING_PURCHASE_DATE'
  | 'FIPE_CODE_NOT_FOUND' | 'PRICE_NOT_FOUND'
  | 'IDENTITY_MISMATCH' | 'BAD_REQUEST' | 'UNEXPECTED_STATUS'
  | 'HOST_NOT_APPROVED' | 'REFERENCES_UNREADABLE'
  // retentáveis: nova tentativa automática depois da espera suave
  | 'NETWORK_ERROR' | 'BAD_RESPONSE' | 'HTTP_5XX' | 'REFERENCE_MISMATCH' | 'HOST_API_ERROR'
  // limite de requisições
  | 'RATE_LIMITED';

// resultado terminal, sem erro: o mês foi deliberadamente não gravado
type SkippedReason = 'MANUAL_QUOTE_PRESERVED'; // até a 0.2.2 havia também QUOTE_DATE_COLLISION, que dependia do marcador

interface SyncError { code: SyncErrorCode; message: string; at: string }

interface SkippedReference {
  referenceKey: string;    // "2026-12"
  reason: SkippedReason;
  quoteDate: string;       // data em que a avaliação preservada está
  at: string;
}

interface SyncState {
  lastSuccessfulCheckAt: string | null; // base da guarda móvel de 24 horas
  lastAttemptAt: string | null;
  softRetryNotBefore: string | null;    // espera após erro retentável; o botão manual ignora
  rateLimitUntil: string | null;        // espera após HTTP 429; todos os gatilhos respeitam
  selectedReference: Reference | null;  // última referência lida de /references
  lastRunError: SyncError | null;       // erro global da última tentativa (referência, holdings, aprovação do host)
  vehicles: Record<string, {
    lastSyncedAt: string | null;        // última gravação ou confirmação de cotação FIPE
    lastError: SyncError | null;
    skipped: SkippedReference | null;   // mês ignorado por avaliação já existente na mesma data
  }>;
}
```

Em relação à estrutura proposta na primeira revisão há quatro mudanças, todas por necessidade concreta. `retryNotBefore` foi dividido em `softRetryNotBefore` e `rateLimitUntil`, porque o botão manual deve ignorar a espera de um erro transitório e respeitar o limite real de requisições. O erro virou objeto com `code`, porque "interromper tentativas automáticas até revisão" exige distinguir erro bloqueante de retentável de forma persistida. Entrou `lastRunError`, porque uma falha global (referência ilegível, host não aprovado) não pertence a nenhum veículo e a página precisa explicá-la. E entrou `skipped`, para que um mês ignorado por avaliação manual existente não seja reavaliado a cada dia. `lastReferenceDate` por veículo foi retirado: o que já foi registrado é reconstruído das cotações do host, pelas `notes`. O estado não guarda cópia do histórico, preço, nem nada que as cotações permitam reconstruir. **[decisão]**

### 3.5 Constantes e armazenamento

| Constante | Valor | Uso |
| --- | --- | --- |
| `CHECK_INTERVAL_MS` | 24 horas | Intervalo móvel entre verificações automáticas concluídas |
| `SOFT_RETRY_MS` | 30 minutos | Espera após erro retentável |
| `RATE_LIMIT_DEFAULT_MS` | 24 horas | Espera após HTTP 429 sem `x-ratelimit-reset` |

Duas chaves no addon storage: `vehicles` (JSON com `VehicleConfig[]`) e `sync` (JSON com `SyncState`). O armazenamento replica entre os dispositivos pareados, o que é desejável para a configuração e inofensivo para o estado: a decisão de gravar sempre vem do histórico do host.

## 4. Fluxos

### 4.1 Associação

1. O usuário cria o veículo na interface nativa do Wealthfolio, como ativo alternativo do tipo veículo, em BRL, preferencialmente com data de compra.
2. Na página do addon, o usuário escolhe esse veículo (a lista vem de `alternativeAssets.getAll()`, filtrada por `kind` igual a `vehicle` sem diferenciar caixa e moeda `BRL`), informa o código FIPE que consultou no site oficial da FIPE e o ano-modelo.
3. O addon normaliza o código (`trim`, maiúsculas, exige `^\d{6}-\d$`) e chama `GET /cars/{fipeCode}/years`. HTTP 404 vira `FIPE_CODE_NOT_FOUND`; falha de rede ou 5xx é exibida como retentável.
4. `resolveYearOptions(years, modelYear)` filtra as opções cujo `code` começa com `{modelYear}-`. Uma correspondência resolve o `yearId` sozinha; duas ou mais mostram os rótulos (por exemplo `1999 Gasolina` e `1999 Álcool`) para o usuário escolher; nenhuma devolve erro com os anos disponíveis. O addon nunca escolhe a primeira de um ano ambíguo. **[testado com `005078-4`]**
5. Confirmada a opção, o addon persiste a `VehicleConfig` (substituindo a associação anterior do mesmo `assetId`), limpa o erro e o mês ignorado daquele veículo no estado e roda na hora uma sincronização restrita àquele veículo (`runSync` com `only`), que ignora a guarda e a espera suave e respeita apenas `rateLimitUntil`.

Não há catálogo nem busca de marca ou modelo em nenhuma etapa.

### 4.2 Sincronização mensal

```mermaid
sequenceDiagram
  participant T as Gatilho
  participant R as Runner
  participant S as Storage
  participant H as Host
  participant F as FipeAPI
  T->>R: runSync trigger
  Note over R: executor unico; gatilho entra na mesma promessa
  R->>S: getSync e getVehicles
  Note over R: guarda de 24 horas, espera suave e limite de requisicoes
  R->>F: GET /references
  F-->>R: lista de referências
  Note over R: seleciona o mês mais recente
  R->>H: alternativeAssets.getAll
  loop para cada veículo configurado
    R->>H: quotes.getHistory
    Note over R: ja importada, bloqueado, mes ja ignorado, sem data de compra ou conflito na data
    R->>F: GET /cars/codigo/years/yearId?reference=codigo
    F-->>R: price, referenceMonth, codeFipe, modelYear, fuel
    Note over R: valida identidade e referência, confere o histórico de novo
    R->>H: quotes.update
  end
  R->>S: setSync
```

> **Revisão da 0.3.0 (seção 10):** os passos 7.3 e 7.5 mudaram, e há o passo 7.10. O mês conta como registrado quando há qualquer cotação na data, e só a avaliação de compra vira mês ignorado; depois do mês selecionado o executor preenche os dois meses anteriores.

Passos do executor, na ordem:

1. **Executor único.** Se já houver uma execução em andamento, o gatilho entra na mesma promessa; nunca há duas execuções concorrentes entre `enable()`, a página e o botão. Uma sincronização restrita a um veículo (pós-associação) aguarda a execução corrente terminar e roda em seguida.
2. **Guarda.** Gatilho `startup` ou `page` só passa se `agora - lastSuccessfulCheckAt >= 24 horas`, se `agora >= softRetryNotBefore` e se `agora >= rateLimitUntil`. Gatilho `manual` ignora a guarda e a espera suave, e respeita `rateLimitUntil`. A guarda é um intervalo móvel desde a última verificação concluída, não um dia de calendário: com dia UTC, um usuário no Brasil poderia disparar duas verificações automáticas no mesmo dia local.
3. **Sinal de cancelamento.** Antes de cada efeito colateral (`quotes.update`, `storage.set`) o executor confere o `AbortSignal`; com o addon desativado, a execução termina no próximo ponto de checagem sem gravar nada.
4. **Entradas.** Lê `sync` e `vehicles` do armazenamento. Sem veículos configurados, encerra e marca a verificação como concluída.
5. **Referência.** `GET /references` e `selectLatestReference`. São falhas globais, que encerram a execução sem tocar em veículo nenhum e nunca contam como concluída: rejeição do broker com `code: ADDON_HOST_NOT_APPROVED` (`HOST_NOT_APPROVED`, bloqueante), lista vazia, ilegível ou com o mês mais recente duplicado (`REFERENCES_UNREADABLE`, bloqueante), e falha de rede, 5xx ou corpo inválido (retentável).
6. **Holdings.** `alternativeAssets.getAll()`; falha do host é retentável (`HOST_API_ERROR`).
7. **Por veículo, de forma independente** (o erro de um não bloqueia os outros):
   1. Com gatilho automático, o veículo é pulado sem nenhuma chamada de host ou de rede quando o último erro é bloqueante ou quando `skipped.referenceKey` é a referência selecionada (mês já ignorado).
   2. O ativo precisa existir na lista, ser `vehicle` e estar em `BRL`; senão o erro é bloqueante (`ASSET_MISSING`, `ASSET_NOT_VEHICLE`, `ASSET_NOT_BRL`).
   3. `quotes.getHistory(assetId)`. Se já existe cotação do addon com `ref` igual à referência selecionada, o resultado é `imported` e o veículo está em dia.
   4. Sem `purchaseDate`, o resultado é `MISSING_PURCHASE_DATE` (bloqueante): nenhuma cotação retroativa é gravada.
   5. **Conferência do histórico antes do preço.** Com `quoteDate = max(primeiro dia da referência selecionada, purchaseDate)`, uma cotação `MANUAL` nessa data sem o marcador do addon é avaliação do usuário ou da criação nativa do ativo: o mês é registrado como ignorado (`MANUAL_QUOTE_PRESERVED`) e nenhum preço é consultado. Uma cotação do addon nessa data com outra `ref` também ignora o mês (`QUOTE_DATE_COLLISION`).
   6. `GET /cars/{fipeCode}/years/{yearId}?reference={code da referência selecionada}`. A referência é explícita, o fluxo fica determinístico, e a query string forma um objeto de cache próprio, o que faz a primeira chamada do mês chegar à origem. **[testado, decisão]**
   7. Validação: HTTP 200, corpo JSON com os campos esperados, `codeFipe` igual ao configurado, `modelYear` igual ao ano do `yearId`, `fuel` igual ao `fuelLabel` sem diferenciar acentos nem caixa, `vehicleType` igual a 1 quando presente, preço parseável, `referenceMonth` parseável e **igual ao mês da referência selecionada**. Divergência de identidade é bloqueante (`IDENTITY_MISMATCH`); divergência de mês é retentável (`REFERENCE_MISMATCH`); corpo que não é JSON ou campo ausente é retentável (`BAD_RESPONSE`).
   8. Datas: `referenceDate` = primeiro dia do `referenceMonth`; `quoteDate = max(referenceDate, purchaseDate)` (seção 4.3). Como o mês foi validado contra a referência selecionada, a data é a mesma da conferência do passo 5.
   9. `quotes.update(assetId, quote)` com o `id` determinístico, após conferir o sinal de cancelamento. Falha do host é retentável e não altera a última cotação válida. O resultado é `written`.
   10. **Meses anteriores (0.3.0).** Para cada uma das referências dos dois meses anteriores ao selecionado, `planMonth` com as mesmas regras: mês todo anterior à compra não pede nada; cotação na data conta como registrado; a avaliação de compra na data de compra é deixada como está, sem registro em `skipped`; senão consulta o preço com o código daquele mês, valida contra aquele mês e grava. Recusa (402, 404), preço de outro mês ou falha do host ao gravar encerram o preenchimento daquele veículo naquela execução, sem erro no estado; um 429 encerra a execução inteira com `rateLimitUntil`.
8. **Redução do estado.** `lastAttemptAt = agora`; `selectedReference` = a referência lida; por veículo, `lastError` = erro do resultado ou `null` quando não há erro, `lastSyncedAt = agora` em `imported` e `written`, e `skipped` = o registro do mês ignorado quando é o caso, ou `null` em `imported` e `written`; `rateLimitUntil = agora + x-ratelimit-reset` (24 horas se o cabeçalho faltar) quando alguma resposta foi 429; `softRetryNotBefore = agora + 30 minutos` quando houve erro retentável que não seja 429; `lastSuccessfulCheckAt = agora` somente quando a referência e os holdings foram lidos e nenhum veículo terminou em erro retentável. Erros bloqueantes e meses ignorados não impedem a verificação de contar como concluída, porque não há nada automático a fazer com eles; uma falha global vai para `lastRunError` e também não conta. Entradas de veículos removidos da configuração são apagadas.

Semântica da guarda:

| Resultado da tentativa | Efeito na guarda | Próxima tentativa automática | Botão manual |
| --- | --- | --- | --- |
| Concluída (todo veículo em `imported`, `written`, ignorado ou bloqueado) | `lastSuccessfulCheckAt = agora` | depois de 24 horas | permitido |
| Timeout, erro de transporte, 5xx, corpo inválido, referência divergente, falha do host | `softRetryNotBefore = agora + 30 min`; `lastSuccessfulCheckAt` não muda | depois de 30 minutos, se a guarda de 24 horas também permitir | permitido imediatamente |
| HTTP 429 | `rateLimitUntil` pelo cabeçalho (24 horas se ausente) | depois do limite | depois do limite |
| Erro de identidade ou configuração | marcado por veículo; não impede a verificação de contar como concluída | pulado até revisão ou botão | permitido |
| Mês ignorado por avaliação manual existente | registrado em `skipped`; não impede a verificação de contar como concluída | pulado enquanto a referência for a mesma | reavalia o conflito |
| Host não aprovado pelo usuário | `HOST_NOT_APPROVED`; a verificação não conta como concluída | na próxima oportunidade de arranque ou de página (o host recarrega os addons depois da aprovação) | permitido |

Uma tentativa que falhou nunca impede a próxima tentativa válida: o único campo que silencia os gatilhos automáticos é `lastSuccessfulCheckAt`, que só avança numa verificação concluída.

### 4.3 Datas: referência, cotação e compra

Três datas, mantidas separadas: `referenceDate` é o primeiro dia do mês de referência FIPE; `quoteDate` é a data usada no `timestamp` da cotação, às 12:00 UTC; `fetchedAt` é o instante da consulta e vai só para `createdAt`. A referência original nunca é alterada para acomodar a data de compra (até a 0.2.2 ela ficava registrada nas `notes`; desde a 0.3.0 a cotação não leva nota).

O patrimônio líquido conta um ativo alternativo em qualquer data em que exista cotação anterior ou igual a ela, sem olhar a data de compra **[código upstream]**. Por isso `quoteDate = max(referenceDate, purchaseDate)`, aplicada principalmente na primeira cotação:

| Situação | `referenceDate` | `purchaseDate` | `quoteDate` | Resultado |
| --- | --- | --- | --- | --- |
| Compra há alguns anos | 2026-12-01 | 2020-03-10 | 2026-12-01 | Grava a FIPE de dezembro/2026 no dia 1º |
| Compra no meio do mês de referência, com preço e data de compra informados na interface | 2026-12-01 | 2026-12-15 | 2026-12-15 | A interface já gravou a cotação de compra nesse dia; ela é preservada e dezembro/2026 fica registrado como mês ignorado. A primeira cotação FIPE é a de janeiro/2027, em 2027-01-01 |
| Compra no meio do mês de referência, só com a data de compra | 2026-12-01 | 2026-12-15 | 2026-12-15 | Grava a FIPE de dezembro na data da compra |
| Compra no dia 1º do mês de referência, com preço de compra | 2026-12-01 | 2026-12-01 | 2026-12-01 | Cotação de compra preservada; dezembro/2026 ignorado |
| Sem data de compra | 2026-12-01 | ausente | não calcula | Nada é gravado; a página pede para completar a data de compra na folha de detalhes do ativo |

Consequência para o histórico de patrimônio: até a primeira cotação FIPE, o veículo vale o que o usuário digitou (cotação de compra na data da compra e cotação inicial de valor na data informada); a partir daí, degraus mensais pelo preço FIPE no dia 1º. O veículo nunca aparece no patrimônio antes de ser adquirido, e o mês da compra pode ficar com o valor digitado pelo usuário até a cotação FIPE do mês seguinte.

A data de compra é opcional na interface nativa, e o comportamento sem ela é explícito: o addon não grava nada e sinaliza, em vez de escolher uma data retroativa em silêncio. A data pode ser incluída depois, na folha de detalhes do ativo. **[código upstream]**

Uma referência publicada antes do início do mês produziria uma cotação com data futura; o host ignora cotações futuras no valor atual, o que torna o caso inofensivo. Isso foi lido no código e não exercitado. **[código upstream, não verificado]**

### 4.4 Avaliações manuais: preservação e override temporário

> **Revisão da 0.3.0 (seção 10):** não há mais marcador. O addon não distingue a própria cotação da avaliação do usuário, e não precisa: o que estiver na data fica, e o mês conta como registrado; só a avaliação de compra (valor de compra na data de compra) vira mês ignorado, para explicar o mês sem cotação FIPE.

As cotações FIPE são gravadas com `dataSource: MANUAL` porque essa é a fonte das avaliações de ativos alternativos no host, e o próprio Wealthfolio cria cotações `MANUAL` ao cadastrar o ativo. Por isso o addon nunca assume que uma cotação manual existente é sua. **[código upstream]**

- **Cotação com o marcador `wealthfolio-fipe` nas `notes`:** pertence ao addon.
- **Cotação `MANUAL` sem o marcador:** pertence ao usuário ou à criação nativa do ativo. Nunca é sobrescrita.
- **Conflito na mesma data:** o mês é registrado como ignorado por avaliação manual existente (`skipped`), não como falha transitória, para que o addon não repita a mesma tentativa todos os dias. O valor vigente nesse mês é a avaliação do usuário.
- **Reavaliação:** o botão manual volta a avaliar o conflito, para o caso de o usuário ter alterado ou removido a avaliação existente; se o conflito continua, o registro é mantido.
- **Cotação FIPE já registrada e identificada pelo marcador:** considerada importada e não é gravada de novo.
- **Override manual temporário:** o valor vigente é a cotação mais recente, seja do addon ou digitada pelo usuário. Uma avaliação manual datada depois do dia 1º prevalece até a próxima cotação FIPE, que volta a ser a mais recente. Uma avaliação manual datada exatamente no dia da cotação FIPE é preservada e vale para o mês.

Não há override permanente, pausa individual nem gestão de várias fontes de avaliação. Essa semântica vai escrita na página do addon, para que o comportamento não seja surpresa. **[decisão]**

### 4.5 Tratamento de erros

A ramificação é sempre pelo status HTTP ou pelo tipo de falha, nunca pelo texto da mensagem, e a página mostra mensagens próprias e compreensíveis.

| Falha | Código | Classe | Ação |
| --- | --- | --- | --- |
| Rejeição do broker com `code: ADDON_HOST_NOT_APPROVED` | `HOST_NOT_APPROVED` | bloqueante | Pedir aprovação do host em Settings → Addons; `network.getApprovedHosts()` diz quais já estão aprovados |
| Rejeição do broker por timeout, DNS ou limite de corpo; status 0 | `NETWORK_ERROR` | retentável | Espera suave e nova tentativa |
| HTTP 5xx, corpo que não é JSON (inclusive página HTML), campo ausente ou preço sem parse | `BAD_RESPONSE` ou `HTTP_5XX` | retentável | Espera suave e nova tentativa |
| HTTP 429 | `RATE_LIMITED` | limite | Esperar `x-ratelimit-reset` segundos (24 horas se ausente), inclusive no botão manual |
| HTTP 404 em `/years` | `FIPE_CODE_NOT_FOUND` | bloqueante | Revisar o código FIPE |
| HTTP 404 no preço | `PRICE_NOT_FOUND` | bloqueante | Revisar código, ano e combustível |
| HTTP 400 | `BAD_REQUEST` | bloqueante | Requisição recusada; só indica bug do addon, porque a referência enviada veio de `/references` |
| HTTP 401, 402 ou outro status não listado | `UNEXPECTED_STATUS` | bloqueante | Fora do fluxo esperado sem token e sem histórico; registrar o status e não tentar de novo |
| `referenceMonth` diferente da referência selecionada | `REFERENCE_MISMATCH` | retentável | Provável atraso de cache; nada é gravado e a página explica |
| `codeFipe`, `modelYear`, `fuel` ou `vehicleType` incompatíveis com a configuração | `IDENTITY_MISMATCH` | bloqueante | Reassociar o veículo |
| Avaliação de compra na data de compra (0.3.0) | `skipped` com `MANUAL_QUOTE_PRESERVED` | terminal | Mês ignorado; reavaliar só pelo botão manual |
| Qualquer outra cotação na data da cotação FIPE (0.3.0) | `imported` | — | O mês conta como registrado; nada é pedido nem gravado |
| Falha em `alternativeAssets`, `quotes` ou `storage` | `HOST_API_ERROR` | retentável | Nenhuma gravação; nova tentativa |

O 402 aparece no endpoint de preço a partir do terceiro mês atrás (revisão 0.3.0): no preenchimento dos meses anteriores é uma recusa silenciosa; no mês selecionado é `UNEXPECTED_STATUS`. O 401 não é esperado sem token, e nenhuma autenticação é adicionada para tratá-lo.

## 5. Etapas de implementação

Etapas pequenas, ordenadas e verificáveis, em três blocos que não se misturam. **Regras do bloco local:** regras puras, mocks e fixtures reais da FipeAPI, sem nenhuma instância do Wealthfolio. **Regra do bloco de integração:** ambiente Wealthfolio descartável, com perfil novo e sem dados pessoais; nenhum teste de integração utiliza, nem em silêncio nem por conveniência, a instância pessoal do usuário, e cada comando depende de autorização explícita. **Regra da validação final:** confirmar os efeitos sobre patrimônio, histórico e avaliações manuais antes de empacotar. Cada etapa só começa quando a verificação da anterior passa.

### Bloco de gate — Fase 0: prova de conceito (ambiente descartável)

A implementação principal só é liberada depois desta fase. Ela prova os dois pontos do ciclo de vida que a investigação encontrou só na leitura do código.

**A instância descartável usa a imagem publicada, e o addon entra como pacote zip.** O carregamento por servidor de desenvolvimento (`wealthfolio-addon dev`, com hot reload) só existe em build de desenvolvimento do frontend: `isAddonDevModeEnabled` exige `import.meta.env.DEV` (`apps/frontend/src/addons/addons-loader.ts`). A imagem `ghcr.io/wealthfolio/wealthfolio:3.14.0` é build de produção, então o addon é empacotado com `wealthfolio-addon package` e instalado pela interface a partir do zip, sem hot reload, e os hosts precisam ser aprovados pelo usuário como em qualquer instalação. **[código upstream, testado no pacote npm]**

**A imagem exige `WF_SECRET_KEY`.** Sem ela o servidor sai ao nascer (`WF_SECRET_KEY or WF_SECRET_KEY_FILE must be set`); o valor decodifica base64 em exatamente 32 bytes ou é uma string ASCII de 32 caracteres que não seja base64 válido (32 caracteres hexadecimais são base64 válido e são recusados por decodificarem em 24 bytes). A instância descartável usa `--env-file` com um arquivo fora do git. **[testado em instância descartável]**

| Etapa | O quê | Verificação |
| --- | --- | --- |
| 0.1 | Subir um Wealthfolio 3.14.0 descartável a partir da imagem publicada, com perfil novo, volume temporário e porta publicada só em `127.0.0.1`; cada comando depende de autorização do usuário | `GET /api/v1/healthz` devolve `ok`; a instância pessoal não é tocada |
| 0.2 | Gerar o scaffold com `wealthfolio-addon create` (`@wealthfolio/addon-dev-tools` 3.14.0), remover `contributes`, declarar o manifest da seção 2.1, instalar as dependências e gerar o pacote zip | `tsc --noEmit` e `vite build` passam; o zip contém `manifest.json` e `dist/` |
| 0.3 | Instalar o pacote na instância descartável pela interface (Settings → Addons), com perfil novo criado no navegador pelo usuário | Addon listado como instalado e habilitado |
| 0.4 | `enable()` que registra rota e item de sidebar em tempo de execução, resolve imediatamente e dispara uma operação assíncrona depois da inicialização (leitura do storage e log) | `enable()` resolve sem aguardar a operação; o addon chega a `loaded` dentro do prazo do host; a operação executa |
| 0.5 | Desativar ou recarregar o addon com a operação pendente | Nenhuma escrita depois da desativação |
| 0.6 | Decidir: prova passou, mantém-se o addon *pinned* e a atualização no arranque; prova falhou, muda-se para ativação *lazy* com `contributes.routes` e sincronização ao abrir a página e por botão | Decisão registrada neste plano, na seção 9, antes da fase 1 |

Critérios de aceite da fase:

- Addon sem `contributes.routes` registra rota e item de sidebar e aparece no arranque.
- `enable()` resolve sem aguardar rede nem storage, dentro do limite de 10 segundos do host.
- Uma operação assíncrona disparada por `enable()` executa depois da inicialização.
- A desativação não deixa operações pendentes alterar estado.

Resultado (2026-12-20, instância descartável 3.14.0, builds 0.1.0 a 0.1.2): os quatro critérios foram observados pelo usuário. O armazenamento do addon persistiu entre recargas da página. Uma tarefa pendente de 20 segundos foi abortada quando o addon foi desabilitado na mesma aba (contador de pendentes inalterado, arranques mais um), e o controle com o addon habilitado gravou uma. Com a página do addon aberta em outra aba, desabilitar o addon não parou aquele runtime, que continuou gravando até a aba recarregar. **[testado em instância descartável]**

### Bloco local — Fases 1 a 4 (regras puras, mocks e fixtures)

| Fase | Etapas | Verificação |
| --- | --- | --- |
| 1. Regras puras, com TDD sobre as amostras de `docs/samples` | 1.1 `parsePtMonth` e `selectLatestReference`; 1.2 `parseBrl` e `normalizeFipeCode`; 1.3 `resolveYearOptions` e `fuelLabelOf`; 1.4 `validatePriceResponse`; 1.5 `computeQuoteDates`, `buildQuote`, `buildNotes`, `parseAddonNotes`; 1.6 `classifyQuoteOnDay` e `hasImportedReference`; 1.7 `planVehicle` e `reduceState` | Testes da seção 6.1 e a parte pura da 6.2 |
| 2. Adaptadores | 2.1 `fipe/api.ts` com `request` injetável: monta as URLs com a referência explícita, converte status e falhas em `SyncErrorCode` e lê `x-ratelimit-reset`; 2.2 `wf/port.ts` sobre `ctx.api` | Unidade com `request` falso (200, 400, 404, 429, 500, corpo HTML, rejeição) e com host falso; os falsos têm teste próprio, como no `wealthfolio-brazil-addon` |
| 3. Orquestração | 3.1 `sync/runner.ts`: executor único, guarda móvel, sinal de cancelamento, referência, holdings, laço por veículo com a conferência antes do preço, redução e gravação do estado; 3.2 associação e sincronização restrita | Testes da seção 6.2 com falsos |
| 4. Shell e página | 4.1 `enable()` definitivo, no formato validado na fase 0; 4.2 página: lista de veículos, associação com desambiguação de combustível, estado por veículo, mês ignorado com a explicação, botão de atualizar, aviso de host não aprovado com link para Settings → Addons; 4.3 textos de avaliações manuais e mensagens de erro próprias, com traduções | `enable()` resolve antes da rede (teste); verificação de tipos; revisão de conteúdo |

Convenções: estrutura e integração vêm do template oficial 3.14.0; os padrões internos (porta injetável como único seam de teste, falsos com teste próprio, ciclo de tradução) vêm do `wealthfolio-brazil-addon`. **[decisão]**

Resultado da fase 1 (2026-12-20): as etapas 1.1 a 1.7 estão concluídas, com TDD e `bun test`: 63 testes em `src/lib/fipe/rules.test.ts` e `src/lib/sync/plan.test.ts`, sobre as amostras de `docs/samples`. Além das funções previstas, `rules.ts` ganhou `modelYearOf` e `referenceDateOf`, e o `VehicleValuation` ganhou `referenceKey`, para que as `notes` não reprocessem o rótulo do mês; `sync/plan.ts` ganhou `evaluateGuard` (a guarda móvel como função pura) e `planHistory` (os passos 7.3 a 7.5 da seção 4.2); e `reduceState` trata o HTTP 429 como verificação não concluída, sem espera suave, porque só o `rateLimitUntil` o cobre. Guardas que nascem verdes foram confirmadas por mutação. **[testado]**

Resultado da fase 2 (2026-12-20): etapas 2.1 e 2.2 concluídas, com 26 testes novos (89 no total). Além dos módulos previstos: `src/lib/guards.ts` (guardas de tipo e descrição de erro, compartilhados por regras e adaptadores) e `src/lib/testing/` com `FakeRequest` e `FakeHostApi`, cada um com teste próprio. Os adaptadores lançam erros tipados (`FipeApiError` com `code` da lista da seção 4.5 e `rateLimitResetSecs` lido de `x-ratelimit-reset`; `HostApiError` com `code` `HOST_API_ERROR`), enquanto as regras puras devolvem `RuleResult`; o prazo do 429 é calculado pela sincronização, com `RATE_LIMIT_DEFAULT_MS`. A porta expõe ainda `getApprovedHosts()` e `log`, e parseia os dois documentos do armazenamento na entrada (`parseVehicleConfigs`, `parseSyncState`): campo ausente recebe o padrão, campo malformado é resetado com aviso, porque um valor corrompido nunca pode bloquear uma verificação nem fazê-la gravar duas vezes. Status 0 e rejeição sem `code` viram `NETWORK_ERROR`; 404 em `/references` vira `UNEXPECTED_STATUS`. O `code` `ADDON_HOST_NOT_APPROVED` chega como propriedade do erro pela ponte do host (`addon-iframe-manager.ts` e `addon-sandbox-entry.ts`). **[testado com falsos; código upstream para a forma da rejeição; fase 5 confirma em execução]**

Resultado da fase 3 (2026-12-20): as etapas 3.1 e 3.2 estão concluídas, com 23 testes novos (112 no total) cobrindo a tabela 6.2, exceto a linha de `enable()` sem `await`, que é da fase 4. `createSyncRunner(deps)` em `src/lib/sync/runner.ts` devolve `run(trigger, signal)` e `associate(config, signal)`; `run` devolve `{ status: 'ran', result }`, `{ status: 'skipped', reason }` (`checked_recently`, `soft_retry_wait`, `rate_limited`, `nothing_to_do`) ou `{ status: 'aborted' }`. Desvios deliberados da seção 4.2: sem veículos configurados a execução termina como `nothing_to_do` sem gravar estado, em vez de marcar a verificação como concluída, porque nada foi verificado; a execução restrita é marcada `partial` em `RunResult` e não conta como verificação concluída, para não silenciar os gatilhos automáticos pelos veículos que ela não olhou; uma execução que falha antes de chegar aos veículos não apaga estados de veículos, porque nada aprendeu sobre a configuração; e um HTTP 429 encerra o laço depois do veículo que o sofreu, em vez de gastar a cota dos demais contra o mesmo limite. Se `storage.set(sync)` falha no fim, o erro vai ao log e o resultado da execução é devolvido, porque as cotações já foram gravadas e a próxima execução se apoia no histórico do host. **[testado com falsos]**

Resultado da fase 4 (2026-12-20): as etapas 4.1 a 4.3 estão concluídas, com 16 testes novos (128 no total). `src/lib/addonShell.ts` (`startAddon`) é a raiz de composição testável: constrói adaptador, porta e executor a partir de `ctx.api`, registra rota e sidebar, dispara a verificação de arranque sem `await` e aborta o sinal no `onDisable`; `src/addon.tsx` só registra as traduções e entrega a rota ao shell (teste: `startAddon` devolve antes de qualquer chamada de rede e a verificação roda depois). A página `src/pages/VehiclesPage.tsx` cobre a lista, a associação com desambiguação de combustível, o estado por veículo com o mês ignorado explicado, o botão de atualizar, o aviso de host não aprovado com `ctx.api.navigation.navigate('/settings/addons')` (capacidade *baseline* da categoria `ui`, sem declaração no manifest) e o texto de avaliações manuais. Textos em `src/lib/translations.ts`, no formato de recursos do i18next (`en` e `pt`, os idiomas do host), registrados por `registerTranslations`; como `useAddonTranslation` lança fora do sandbox, o hook da página é escolhido uma vez na carga: o runtime do host dentro do Wealthfolio, o catálogo embutido em português em qualquer outro lugar. Acréscimos ao plano: botão de remover associação por veículo; rótulo da sidebar fixo em "Veículos FIPE" (não há tradução fora de componente). Versão 0.2.0. **[testado: shell, traduções, formatos e auxiliares de view; página por verificação de tipos e build]**

### Bloco de integração — Fase 5: ambiente Wealthfolio descartável

A investigação leu o código do host, mas não comprovou estas operações contra uma instância real. Ficam como etapa explícita, em ambiente descartável e com autorização para cada comando:

- `alternativeAssets.getAll()`: formato real de `kind`, `currency`, `purchaseDate` e valores monetários.
- `quotes.getHistory()`: formato de `timestamp`, de `dataSource`, de `notes` e dos números, e a ordem das cotações.
- `quotes.update()`: upsert na mesma data com o `id` determinístico; confirmação de que uma segunda chamada não duplica nem apaga outra cotação.
- Aprovação de hosts e `network.request()`: recusa com `ADDON_HOST_NOT_APPROVED` antes da aprovação, e 200 depois.
- Comportamento da cotação inicial do ativo alternativo: cotação de compra na data de compra e cotação inicial de valor na data informada.

Resultado da fase 5 (2026-12-20, instância descartável `wf-fipe-poc` com a imagem 3.14.0, addons 0.2.0 a 0.2.2, Chrome automatizado pelo agent-browser): (a) `alternativeAssets.getAll()` devolve `kind` em minúsculas (`"vehicle"`), `currency` (`"BRL"`), `purchaseDate` como `YYYY-MM-DD` ou `null`, valores monetários como string e `valuationDate` com desvio (`2026-12-20T12:00:00+00:00`). (b) `quotes.getHistory()` devolve `timestamp` sem milissegundos (`2026-12-01T12:00:00Z`), números como número, `notes` `null` nas cotações nativas, da mais recente para a mais antiga; o `slice(0, 10)` das regras cobre os dois formatos. (c) `quotes.update()` (no host web, `PUT /api/v1/market-data/quotes/{assetId}`): o host regenera o id de toda cotação `MANUAL` para `{assetId}_{data}_MANUAL`, que é exatamente a convenção adotada, então a nossa cotação mantém o id; duas reescritas da mesma cotação (204) não duplicaram nem apagaram as outras; um id fora do padrão é reescrito, e a exclusão pelo id enviado não encontra nada. (d) A criação do ativo na interface grava duas cotações `MANUAL` com id UUID: a de compra na data de compra e a inicial na data do valor. (e) Host não aprovado: a primeira chamada de rede é rejeitada e o erro chega ao sandbox com `code` `ADDON_HOST_NOT_APPROVED`, classificado como bloqueante e não como falha de rede; `network.getApprovedHosts()` devolve a lista vazia antes da aprovação; depois de aprovado em Configurações → Extensões, a FipeAPI responde 200 pelo broker. (f) O diálogo de instalação traz o checkbox do host sempre desmarcado, mesmo com a aprovação já salva. (g) Uma atualização do addon (0.2.0 para 0.2.1) mantém o storage: associação e estado intactos. (h) Na página, dentro do sandbox: textos no idioma do host (`pt`), atalho para `/settings/addons` pela navegação do host, desambiguação de combustível com a escolha obrigatória, ativo sem data de compra bloqueado sem gravação, compra no meio do mês registrada como mês ignorado com a explicação, e a verificação pelo botão fazendo uma única requisição ao broker (`/references`) quando todos os veículos já estão resolvidos pelo histórico. **[testado em instância real]**

### Bloco de validação final — Fase 6: efeitos

Ainda em ambiente descartável, com um perfil de teste montado para isso:

- Recálculo de patrimônio e gráficos depois de `quotes.update`, sem ação adicional.
- Comportamento de avaliações manuais e de compra no meio do mês, conforme a tabela da seção 4.3, incluindo o mês ignorado por avaliação manual existente.
- Cotação com data futura ignorada pelo valor atual do ativo.
- Addon *pinned* no arranque (ou *lazy*, conforme a fase 0) e `enable()` dentro do prazo de 10 segundos, agora com o executor real.

Resultado da fase 6 (2026-12-20, mesma instância): (a) Patrimônio líquido (`GET /api/v1/net-worth?date=`): 14.000 em 30/11 (cotação de compra do Corsa), 17.199 em 01/12 (cotação FIPE de dezembro), 28.699 em 15/12 (cotação de compra do Uno) e 143.000 em 20/12 (avaliações iniciais, que passam a ser as mais recentes), sem nenhuma ação além de `quotes.update`; o cabeçalho do painel mostra só o total de investimentos por conta, e os ativos alternativos entram no patrimônio líquido sob `assets`. (b) Uma cotação com data futura (01/01/2027) não muda o valor atual do ativo: `marketValue` e `valuationDate` ficam na avaliação de 20/12. (c) O addon *pinned* no arranque com o executor real: a cada recarga do app a verificação de arranque roda sozinha, encontra o mês já importado e não grava nada; rota e item de sidebar presentes desde a carga. **[testado em instância real]** O aplicativo desktop, outros navegadores e o uso em várias abas não foram exercitados.

### Bloco de entrega — Fase 7: empacotamento

| Etapa | O quê | Verificação |
| --- | --- | --- |
| 7.1 | Script de empacotamento (zip com `manifest.json`, `dist/` e `README.md`), README curto com o fluxo de uso e a semântica de avaliações manuais | Instalação na instância pessoal feita pelo usuário, fora do harness |

### Condições para liberar a implementação principal

1. **Mecanismo *pinned* resolvido e validado sem bloquear `enable()`:** fase 0 concluída, com a decisão registrada.
2. **Regra de preservação das cotações nativas e de conflitos manuais fechada:** seção 4.4, com o mês ignorado registrado em estado e reavaliação só pelo botão manual.
3. **Referência explícita adotada na consulta de preço:** `?reference={code}` na seção 4.2.

As três condições estão fechadas: a 1 pela fase 0 concluída em 2026-12-20, e as 2 e 3 nesta revisão.

## 6. Critérios de aceite e testes

### 6.1 Regras puras

| Teste | Fixture | Esperado |
| --- | --- | --- |
| Parser de mês de referência | `references.json`, os onze arquivos de preço e os dois de histórico | Todas as strings parseiam, nos formatos `dezembro/2026` e `dezembro de 2026` |
| Seleção cronológica | `references.json` completa | `340`, dezembro/2026 |
| Seleção sem usar o maior código | fatia real dos códigos 100 a 116 | `111`, dezembro/2005, e não `116`, junho/2005 |
| Lista vazia, sem mês parseável ou com o mês mais recente duplicado | sintético | `REFERENCES_UNREADABLE` |
| Comparação entre referência e `referenceMonth` | preço de dezembro com a referência `340` | Consistente; preço de novembro com a referência `340` vira `REFERENCE_MISMATCH` |
| Parser estrito de valores | Todos os preços das amostras | `R$ 17.199,00` vira `17199`; `R$17.199,00` e NBSP são aceitos; `17.199.00`, `17,199.00`, vazio e negativo são rejeitados |
| Normalização do código FIPE | `004278-1`, ` 005078-4 `, `0042781`, `abc`, `004278-10` | Os dois primeiros normalizam; os demais são rejeitados |
| Resolução com uma correspondência | `cars-004278-1-years.json`, ano 2006 | `yearId` `2006-1`, `fuelLabel` `Gasolina` |
| Desambiguação | `cars-005078-4-years.json`, ano 1999 | Duas opções, `1999-1` Gasolina e `1999-2` Álcool; nada é escolhido automaticamente |
| Ano inexistente | `cars-004278-1-years.json` com 2014; `cars-brands-21-models-505-years.json` com 2012 | Vazio, com a lista de anos disponíveis |
| Validação de código | preço com `codeFipe` diferente do configurado | `IDENTITY_MISMATCH` |
| Validação de ano-modelo | `modelYear` diferente do ano do `yearId` | `IDENTITY_MISMATCH` |
| Validação de combustível | `fuel` diferente do `fuelLabel`; igual com acento ou caixa diferentes | `IDENTITY_MISMATCH` no primeiro; aceito no segundo |
| Validação de tipo | `vehicleType: 2` no fluxo de carros | `IDENTITY_MISMATCH` |
| Resposta inválida, ausente ou inconsistente | `error-404-html-post-with-empty-form.html`, JSON sem `price`, preço sem parse, campo numérico onde se espera texto | `BAD_RESPONSE` |
| Datas | Tabela da seção 4.3 | `quoteDate` conforme cada linha |
| Cotação | Caso base | Todos os campos preenchidos; `id` determinístico; `timestamp` ao meio-dia UTC; `volume: 0`; `currency: BRL` |
| Cotação sem nota (0.3.0) | Caso base | `notes: null` |
| Janela de meses anteriores (0.3.0) | `references.json` completa | Dois meses do calendário antes do selecionado, do mais recente para o mais antigo; atravessa o ano; mês ausente ou listado sob dois códigos rende nada |
| Classificação de cotações | Histórico sintético no formato do host | `none`, `purchase` (valor de compra na data de compra) ou `existing`; o mês é `imported` quando há qualquer cotação na data (0.3.0) |
| Guarda móvel | Estado concluído há 23 h 59 min e há 24 h 01 min | Pula no primeiro; executa no segundo, independentemente do dia de calendário |

### 6.2 Sincronização

| Teste | Montagem | Esperado |
| --- | --- | --- |
| Registro de um mês ausente | Veículo com data de compra antiga; referência `340`; preço de dezembro; histórico vazio | Uma chamada a `updateQuote` com `timestamp` `2026-12-01T12:00:00.000Z` e `notes: null` (0.3.0) |
| Preço pedido pela referência explícita | Qualquer sincronização que consulta preço | URL termina em `?reference=340` |
| Reexecução sem duplicação | Rodar de novo com o botão manual | Nenhuma gravação; resultado `imported` |
| Avaliação de compra na data de compra | Ativo comprado no meio do mês com preço de compra; cotação com esse valor na data de compra | Nenhuma chamada de preço e nenhuma gravação; `skipped` com `MANUAL_QUOTE_PRESERVED`; a verificação conta como concluída |
| Qualquer outra cotação na data (0.3.0) | Histórico com cotação de terceiro no dia 1º | Nenhuma chamada de preço e nenhuma gravação; resultado `imported` |
| Preenchimento dos meses anteriores (0.3.0) | Veículo comprado há anos; preços das referências 340, 339 e 338 | Três gravações: 2026-12-01, 2026-11-01 e 2026-10-01; mês já registrado não é pedido de novo; nada antes da compra; a compra no meio do mês data a cotação no dia da compra |
| Recusa em mês anterior (0.3.0) | 402, preço de outro mês ou host recusando a gravação no mês anterior | O mês selecionado fica gravado; o veículo termina sem erro; um 429 encerra a execução com `rateLimitUntil` |
| Mês ignorado não é reavaliado | Novo gatilho automático com a mesma referência | Veículo pulado sem chamada de host ou de rede |
| Reavaliação pelo botão manual | Conflito removido, depois conflito mantido | Removido: grava e limpa `skipped`; mantido: nenhuma gravação e `skipped` preservado |
| Identificação de cotação FIPE já importada | Histórico com cotação no dia 1º, com ou sem nota | Nenhuma chamada de preço |
| Prevenção de cotação anterior à compra | Compra no meio do mês de referência | `quoteDate` igual à data de compra |
| Ativo sem data de compra | `purchaseDate: null` | Nenhuma chamada de preço; `MISSING_PURCHASE_DATE`; o gatilho automático seguinte pula o veículo e o manual tenta de novo |
| Falha de um veículo sem bloquear os demais | Preço 404 para o veículo A e 200 para o B | B gravado; A com `PRICE_NOT_FOUND` |
| Falha de rede preservando a última cotação | `request` rejeita | Nenhuma gravação; estado anterior intacto; `softRetryNotBefore` definido; `lastSuccessfulCheckAt` não avança |
| Retry após erro transitório | Gatilho automático antes e depois de 30 minutos | Antes: pulado; depois: executa |
| Backoff para HTTP 429 | Resposta 429 com `x-ratelimit-reset: 86400` | `rateLimitUntil` igual a agora mais 86400 segundos; todos os gatilhos, inclusive o manual, esperam; depois executam |
| Concorrência entre gatilhos | `startup` e `page` simultâneos | Uma única execução de rede; as duas promessas resolvem |
| Desativação com execução pendente | Abortar o sinal com um preço em voo | Nenhuma `updateQuote` nem `setSync` depois do abort |
| Host não aprovado | Rejeição com `code: ADDON_HOST_NOT_APPROVED` | `HOST_NOT_APPROVED` em `lastRunError`; a verificação não conta como concluída; a tentativa seguinte tenta de novo |
| Referência ilegível | `/references` devolve lista vazia ou sem mês parseável | Nenhuma chamada de preço; `REFERENCES_UNREADABLE` em `lastRunError`; a verificação não conta como concluída |
| `enable()` sem `await` | Port lento | `enable()` resolve antes da rede |

## 7. Decisões tomadas e alternativas adiadas

| Decisão | Justificativa | Evidência |
| --- | --- | --- |
| Veículo como ativo alternativo nativo do tipo `vehicle` | É o modelo do host para veículos fora das contas; `quotes.update` equivale à avaliação manual da interface, e o patrimônio entra com quantidade 1 | Investigação 1.1 **[código upstream]** |
| Uma cotação `MANUAL` por mês de referência, datada em `max(referenceDate, purchaseDate)` às 12:00 UTC | Upsert pela chave natural evita duplicidade; a data de compra evita patrimônio antes da aquisição; o meio-dia UTC é a convenção do host | Investigação 1.1, 1.2 e 6 **[código upstream]**, seção 4.3 |
| Identidade (tipo, código FIPE, `yearId`) com validação pela opção de `/years` | `fipeCode + modelYear` é ambíguo; o mapeamento de sufixo para combustível não foi confirmado para todas as entradas | Investigação 5 **[testado]** |
| Referência vigente pelo mês mais recente, com conferência contra `referenceMonth` | Os códigos têm lacunas e a lista não é cronológica; `/references` e o preço vêm de caches distintos | Investigação 3.1 e 6 **[testado]** |
| Preço sempre pedido com `?reference={code}` | Fluxo determinístico: não depende do significado de "último preço disponível" no endpoint sem parâmetro; objeto de cache próprio por query string leva a primeira chamada do mês à origem; o custo é uma consulta por veículo por mês | Investigação 3.3 e 6.2 **[testado]** |
| `id` determinístico; sem `notes` desde a 0.3.0 | Id arbitrário pode fazer o host apagar outra cotação. A proveniência nas `notes` existia para distinguir a cotação do addon de avaliações nativas; o usuário pediu sem nota, e o mês passou a contar como registrado pela cotação na data | Investigação 1.2 **[código upstream]**; seção 10 **[decisão do usuário]** |
| Mês contado como registrado por qualquer cotação na data; só a avaliação de compra vira mês ignorado | O host não guarda autor de cotação; nunca sobrescrever é o que importa, e a avaliação de compra é o único caso que merece explicação | Seção 10 **[decisão do usuário]** |
| Preencher os dois meses anteriores em cada verificação | A FipeAPI gratuita entrega só esses três meses; um mês perdido sem abrir o app deixava de existir para sempre | Seção 10 **[testado em 2026-12-20]** |
| Ícone `car` na barra lateral | Nome da lista fixa do SDK; sem ícone o host desenha o neutro | Seção 10 **[código upstream]** |
| Conflito com avaliação manual vira mês ignorado, registrado em estado | Sem registro, o addon repetiria a mesma tentativa todos os dias; não é falha transitória | Seção 4.4 **[decisão]** |
| Override manual temporário | Simples, sem gestão de fontes, e compatível com a regra do host de que vale a cotação mais recente | Investigação 1.1 e 6.4 **[código upstream]**, seção 4.4 **[decisão]** |
| Guarda móvel de 24 horas desde a última verificação concluída; 30 minutos após erro transitório; 429 pelo cabeçalho, inclusive no botão manual | Uma tentativa falhada não pode bloquear a próxima válida; dia de calendário UTC poderia permitir duas verificações no mesmo dia local no Brasil | Seção 4.2 **[decisão]** |
| `enable()` separa inicialização de sincronização, com `disable()` abortando operações pendentes | O host descarta o addon se `enable()` não resolver em 10 segundos; escrita depois de desativado não pode ocorrer | Investigação 1.3 **[código upstream]**; validação na fase 0 |
| Addon *pinned* com registro de rota em tempo de execução, condicionado à prova de conceito | Único modo com `enable()` em todo arranque, já que não há agendamento no SDK; se a prova falhar, vira *lazy* | Investigação 1.3 **[código upstream, não verificado em execução]** |
| Identidade do addon: `fipe-vehicles`, nome visível "Veículos FIPE" | Nome curto, no padrão dos irmãos | **[decisão]** |
| Convenções: template oficial 3.14.0 para estrutura e integração, `wealthfolio-brazil-addon` como referência de padrões internos | O template já declara a baseline 3.14.0; o irmão consolida os padrões de teste e tradução | Investigação 1.5 **[testado]**; **[decisão]** |
| Baseline 3.14.0 (`sdkVersion`, `minWealthfolioVersion`, npm) | Host rodando na 3.14.0 segundo o usuário e combinação publicada pelo template oficial | Investigação 1.5 **[testado]**, versão do host **[não verificado]** |
| Só FipeAPI, sem token | 500 requisições por dia contra um pedido por veículo por mês; sem token as respostas vêm do cache | Investigação 2 e 3.6 **[testado]** |

Alternativas adiadas, com o levantamento preservado na investigação:

| Alternativa | Por que ficou fora da primeira versão | O que já está apurado |
| --- | --- | --- |
| Provedor oficial da FIPE (`veiculos.fipe.org.br`) | Sem contrato público de API, pode mudar sem aviso, e a própria FIPE declara que não oferece serviço de API. Não entra em `allowedHosts` nem em fallback automático | Rotas, parâmetros, payloads e limitações: investigação 2, 3.7 e `docs/samples/fipe-official/` **[testado]** |
| Importação de histórico até a data de compra | Sem plano pago a API só entrega os dois meses anteriores ao vigente (o Premium, um ano); desde a 0.3.0 esses dois meses são preenchidos a cada verificação, e o que faltar antes fica faltando | Endpoint, formato e 402: investigação 2.1 e 3.4 **[testado]** |
| Motocicletas e caminhões | O fluxo é idêntico, mas o código FIPE não indica o tipo e o escopo foi reduzido para carros | Caminhos de `/motorcycles` e `/trucks`: investigação 2 **[testado]** |
| Token da FipeAPI e cofre de segredos | Desnecessário para o volume previsto; a permissão `secrets` é de alto risco; só um token Premium levaria a história a um ano | Header `X-Subscription-Token`, 401 e cache: investigação 3.6 e 4.2 **[testado]** |
| Gatilho por `events.market.onSyncComplete` | Só ajuda sessões abertas por muitos dias e exige permissão extra | Disponibilidade: investigação 4 **[código upstream]** |
| Proxy ou API própria, banco de dados próprio | Infraestrutura sem ganho para uma fonte única; os termos da FipeAPI restringem redistribuição de acesso | Investigação 1.4 **[testado, termos]** |

## 8. Riscos remanescentes

- **Dependência da FipeAPI.** Serviço de terceiro, com camada de dados proprietária, cotas e planos que já mudaram uma vez; os termos proíbem scraping massivo e redistribuição de acesso. A primeira versão não tem fonte alternativa.
- **Cache da CDN.** `/references` e o preço vêm de objetos distintos e podem divergir na virada de mês; enquanto divergirem o addon não grava e mostra "referência inconsistente". Pedir o preço pelo código da referência reduz, mas não elimina, a espera.
- **Execução oportunista.** Sem agendamento, um mês só é registrado quando o app é aberto depois da publicação da tabela; ficam sem cotação os meses de um período de mais de dois meses sem abrir o app, porque a API gratuita só entrega os dois meses anteriores ao vigente (a 0.3.0 preenche esses dois a cada verificação). Se a prova de conceito derrubar a ativação *pinned*, a atualização passa a depender de o usuário abrir a página do addon.
- **Desabilitar o addon não para runtimes em outras abas.** No modo web, o toggle recarrega os addons só na aba onde foi clicado; a página do addon aberta em outra aba continua executando e gravando até ser recarregada (observado na prova de conceito). O addon não tem como perceber isso de dentro do sandbox, então uma sincronização em andamento em outra aba pode terminar depois de o usuário desabilitar o addon.
- **A 0.3.0 não foi exercitada em instância real.** A cotação sem nota, o mês contado pela data, o preenchimento dos dois meses anteriores e o ícone têm testes de unidade e verificação de tipos, mas o container descartável foi removido antes dessa revisão; o comportamento do host com essas mudanças é o mesmo que a fase 5 validou para a 0.2.x (mesmas chamadas, mesmo formato de cotação, só sem `notes`).
- **Compatibilidade do SDK.** `minWealthfolioVersion` 3.14.0 impede a instalação em hosts anteriores à release de 2026-12-19; o caminho *pinned* sem `contributes` é documentado, mas o template oficial só cobre o caminho *lazy*.
- **Execução validada só no host web e no Chrome.** As fases 5 e 6 (2026-12-20) confirmaram na instância descartável o upsert e o id de `quotes.update`, o formato de `getHistory` e dos ativos alternativos, o recálculo do patrimônio, a aprovação de hosts e a carga do addon; o aplicativo desktop, outros navegadores e várias abas abertas seguem sem exercício.
- **Base FIPE.** Preço médio de mercado, não o preço do carro; ambiguidade de combustível, buracos de anos-modelo e entrada zero km exigem a validação de identidade; uma renumeração pela FIPE faria o addon parar de gravar em vez de gravar errado.
- **Data de compra opcional e conflitos com avaliações nativas.** Sem data de compra o veículo fica sem sincronizar até o usuário completá-la; no mês da compra, a cotação de compra costuma tornar o mês ignorado. A página precisa explicar os dois casos.

## 9. Questões abertas

1. **Container descartável removido.** `wf-fipe-poc` e o volume `wf-fipe-poc-data-5` foram removidos em 2026-12-20, a pedido do usuário, depois das fases 5 e 6. Para recriar: `docker run -d --name wf-fipe-poc --env-file /home/danilo/code/wealthfolio-fipe/.wf-fipe-poc.env -p 127.0.0.1:8098:8088 -v wf-fipe-poc-data-5:/data ghcr.io/wealthfolio/wealthfolio:3.14.0` (o arquivo `.wf-fipe-poc.env` continua no diretório do projeto, fora do git); a instância nasce vazia, sem perfil, extensão ou veículos, e o comando depende de autorização do usuário.
2. **Fases 1 a 7 concluídas (2026-12-20):** regras puras, adaptadores, executor e página implementados e validados na instância descartável; a 0.2.2 foi instalada pelo usuário na instância pessoal e, segundo ele, o valor atual do veículo foi atualizado pela extensão na primeira verificação. **[relatado pelo usuário]**
3. **Versão 0.3.0 pendente de validação em instância real:** as mudanças da seção 10 têm 143 testes de unidade e `tsc --noEmit` verdes, mas o container descartável já não existe. O caminho é o usuário instalar o zip na instância pessoal e relatar; a alternativa é recriar a instância descartável (item 1) para validar antes. **Concluído em 2026-12-22:** o usuário instalou a 0.3.0 na instância pessoal e relatou que funcionou. **[relatado pelo usuário]**
4. **Publicado no GitHub (2026-12-23).** O repositório `danilopopeye/wealthfolio-fipe` recebeu o push do `main` em 2026-12-22 (o remoto estava vazio); o CI concluiu com sucesso (45 s). Em 2026-12-23 a tag anotada e assinada `v0.3.1` disparou o workflow de Release, que também concluiu com sucesso (run 51340274917): gates, bundle, atestado de proveniência SLSA e a release do GitHub com o zip e as notas do CHANGELOG. **[testado: `gh run list`]** O usuário preferiu não levar o mesmo tratamento aos outros addons por enquanto.

As demais questões da revisão anterior estão fechadas na seção 7: identidade do addon, convenções, guarda móvel de 24 horas, espera de 30 minutos, 429 também para o botão manual e referência explícita.

## 10. Revisão de 2026-12-21 (versão 0.3.0): sem nota, mês contado pela data e janela gratuita

Depois de instalar a 0.2.2 na instância pessoal, o usuário pediu três ajustes. As decisões abaixo substituem o que dizem a seção 3.3 (proveniência), os passos 7.3 e 7.5 da seção 4.2, a seção 4.4, a linha de avaliação manual da tabela de 4.5, as linhas de proveniência, de classificação e de preservação das tabelas de 6.1 e 6.2 e as linhas correspondentes da seção 7; cada uma dessas passagens traz um aviso.

**Sem nota, sem marcador.** A cotação sai com `notes: null`. O host não guarda o autor de cotação nenhuma (tudo é `MANUAL`, e o id de toda cotação `MANUAL` é regenerado para `{assetId}_{data}_MANUAL`, como a fase 5 mostrou), então o addon não distingue a própria cotação de uma avaliação digitada pelo usuário, e não precisa: **um mês de referência conta como registrado quando o ativo já tem qualquer cotação na data em que a cotação dele cairia** (o dia 1º, ou a data de compra, se posterior). O addon só grava quando não há nada naquele dia, e nunca sobrescreve. A única cotação que o addon ainda nomeia é a **avaliação de compra**: na data de compra, uma cotação com valor igual ao preço de compra é a que o host grava ao cadastrar o ativo, e é o caso que merece explicação, porque o mês de uma compra depois do dia 1º fica sem cotação FIPE. Esse caso continua virando `skipped` com `MANUAL_QUOTE_PRESERVED`, agora com o texto "{{month}} não recebe cotação FIPE: o valor de compra datado em {{date}} continua valendo para esse mês". O caso `QUOTE_DATE_COLLISION` deixou de existir, porque dependia do marcador. Consequências aceitas: uma avaliação do usuário datada exatamente no dia 1º de um mês, ou na data de compra, faz aquele mês contar como registrado, e a FIPE só volta no mês seguinte; uma nota gravada pelas versões 0.2.x continua como está, porque o usuário preferiu não reescrever cotações antigas; uma data de compra no futuro (dado inválido) não grava nada, em vez de gravar cotação com data futura. **[decisão do usuário]** A alternativa "sobrescrever sempre" foi recusada: regravaria a cada verificação (cerca de 1 pedido por veículo por dia com o app aberto) e substituiria o valor de compra na data da compra. Um marcador na descrição do ativo é impossível: `alternativeAssets` é somente leitura no SDK 3.14.0 ("Read-only: creating/editing these is only available in the Wealthfolio UI"). **[código upstream]**

**Preenchimento da janela gratuita.** A FipeAPI sem token entrega o preço da referência vigente e das **duas anteriores**; três meses atrás responde 402 ("apenas assinantes pagos podem acessar o histórico de preços estendido"). **[testado em 2026-12-20, com `004278-1` `2006-1`: 340, 339 e 338 com 200; 337, 174, 59, 110 e 71 com 402]** A documentação confirma: sem token e com token gratuito a história cobre os últimos 3 meses; o plano Premium cobre 1 ano. Por isso importar o histórico até a data de compra não é possível sem plano pago, e nem o Premium vai além de um ano. O que a 0.3.0 faz: em cada verificação, depois do mês selecionado, o addon preenche os meses anteriores da janela que estiverem vazios, do mais recente para o mais antigo, até a data de compra e com as mesmas regras de data e de preservação. As referências vêm de `selectEarlierReferences`: cada mês é procurado **pelo mês do calendário** em `/references`, nunca pela posição na lista, que tem lacunas e códigos fora de ordem; um mês ausente da lista, ou listado sob dois códigos, não rende nada. O preenchimento é melhor esforço: uma recusa (402, 404), um preço de outro mês ou uma falha do host ao gravar encerram o preenchimento daquele veículo naquela execução sem falhar o veículo, e a falha do host vai para o log; só o limite de requisições encerra a execução inteira, porque todo outro pedido bateria no mesmo limite. Um mês que falhe volta a ser pedido na execução seguinte: no máximo 1 pedido por dia por veículo, por no máximo dois meses, até sair da janela. O estado não ganhou campo, porque um mês preenchido é reconhecido pela cotação na data. Numa associação nova, um veículo comprado há mais de dois meses custa 1 pedido de `/references` e 3 de preço; a partir daí, 1 pedido por mês.

**Ícone.** O item de sidebar usa `icon: 'car'`, um dos nomes fixos de ícones Phosphor duotone que o SDK aceita; a barra lateral é cromo do host e o addon não pode enviar o próprio ícone. Sem nome, o host desenhava um ícone neutro. **[código upstream]**

Validação: 143 testes de unidade, `tsc --noEmit` e `vite build` verdes; os ramos novos do executor e da seleção da janela foram provados por mutação (seis mutantes, todos mortos). A 0.3.0 **não foi exercitada em instância real**: o container descartável foi removido antes desta revisão. Os commits são `39bf285` (mês contado pela data), `0f23bc0` (sem nota), `1f87fde` (meses anteriores) e `c183457` (ícone).

## 11. Revisão de 2026-12-22: pnpm, CI, release e README

Depois de a 0.3.0 rodar na instância pessoal do usuário (relato dele: "funcionou"), o repositório foi levado ao padrão do Wealthfolio e dos addons irmãos, `wealthfolio-cdb` e `wealthfolio-brazil-treasury-direct`. **[testado: o monorepo 3.14.0 declara `packageManager: pnpm@10.34.9` e o guia oficial de addons roda todos os comandos com `pnpm`; o `bun` era escolha deste repositório]**

- **pnpm, Node 22 e vitest** (commit `a030a2f`): `packageManager` `pnpm@10.34.9`, a versão do monorepo do host; `.node-version` `22`; `vitest` no lugar de `bun:test`, com `import.meta.dirname` no lugar de `import.meta.dir`; `@types/bun` e `bun.lock` removidos. Os portões são os mesmos: `pnpm lint` (`tsc --noEmit`), `pnpm test` (144 testes) e `pnpm build`. O bundle continua com `scripts/package.py`, que precisa de Python 3 (o runner do GitHub tem). Localmente o pnpm só existe via corepack (`corepack pnpm …`), e por isso `pnpm bundle`, que chama `pnpm` dentro do script, só funciona com o pnpm no PATH.
- **Sincronização de versão** (commit `91a74ec`): `scripts/sync-version.mjs` copia a versão do `manifest.json` para o `package.json` durante o bundle, como no `wealthfolio-cdb`; o workflow de release confere o manifest com a tag.
- **CI** (`.github/workflows/ci.yml`, commit `b74a9ca`): cópia do irmão, com as ações fixadas por SHA, o pnpm do campo `packageManager`, o Node do `.node-version`, `pnpm install --frozen-lockfile`, lint, teste e build, mais o `pnpm bundle`, para uma quebra de empacotamento aparecer no pull request e não na tag.
- **Release** (`.github/workflows/release.yml`, commit `0e04fe3`): uma tag `vX.Y.Z` roda os portões de tipos e de testes, confere a versão do manifest com a tag, empacota, assina a proveniência SLSA com `actions/attest-build-provenance` e publica a release do GitHub com a seção correspondente do CHANGELOG. O `awk` da extração e a expressão da versão foram conferidos contra os arquivos deste repositório.
- **Licença** (commit `51c6672`): o arquivo `LICENSE` (MIT) que o `package.json` declarava desde o primeiro commit.
- **Rótulo do host** (commit `09f6a7c`): os textos em português mandavam para "Configurações → Addons"; o host chama a página de "Extensões" em português e de "Addons" em inglês. Corrigido, com um teste que fixa os dois rótulos.
- **README** (commit `cf553ac`): reescrito em inglês e em português (`README.pt-BR.md`), no formato do treasury-direct, para quem instala o addon; cada rótulo citado é um que apareceu no host em execução.
- **Repositório**: `danilopopeye/wealthfolio-fipe`, criado pelo usuário em 2026-12-22. O repositório local não tinha remoto até aqui.
