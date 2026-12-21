# Investigação técnica: addon de veículos pela Tabela FIPE

Registro de evidências da investigação de viabilidade (2026-12-19) e da revisão de arquitetura que a sucedeu. As decisões da primeira versão e o plano de implementação estão em [`fipe-implementation-plan.md`](fipe-implementation-plan.md); este documento guarda o que foi apurado, com o nível de evidência de cada afirmação:

- **[testado]**: verificado por execução nesta investigação; o payload está em [`docs/samples/`](samples/README.md).
- **[código upstream]**: inferido pela leitura do código do host na tag `v3.14.0` de `wealthfolio/wealthfolio` (checagens pontuais em `v3.9.0` e `v3.12.0`); não foi executado contra uma instância real do Wealthfolio.
- **[não verificado]**: sem evidência direta.
- **[decisão]**: escolha arquitetural, tomada na revisão ou confirmada com o usuário.

Nenhum arquivo de implementação foi criado, nenhum addon existente foi modificado e nenhum dado de nenhuma instância do Wealthfolio foi lido ou alterado.

## Resumo

- **Viável.** Um addon *pinned* associa cada veículo (ativo alternativo nativo do tipo `vehicle`) a uma entrada FIPE e grava uma cotação `MANUAL` por mês de referência no histórico nativo, com upsert pela chave natural (ativo, dia UTC, `MANUAL`).
- **`fipeCode + modelYear` não identifica univocamente um veículo.** Faltam o tipo de veículo (carro, moto ou caminhão, que define o caminho da API) e o combustível. A identidade é (tipo, código FIPE, `yearId`), com `yearId` no formato `YYYY-F`, por exemplo `1999-1`.
- **O exemplo do briefing original não existe.** `004278-1` é um GM Corsa Sedan Classic Spirit 1.6 8V Aut com os anos-modelo 2005 e 2006 somente; `2014-3` devolve HTTP 404.
- **A referência mensal não é o maior código.** A lista de `/references` tem códigos com lacunas e fora de ordem cronológica; a referência vigente é a de mês mais recente, e o preço só é gravado quando o `referenceMonth` da resposta coincide com ela.
- **A data da cotação não pode ser anterior à compra.** O patrimônio líquido não corta pela data de compra, e `quotes.update` sobrescreve a avaliação manual que existir na mesma data. A regra é `quoteDate = max(referenceDate, purchaseDate)` com conferência do histórico antes de gravar.
- **FipeAPI atende ao caso de uso.** Respostas JSON com status HTTP corretos, sem token (500 requisições por dia, contando só as que não vêm do cache da CDN). Não é serviço oficial da FIPE.
- **Sem token, a FipeAPI só precifica o mês vigente e os dois anteriores.** Do terceiro mês para trás o endpoint de preço responde 402; o histórico até a compra exige plano pago e, nem assim, passa de um ano. **[testado, 2026-12-20]**
- **O site oficial da FIPE também responde** a um POST simples sem token e devolve os mesmos valores, mas é uma API interna sem contrato, os erros chegam como HTTP 200 e a FIPE declara que não oferece API. Fica registrado como alternativa futura.
- **Não há agendamento no Addon SDK**, e o host descarta o addon se `enable()` não resolver em 10 segundos. A atualização é oportunista: no arranque do app, ao abrir a página do addon e por botão.

## 1. Achados de arquitetura

### 1.1 Veículo como ativo alternativo nativo

Desde o SDK 3.9.0 o Wealthfolio tem ativos alternativos (property, vehicle, collectible, precious metal, liability, other) fora das contas de investimento. Na tag `v3.14.0` (`crates/core/src/assets/alternative_assets_service.rs`) o modelo é "só ativo + cotações": sem conta e sem atividades. **[código upstream]**

Criação pela interface: o formulário rápido exige o valor atual e a data do valor (padrão: hoje) e aceita preço e data de compra opcionais (`apps/frontend/src/pages/asset/alternative-assets/components/alternative-asset-quick-add-schema.ts`). `create_alternative_asset` cria o ativo com `quote_mode: MANUAL` e grava até duas cotações manuais: a **cotação de compra**, somente quando preço e data de compra foram informados, com `timestamp` na data de compra às 12:00 UTC e valor igual ao preço de compra, e a **cotação inicial de valor**, na data do valor informada, também às 12:00 UTC. As duas têm `data_source: MANUAL` e `id` UUID gerado na hora. **[código upstream]**

A data de compra pode ser incluída ou alterada depois, na folha de detalhes do ativo (`asset-details-sheet.tsx`, gravada em `metadata.purchase_date`); `update_asset_details` recria a cotação de compra quando preço ou data mudam. **[código upstream]**

No patrimônio líquido (`crates/core/src/portfolio/net_worth/net_worth_service.rs`) o ativo alternativo entra com quantidade 1 e o valor da última cotação cujo dia seja menor ou igual à data calculada, convertida para a moeda-base pela tabela de câmbio do host. **Não há corte pela data de compra**: uma cotação anterior à compra faz o ativo aparecer no patrimônio daquele período. A listagem de holdings usa a última cotação com dia menor ou igual a hoje, ignorando cotações futuras. O Health Center só marca a avaliação como desatualizada depois de 90 dias (`STALENESS_THRESHOLD_DAYS`). **[código upstream]**

`ctx.api.alternativeAssets.getAll()` é somente leitura e devolve `kind` em minúsculas (`"vehicle"`), valores monetários como string e `purchaseDate` como `YYYY-MM-DD`, tanto no desktop quanto no servidor web (`apps/tauri/src/commands/alternative_assets.rs`, `apps/server/src/api/alternative_assets.rs`). **[código upstream]**

Tratar o carro como ativo de renda variável em uma conta, com uma atividade `BUY` de quantidade 1, também funcionaria com `quotes.update`, mas exige conta, atividade e permissões extras e polui holdings e alocação. Foi descartado na revisão. **[decisão]**

### 1.2 Cotações manuais: upsert, identificador e prioridade

Semântica de `ctx.api.quotes` apurada em `crates/core/src/quotes/service.rs`, `crates/storage-sqlite/src/market_data/repository.rs`, `apps/server/src/api/market_data.rs` e `apps/tauri/src/commands/market_data.rs`. **[código upstream]**

- **É upsert, não inserção.** `save_quote` procura a linha por (`asset_id`, `day`, `source`), reusa o `id` existente e faz `REPLACE INTO`. A chave natural de idempotência é (ativo, dia UTC, fonte).
- **O `id` é regenerado para `MANUAL`.** `update_quote` recalcula o id como `{assetId}_{YYYY-MM-DD}_MANUAL` e, se o `id` enviado for diferente, apaga primeiro a cotação com o id enviado. Um id arbitrário pode fazer o host apagar outra cotação; o addon deve enviar sempre o id determinístico da própria cotação.
- **Avaliações criadas pela interface são sobrescritas na mesma data.** Como as cotações manuais nativas têm id UUID, um `quotes.update` no mesmo dia localiza a linha pela chave natural, reusa o UUID e substitui valor e `notes`. O host não oferece "gravar somente se não existir"; preservar avaliações de terceiros é responsabilidade do addon, que precisa conferir `getHistory` antes de gravar.
- **Todos os campos são obrigatórios** no `Quote` do Rust (`crates/core/src/quotes/model.rs`), inclusive `id`, `createdAt` e `volume`.
- **`MANUAL` tem prioridade máxima** na escolha da cotação do dia, e a sincronização de provedores pula os dias que já têm cotação manual.
- **`quotes.update` não valida se o ativo existe**: grava a cotação do mesmo jeito, deixando uma cotação órfã.
- **`getHistory` devolve todas as cotações do ativo**, de todas as fontes, com a moeda reconciliada com a do ativo.
- **Depois de `quotes.update` o host recalcula o portfólio** no desktop e no servidor; gráficos e patrimônio se atualizam sem ação adicional.

### 1.3 Ciclo de vida: sem agendamento e com prazo de carga

O Addon SDK não tem API de agendamento: nada de cron, timer do host ou tarefa em segundo plano (conferido em `packages/addon-sdk/src/host-api.ts`, `types.ts`, README e `docs/addons/` da tag `v3.14.0`). O código do addon roda em um iframe do frontend e só existe com o app aberto. **[código upstream]**

O host tem dois modos de ativação (`apps/frontend/src/addons/addons-core.ts` e `activation-coordinator.ts`, iguais em `v3.9.0`, `v3.12.0` e `v3.14.0`): addon que declara `contributes.routes` é *lazy* e só executa `enable()` na primeira visita à rota; addon sem `contributes.routes` é *pinned* e executa `enable()` em todo arranque do app, podendo registrar rota e item de sidebar em tempo de execução com `ctx.router.add({ path: '/addons/<id>', component })` e `ctx.sidebar.addItem({ id, label, route: '/addons/<id>' })`, como documenta `docs/addons/addon-api-reference.md`. **[código upstream]**; o registro em tempo de execução sem `contributes` **não foi exercitado em execução** nesta investigação. **[não verificado]**

**Prazo de carga.** O sandbox só avisa `loaded` depois que `enable()` resolve (`addon-sandbox-entry.tsx`), e o host encerra o runtime se isso não acontecer em 10 segundos (`LOAD_TIMEOUT_MS = 10_000`, igual na 3.9.0, 3.12.0 e 3.14.0). Um único pedido de rede pode levar os 10 segundos padrão do broker, então **`enable()` não pode aguardar rede**. As demais chamadas de API não dependem da fase da carga (`handleApiCall` só restringe `openExternal` e `startRedirectFlow`), logo `network.request`, `storage`, `alternativeAssets` e `quotes` podem ser usados a partir de `enable()`, desde que sem `await`. O limite de renderização de rota é de 10 segundos e o de desativação, de 1 segundo. **[código upstream]**

**Consequência para o projeto.** `enable()` precisa separar inicialização de sincronização: registrar rota e sidebar, disparar a sincronização sem aguardá-la e devolver um `disable()` que impeça uma operação pendente de gravar depois da desativação. "Resolver sem aguardar rede" vira critério de aceite da primeira fase. A combinação de addon *pinned* sem `contributes` com registro dinâmico de rota é objetivo da primeira versão, condicionada a uma prova de conceito em ambiente descartável; se falhar, a alternativa é ativação *lazy* com sincronização ao abrir a página e por botão. **[decisão]**

**Modo dev de addons só existe em build de desenvolvimento.** O carregamento por servidor de desenvolvimento (`wealthfolio-addon dev`) exige `import.meta.env.DEV` (`apps/frontend/src/addons/addons-loader.ts`), de modo que não se aplica à imagem publicada: nela o addon entra como pacote zip instalado pela interface, e os hosts precisam de aprovação explícita. A imagem é publicada em `ghcr.io/wealthfolio/wealthfolio` com as tags de semver sem o `v` (`3.14.0`), `3.14` e `latest` (workflow `docker-publish.yml`), escuta na porta 8088 com os dados em `/data`, e recusa iniciar sem autenticação em endereço que não seja de loopback, salvo `WF_AUTH_REQUIRED=false` (`compose.yml`, `Dockerfile`, `apps/server/src/config.rs`). **[código upstream]**

**Prova de conceito (2026-12-20, instância descartável 3.14.0).** Addon sem `contributes` instalado como zip: item de sidebar e rota registrados em tempo de execução apareceram no arranque; `enable()` resolveu e a operação assíncrona executou depois; o armazenamento do addon persistiu entre recargas. Desabilitar o addon na mesma aba parou o runtime e abortou uma tarefa pendente de 20 segundos. Em outra aba, porém, a página do addon aberta continuou executando e gravando até ser recarregada: no modo web, o toggle recarrega os addons só na aba onde foi acionado. **[testado em instância descartável]**

O sandbox tem CSP sem acesso direto à rede; toda saída passa pelo broker.

### 1.4 Alternativas avaliadas

| Alternativa | Como funciona | Complexidade | Confiabilidade | Dependências e limites | Situação |
| --- | --- | --- | --- | --- | --- |
| A. Só o valor mais recente | `GET /references` e `GET /cars/{fipeCode}/years/{yearId}` uma vez por mês | Baixa: dois endpoints, funções puras | Alta: JSON, status HTTP reais, cache de CDN, contrato documentado | FipeAPI, 500 req/dia sem token (irrelevante nesse volume) | **Adotada na primeira versão** |
| B. Importar o histórico da FipeAPI | `GET .../history` uma vez por veículo | Baixa: um endpoint a mais | Média: a profundidade varia (3 meses no gratuito, observado também 12 numa resposta de cache) | Mesma dependência de A; sem garantia de profundidade | **Parcialmente adotada na 0.3.0**: sem token, `?reference=` no endpoint de preço atende o mês vigente e os dois anteriores, e o terceiro já responde 402 **[testado em 2026-12-20]**, então cada verificação preenche esses dois meses; a história até a compra continua adiada, e nem o plano Premium passa de um ano (plano, seção 10) |
| C. Endpoints internos do site oficial | `POST veiculos.fipe.org.br/api/veiculos/ConsultarValorComTodosParametros` | Média: outro formato (PascalCase, formulário), erros sem status | Média: sem contrato nem versionamento, atrás da Cloudflare | Nenhum limite publicado; a FIPE declara que não oferece API e proíbe download em massa; risco de bloqueio | **Adiada**: sem contrato público, pode mudar sem aviso |
| D. Custom provider apontando para a FipeAPI | Fonte JSON em Settings → Market Data com `pricePath: $.price` e `locale: pt` | Baixa configuração, sem addon | Alta para o preço, baixa para a semântica | A cotação fica datada no momento do sync (linhas diárias), não no mês de referência; exige ativo de renda variável em conta | **Descartada**: data e representação erradas |
| E. API própria como proxy da FIPE | `wealthfolio-brazil-api` servindo o custom provider | Alta: mais um serviço | Média | Mesmo defeito de data de D; os termos da FipeAPI proíbem redistribuir o acesso sem autorização escrita | **Descartada** |
| F. Token da FipeAPI e cofre de segredos | `X-Subscription-Token` guardado em `ctx.api.secrets` | Média: permissão de alto risco | Alta | Dobra a cota (1.000/dia) e ignora o cache da CDN; desnecessário para um pedido por veículo por mês | **Adiada** |
| G. Gatilho por `events.market.onSyncComplete` | Escutar o evento com guarda diária | Baixa | Alta | Exige a permissão `events`; só ajuda sessões abertas por muitos dias | **Adiada** |
| H. Motocicletas e caminhões | Mesmo fluxo em `/motorcycles` e `/trucks` | Baixa | Alta | O código FIPE não indica o tipo; exige o campo na configuração | **Adiada** |

A alternativa C foi testada e funciona hoje (seção 3.7), o que a torna barata de retomar. A D foi avaliada pela leitura do `CustomScraperProvider` (`crates/core/src/quotes/custom_scraper_provider.rs`): o parser de números aceita `locale` iniciado em `pt` e trata `R$ 39.278,00` corretamente, mas a data da cotação é o instante da consulta quando o campo de data não é parseável, e `referenceMonth` ("dezembro de 2026") não é parseável pelo `chrono`. **[código upstream]**

### 1.5 Versões do Wealthfolio e do SDK

O diretório do projeto (`wealthfolio-fipe`) não tem `manifest.json`, `package.json` nem `node_modules`. Os projetos irmãos de `/home/danilo/code` mostram duas baselines em uso:

| Projeto irmão | `sdkVersion` | `minWealthfolioVersion` | `@wealthfolio/addon-sdk` |
| --- | --- | --- | --- |
| `wealthfolio-brazil-addon` | 3.11.0 | 3.12.0 | `^3.12.0` |
| `wealthfolio-brazil-treasury-direct` 1.3.1 | 3.8.0 | 3.8.0 | `^3.8.0` |
| `wealthfolio-brazil-investment-funds` 0.1.0 | 3.8.0 | 3.8.0 | `^3.8.0` |
| `wealthfolio-cdb` 1.7.6 | 3.8.0 | 3.8.0 | `^3.8.0` |

**Versão estável disponível.** O npm publica `@wealthfolio/addon-sdk`, `@wealthfolio/addon-dev-tools` e `@wealthfolio/ui` na 3.14.0 (tag `latest`, publicada em 2026-12-18T20:40Z; a 3.13.1 é de 2026-11-19). O GitHub tem a release estável `v3.14.0` publicada em 2026-12-19T03:55Z, depois de `v3.14.0-beta.1`. **[testado, em 2026-12-19]**

**Pacote 3.14.0 examinado.** O tarball npm de `@wealthfolio/addon-sdk@3.14.0` contém `StorageAPI`, `NetworkAPI` com `timeoutSecs` e `getApprovedHosts`, `AlternativeAssetsAPI`, `AlternativeAssetHolding` e o tipo `Quote` com os mesmos campos do código-fonte da tag `v3.14.0`. O template de `@wealthfolio/addon-dev-tools@3.14.0` já declara `sdkVersion` e `minWealthfolioVersion` `3.14.0` e `@wealthfolio/addon-sdk` e `@wealthfolio/ui` `^3.14.0`, com `lucide-react` `^1.70.0`. **[testado, nesta revisão]** A primeira passagem da investigação tinha examinado os pacotes npm só até a 3.13.1 e usado o clone da tag para a 3.14.0; a coluna 3.14.0 da matriz abaixo foi reconferida no tarball.

**Versão instalada no ambiente.** Não há Wealthfolio instalado nesta máquina (sem binário no `PATH`, sem pacote `dpkg`, `flatpak` ou `snap`, sem processo rodando). O stack em `/home/danilo/code/stacks/wealthfolio/compose.yaml` usa a imagem `ghcr.io/wealthfolio/wealthfolio:latest`, que segue a release estável a cada pull. A versão efetivamente rodando na instância do usuário é 3.14.0 **segundo o usuário**; não foi medida por esta investigação. **[não verificado]**

**Recurso por versão do SDK**, conferido nos `.d.ts` de cada pacote publicado:

| Recurso | 3.8.0 | 3.9.0 | 3.12.0 | 3.13.1 | 3.14.0 |
| --- | --- | --- | --- | --- | --- |
| `ctx.api.storage` | sim | sim | sim | sim | sim |
| `ctx.api.network.request` | sim | sim | sim | sim | sim |
| `NetworkRequest.timeoutSecs` | não | sim | sim | sim | sim |
| `ctx.api.alternativeAssets.getAll` | não | sim | sim | sim | sim |
| `ctx.api.network.getApprovedHosts` | não | não | não | não | sim |
| Código de erro `ADDON_HOST_NOT_APPROVED` | não | não | não | não | sim |
| `contributes.routes` (ativação lazy) | sim | sim | sim | sim | sim |
| Tipo `Quote` | idêntico em 3.8.0, 3.12.0, 3.13.1 e 3.14.0 | | | | |

**O que a primeira versão exige.** Armazenamento e `network.request` existem em todas; `timeoutSecs` e `alternativeAssets.getAll` exigem 3.9.0. Só `network.getApprovedHosts` e o código de erro `ADDON_HOST_NOT_APPROVED` são exclusivos da 3.14.0, e servem apenas para explicar ao usuário que o host ainda não foi aprovado. O mínimo real do escopo é, portanto, a 3.9.0.

**Como o host aplica as versões.** `minWealthfolioVersion` é obrigatório no sentido de bloquear: `enforce_min_wealthfolio_version` recusa a instalação e a ativação com `ADDON_NEEDS_NEWER_VERSION` quando o host é mais antigo (`crates/core/src/addons/service.rs`). `sdkVersion` é só informativo: o frontend registra um aviso quando difere do SDK do host e segue o carregamento. **[código upstream]**

**Decisão confirmada com o usuário (duas vezes):** baseline 3.14.0, ou seja, `sdkVersion` `3.14.0`, `minWealthfolioVersion` `3.14.0` e `@wealthfolio/addon-sdk` `^3.14.0`, porque o host rodando é 3.14.0 e essa é a combinação que o template oficial publica. O custo é o addon não instalar em hosts mais antigos que a release de 2026-12-19. **[decisão]**

## 2. Endpoints testados

Base da FipeAPI: `https://fipe.parallelum.com.br/api/v2`. Todas as chamadas foram `GET` sem token, feitas com `curl` em 2026-12-19. "Uso na primeira versão" indica o que o addon chama; o resto fica como evidência.

| Método e caminho | Status obtidos | Uso na primeira versão | Amostra |
| --- | --- | --- | --- |
| `GET /references` | 200 | Sim: referência vigente | `fipe/references.json` |
| `GET /cars/{fipeCode}/years` | 200, 404 | Sim: resolver o `yearId` na associação | `fipe/cars-004278-1-years.json`, `fipe/cars-005078-4-years.json`, `fipe/error-404-code-not-found.json` |
| `GET /cars/{fipeCode}/years/{yearId}` | 200, 404 | Sim: preço do mês vigente | `fipe/cars-004278-1-years-2006-1.json`, `fipe/error-404-year-not-found.json` |
| `GET /cars/{fipeCode}/years/{yearId}?reference={code}` | 200, 400 | Sim: preço pedido pelo código da referência selecionada | `fipe/cars-004278-1-years-2006-1-reference-339.json`, `fipe/cars-005078-4-years-1999-1-reference-340.json`, `fipe/cars-004278-1-years-2006-1-reference-338.json`, `fipe/error-400-invalid-reference.json` |
| `GET /cars/{fipeCode}/years/{yearId}?reference={código de três meses atrás ou mais}` | 402 | Não: só assinantes | `fipe/error-402-extended-history.json` (mesmo corpo) |
| `GET /cars/{fipeCode}/years/{yearId}/history` | 200, 402 | Não (histórico adiado) | `fipe/cars-004278-1-years-2005-1-history.json`, `fipe/error-402-extended-history.json` |
| `GET /motorcycles/{fipeCode}/years` e `.../years/{yearId}` | 200 | Não (tipos adiados) | `fipe/motorcycles-811147-2-years.json`, `fipe/motorcycles-brands-80-models-8071-years-2018-5.json` |
| `GET /cars/brands`, `/cars/brands/{brand}/models`, `/cars/brands/{brand}/models/{model}/years`, `.../years/{yearId}` | 200 | Não: só para achar amostras | `fipe/cars-brands-21-models-505-years.json`, `fipe/cars-brands-59-models-5586-years-2014-3.json` |
| `GET /trucks/brands` | 200 | Não | não gravada |
| `GET /cars/{fipeCode}` sem `/years` | 404 `{"error":"Not Found"}` | Não | `fipe/error-404-route-not-found.json` |
| `POST veiculos.fipe.org.br/api/veiculos/ConsultarTabelaDeReferencia` | 200 | Não (adiado) | `fipe-official/ConsultarTabelaDeReferencia.json` |
| `POST .../ConsultarValorComTodosParametros` | 200 | Não (adiado) | `fipe-official/ConsultarValorComTodosParametros.json` |
| `POST .../ConsultarAnoModeloPeloCodigoFipe` | 200 | Não (adiado) | `fipe-official/ConsultarAnoModeloPeloCodigoFipe-005078-4.json` |

A página de referência da API (`https://fipe.api.br/docs/api`) é um visualizador OpenAPI renderizado no navegador; a especificação bruta não está em `/docs/openapi.json` nem em `/docs/api.md` (404). O conteúdo completo da documentação veio de `https://fipe.api.br/docs/llms-full.txt`.

### 2.1 Códigos de retorno observados na FipeAPI

| Status | Corpo | Quando |
| --- | --- | --- |
| 200 | objeto ou lista JSON | sucesso |
| 400 | `{"error":"referência inválida"}` | `reference` desconhecido (testado com 99999) |
| 401 | `{"error":"token de assinatura inválido. Você pode obter um token gratuito em: https://fipe.api.br"}` | `X-Subscription-Token` inválido, só quando a resposta não vem do cache |
| 402 | `{"error":"apenas assinantes pagos podem acessar o histórico de preços estendido. ..."}` | `?reference=` no endpoint de histórico; em 2026-12-20 observado também no endpoint de preço, sem token, do terceiro mês atrás para trás (337, 174, 59, 110 e 71 com 402, contra 340, 339 e 338 com 200); status não documentado |
| 404 | `{"error":"veículo não encontrado para a referência informada"}` | ano, combustível ou `yearId` inexistente sob um código válido |
| 404 | `{"error":"recurso não encontrado para a referência informada"}` | código FIPE desconhecido ou malformado, tipo de veículo errado |
| 404 | `{"error":"Not Found"}` | rota inexistente |
| 429 | não testado | cota diária esgotada (documentação) |

Toda mensagem de erro é JSON com a chave `error` em português, e não é estável: o addon deve ramificar pelo status HTTP, nunca pelo texto.

## 3. Exemplos reais de request e response

### 3.1 Referências

```http
GET https://fipe.parallelum.com.br/api/v2/references
```

```json
[{"code":"340","month":"dezembro/2026"},{"code":"339","month":"novembro/2026"},{"code":"338","month":"outubro/2026"}]
```

A lista completa tem 312 entradas. Hoje a primeira é a mais recente, mas a lista **não é estritamente decrescente**: há `274` setembro/2021 depois de `278` outubro/2021, e no trecho de códigos 100 a 116 o maior código é `116` (junho/2005) enquanto o mês mais recente é `111` (dezembro/2005). Os códigos têm lacunas e vêm como string; nenhuma data de mês se repete na lista. **[testado]**

### 3.2 Anos de um código FIPE

```http
GET https://fipe.parallelum.com.br/api/v2/cars/004278-1/years
```

```json
[{"code":"2005-1","name":"2005 Gasolina"},{"code":"2006-1","name":"2006 Gasolina"}]
```

### 3.3 Preço do mês vigente

```http
GET https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1
```

```json
{"vehicleType":1,"price":"R$ 17.199,00","brand":"GM - Chevrolet","model":"Corsa Sed Clas.Spirit 1.6MPFI VHC 8V Aut","modelYear":2006,"fuel":"Gasolina","codeFipe":"004278-1","referenceMonth":"dezembro de 2026","fuelAcronym":"G"}
```

Campos retornados: `vehicleType` (1 carro, 2 moto), `price` (texto formatado em pt-BR, com espaço ASCII simples entre `R$` e o número), `brand`, `model`, `modelYear` (número; `32000` para zero km), `fuel` (rótulo: Gasolina, Álcool, Diesel, Híbrido, Flex observados), `codeFipe`, `referenceMonth` ("mês de ano", em português), `fuelAcronym`. Não há campo de data, moeda nem código da referência na resposta de preço.

Com `?reference=339` o mesmo `yearId` devolve `"price":"R$ 17.322,00"` e `"referenceMonth":"novembro de 2026"`, o que confirma que o identificador é estável entre referências. Com `?reference=338` (outubro de 2026) devolve `"price":"R$ 17.480,00"` e `"referenceMonth":"outubro de 2026"`; com `?reference=337`, e com 174 (janeiro/2015), 59 (janeiro/2010), 110 (janeiro/2005) e 71 (julho/2001), responde 402. Sem token a janela é o mês vigente e os dois anteriores; a documentação lista os últimos 3 meses para o plano gratuito e para o token gratuito, e 1 ano para o Premium. **[testado, 2026-12-20]** Com `?reference=340` (a referência vigente) a resposta é a do mês corrente, e a primeira chamada foi `MISS` na CDN enquanto a repetição foi `HIT`: cada query string é um objeto de cache próprio. **[testado]**

### 3.4 Histórico

```http
GET https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2005-1/history
```

```json
{"vehicleType":1,"brand":"GM - Chevrolet","model":"Corsa Sed Clas.Spirit 1.6MPFI VHC 8V Aut","modelYear":2005,"fuel":"Gasolina","codeFipe":"004278-1","fuelAcronym":"G","priceHistory":[{"price":"R$ 14.800,00","month":"dezembro de 2026","reference":"340"},{"price":"R$ 15.337,00","month":"novembro de 2026","reference":"339"},{"price":"R$ 15.477,00","month":"outubro de 2026","reference":"338"}]}
```

A resposta não tem `price` nem `referenceMonth` no topo, só `priceHistory`, ordenada da mais recente para a mais antiga. Cada referência mensal é identificada de forma única por `reference` (o código de `/references`). A profundidade varia: três respostas trouxeram 3 entradas (o documentado para o plano gratuito) e uma, servida de um cache HIT da CDN, trouxe 12 (dezembro/2026 a janeiro/2026) porque o objeto foi populado pelo pedido de outro cliente, possivelmente de um plano pago. **[testado]**

### 3.5 Erros

```http
GET https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2014-3
```

```json
{"error":"veículo não encontrado para a referência informada"}
```

### 3.6 Cabeçalhos de limite e de cache

Resposta de `GET /cars/004278-1/years` (cache HIT), no arquivo `samples/fipe/response-headers-example.txt`:

```http
x-ratelimit-limit: 1000
x-ratelimit-remaining: 999
x-ratelimit-reset: 86400
x-throttle-limit: 50
x-throttle-remaining: 49
x-throttle-used: 1
x-throttle-reset: 1796818816
cache-control: max-age=2073600
cf-cache-status: HIT
```

Nas respostas de sucesso que foram buscar a origem (MISS ou EXPIRED) os valores eram `x-ratelimit-limit: 500` e `x-ratelimit-remaining` decrescendo a cada pedido (499, 498, 497, até 485 ao fim da sessão). Nas respostas cacheadas o contador vinha do pedido que populou o cache (999, 416, 495), ou seja, a cota só é consumida quando a CDN não tem o objeto. `x-ratelimit-reset` é o tempo em segundos até a janela reiniciar (86399 e 85541 observados no meio da janela). `x-throttle-reset` era 60 segundos depois da data de origem do objeto, o que indica um limite de 50 requisições por minuto na origem. `cache-control: max-age=2073600` equivale a 24 dias. **[testado]**

### 3.7 Site oficial da FIPE

```http
POST https://veiculos.fipe.org.br/api/veiculos/ConsultarValorComTodosParametros
Content-Type: application/x-www-form-urlencoded

codigoTabelaReferencia=340&codigoMarca=&codigoModelo=&codigoTipoVeiculo=1&anoModelo=2006&codigoTipoCombustivel=1&tipoVeiculo=carro&modeloCodigoExterno=004278-1&tipoConsulta=codigo
```

```json
{"Valor":"R$ 17.199,00","Marca":"GM - Chevrolet","Modelo":"Corsa Sed Clas.Spirit 1.6MPFI VHC 8V Aut","AnoModelo":2006,"Combustivel":"Gasolina","CodigoFipe":"004278-1","MesReferencia":"dezembro de 2026 ","Autenticacao":"jtzrw7gbhqy1","TipoVeiculo":1,"SiglaCombustivel":"G","DataConsulta":"sábado, 19 de dezembro de 2026 17:48"}
```

O mesmo valor da FipeAPI. `codigoTipoVeiculo` é 1 para carro, 2 para moto e 3 para caminhão; `tipoVeiculo` é `carro`, `moto` ou `caminhao`; `tipoConsulta=codigo` consulta pelo código FIPE com `modeloCodigoExterno`, `anoModelo` e `codigoTipoCombustivel`. `MesReferencia` vem com espaço ao final e `DataConsulta` em texto formatado em português. **[testado]**

Funcionou sem cookie, `Referer`, `Origin` nem User-Agent de navegador. A única exigência observada é que o POST tenha `Content-Length`, mesmo que zero: um POST sem o cabeçalho devolve 411 e um POST com corpo de formulário vazio devolve a página 404 genérica do ASP.NET (ambas em `samples/fipe-official/`). Com `codigoTabelaReferencia=339` a resposta traz novembro com `"Valor":"R$ 17.322,00"`, o que permite buscar qualquer mês do passado, um pedido por mês. **[testado]**

```http
POST https://veiculos.fipe.org.br/api/veiculos/ConsultarValorComTodosParametros
...
modeloCodigoExterno=000000-0
```

```json
{"codigo":"0","erro":"nadaencontrado"}
```

O "não encontrado" chega como **HTTP 200**, sem status de erro.

## 4. Contratos e tipos relevantes do SDK

A página pública `https://wealthfolio.app/docs/addons/api-reference/` está desatualizada em relação ao SDK publicado: documenta `quotes.update('AAPL', { symbol, price, date })` e `ctx.api.assets.updateDataSource`, que não existem, e não menciona Network, Storage, Secrets nem Alternative Assets. A fonte da verdade são os `.d.ts` do pacote e o código do host. **[testado]**

### 4.1 Cotações

```ts
// packages/addon-sdk/src/data-types.ts e host-api.ts, iguais em 3.8.0, 3.12.0, 3.13.1 e 3.14.0
export interface Quote {
  id: string;
  createdAt: string;
  dataSource: string;
  timestamp: string; // data e hora UTC; o dia (coluna `day`) é a data UTC deste campo
  assetId: string;
  open: number;
  high: number;
  low: number;
  volume: number;
  close: number;
  adjclose: number;
  currency: string;
  notes?: string | null;
}

export interface QuotesAPI {
  update(assetId: string, quote: Quote): Promise<void>;
  getHistory(assetId: string): Promise<Quote[]>;
}

export const DataSource = { YAHOO: 'YAHOO', MANUAL: 'MANUAL' } as const;
```

A semântica no host está na seção 1.2.

### 4.2 Rede

```ts
// packages/addon-sdk/src/host-api.ts
export interface NetworkRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  auth?: { type: 'bearer' | 'basic'; secretKey: string };
  timeoutSecs?: number; // desde 3.9.0; padrão 10, máximo 120
}

export interface NetworkResponse {
  status: number;
  headers: Record<string, string>; // nomes em minúsculas
  body: string; // UTF-8 com perdas
}

export interface NetworkAPI {
  request(request: NetworkRequest): Promise<NetworkResponse>;
  getApprovedHosts(): Promise<string[]>; // desde 3.14.0
}
```

Regras do broker (`crates/core/src/addons/network.rs`). **[código upstream]**

- Só HTTPS, sem credenciais na URL, sem redirecionamentos (um 3xx volta como resposta).
- O host tem de estar em `network.allowedHosts` no manifest (exato ou `*.dominio`) **e** aprovado pelo usuário nas configurações do addon. Sem aprovação a chamada rejeita com erro cujo `code` é `ADDON_HOST_NOT_APPROVED` na 3.14.0. Em modo dev todos os hosts declarados são aprovados.
- Headers de pedido bloqueados: `connection`, `content-length`, `cookie`, `host`, `origin`, `proxy-authorization`, `referer`, `te`, `trailer`, `transfer-encoding`, `upgrade`. `Authorization` só via `auth.secretKey`. Headers customizados como `X-Subscription-Token` são permitidos.
- Timeout padrão de 10 segundos, corpo de pedido de até 1 MiB e de resposta de até 2 MiB.
- Qualquer status HTTP resolve com `{ status, headers, body }`; o addon precisa tratar 4xx e 5xx. Só falhas de transporte, limite, validação e aprovação rejeitam.

Manifest da primeira versão (formas aceitas pelo host em `crates/core/src/addons/service.rs` e `models.rs`; o host também aceita a forma legada com `functions` como lista de strings). `storage`, `logger`, `toast`, `query` e `ui` são capacidades baselines e não devem ser declaradas. **[decisão]**

```json
{
  "sdkVersion": "3.14.0",
  "minWealthfolioVersion": "3.14.0",
  "network": { "allowedHosts": ["fipe.parallelum.com.br"] },
  "permissions": [
    {
      "category": "alternative-assets",
      "functions": [{ "name": "getAll", "isDeclared": true, "isDetected": false }],
      "purpose": "Listar os veículos cadastrados como ativos alternativos"
    },
    {
      "category": "quotes",
      "functions": [
        { "name": "getHistory", "isDeclared": true, "isDetected": false },
        { "name": "update", "isDeclared": true, "isDetected": false }
      ],
      "purpose": "Ler as avaliações já registradas e gravar a avaliação mensal FIPE"
    },
    {
      "category": "network",
      "functions": [{ "name": "request", "isDeclared": true, "isDetected": false }],
      "purpose": "Consultar preços da Tabela FIPE em fipe.parallelum.com.br"
    }
  ]
}
```

### 4.3 Ativos alternativos

```ts
// packages/addon-sdk/src/host-api.ts (desde 3.9.0) e data-types.ts
export interface AlternativeAssetsAPI {
  getAll(): Promise<AlternativeAssetHolding[]>;
}

export interface AlternativeAssetHolding {
  id: string;
  kind: string; // "vehicle", "property", "collectible", "precious", "liability", "other"
  name: string;
  symbol: string;
  currency: string;
  marketValue: string;
  purchasePrice?: string | null;
  purchaseDate?: string | null; // YYYY-MM-DD
  unrealizedGain?: string | null;
  unrealizedGainPct?: string | null;
  valuationDate: string; // RFC 3339
  metadata?: Record<string, unknown> | null;
  linkedAssetId?: string | null;
  notes?: string | null;
}
```

Na rota `/alternative-holdings` do servidor e no comando do desktop `kind` vem em minúsculas (`"vehicle"`). Cuidado com a constante `AssetKind.VEHICLE` do SDK, que vale `'VEHICLE'`: comparar sem diferenciar maiúsculas. Valores monetários chegam como string e precisam de `Number`. **[código upstream]**

### 4.4 Armazenamento e ciclo de vida

```ts
export interface StorageAPI {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export type AddonEnableFunction = (context: AddonContext) =>
  | void | { disable?: () => void | Promise<void> } | Promise<void | { disable?: () => void | Promise<void> }>;
```

Chaves de até 128 caracteres em `[A-Za-z0-9_.:-]`, valores de até cerca de 250 KB, replicados entre os dispositivos pareados do usuário, removidos na desinstalação. `enable(ctx)` é o único gancho de ciclo de vida, com o prazo de 10 segundos da seção 1.3.

## 5. Identificação do veículo

### 5.1 O que a investigação mostrou

- **`fipeCode + modelYear` não basta.** O código `005078-4` (VW Gol 1.6 Mi/1.6i 2p) tem dois `yearId` para cada ano de 1996 a 2003: `1999-1` (Gasolina, R$ 12.020,00) e `1999-2` (Álcool, R$ 10.298,00), com o mesmo `model`. O site oficial confirma a mesma lista. **[testado]**
- **Falta o tipo de veículo.** O código FIPE não diz se é carro, moto ou caminhão, e o caminho da API depende disso: `004278-1` em `/motorcycles/` dá 404 e o código de moto `811147-2` atende em `/motorcycles/`. **[testado]**
- **Há buracos nos anos-modelo.** O modelo `001176-2` (Fiat Palio 1.0/Trofeo Fire/Flex 2p) salta de `2009-1` para `2014-1`. **[testado]**
- **Existe a entrada zero km.** `32000-5` aparece na lista de anos de uma moto e devolve `modelYear: 32000` com outro preço (CG 160 FAN Flex: R$ 23.667,00 contra R$ 13.216,00 de 2018). **[testado]**
- **O `yearId` é estável entre referências.** O mesmo `2006-1` atende dezembro e novembro, na FipeAPI e no site oficial. Uma renumeração ou retirada de entrada pela FIPE não foi observada e entra como risco. **[testado, com uma referência de distância]**
- **O rótulo de combustível descreve a entrada, não o carro.** O Palio `001176-2` é "Gasolina" na FIPE embora o nome do modelo diga Fire Flex. **[testado]**
- **O texto de combustível da opção em `/years` bate com o `fuel` do preço** nos oito pares conferidos (Gasolina, Álcool, Flex e Híbrido), inclusive na entrada zero km; o Diesel foi conferido só pelo sufixo do `yearId`. **[testado]**
- **Sufixo do `yearId` e combustível:** observados 1 = Gasolina, 2 = Álcool, 3 = Diesel, 5 = Flex e 6 = Híbrido, em concordância com a documentação da FipeAPI; o código 4 (Elétrico) não foi observado ao vivo. **[testado, parcialmente]**

### 5.2 Regra de identidade

A identidade única de um veículo na FIPE é a tripla (tipo de veículo, código FIPE, `yearId`), onde `yearId` = ano-modelo + código do combustível. Como o mapeamento de sufixo para combustível não foi confirmado para todas as entradas, a validação do preço usa como referência **a opção devolvida por `/years`** (seu `name`, por exemplo `1999 Álcool`) e não uma tabela fixa de sufixos: o `codeFipe` deve ser o configurado, o `modelYear` deve ser a parte do ano do `yearId` e o `fuel` da resposta deve ser igual ao texto de combustível da opção escolhida, sem diferenciar acentos nem caixa. **[decisão]**

O código FIPE é normalizado com `trim` e maiúsculas e precisa casar com `^\d{6}-\d$`; `0042781` sem hífen e `004278-1 ` com espaço dão 404. **[testado]**

## 6. Referência mensal, datas e data de compra

### 6.1 Seleção da referência

`code` de `/references` é um identificador opaco: a sequência tem lacunas e não é cronológica (seção 3.1). A regra correta, que substitui a da primeira passagem desta investigação (maior código numérico), é interpretar o mês e o ano de cada entrada e escolher a mais recente. **[testado, decisão]**

Os formatos observados são `dezembro/2026` em `/references` e `dezembro de 2026` no `referenceMonth` do preço e no `month` do histórico. Um parser único aceita os dois: remove acentos, recorta espaços (inclusive NBSP) e casa `^([a-z]+)\s*(?:\/|\s+de\s+)\s*(\d{4})$`. Nas 335 strings reais capturadas (312 referências, 8 preços e 15 meses de histórico) não houve falha de parse. **[testado]** `Date.parse` e o locale do WebView não são confiáveis para esses formatos e ficam fora.

### 6.2 Consistência entre referência e preço

A referência selecionada em `/references` e o `referenceMonth` da resposta de preço são servidos por objetos de cache distintos. Hoje coincidem (`340` com dezembro/2026; `339` com novembro/2026), mas podem divergir durante a virada de mês. A cotação só é gravada quando os dois meses coincidem; caso contrário o estado é "referência inconsistente", sem gravação, com nova tentativa posterior. **[testado, decisão]**

Pedir o preço com `?reference={code da referência selecionada}` reduz a chance de divergência: a query string forma um objeto de cache próprio, então a primeira chamada depois da virada de mês chega à origem. **[testado]**

### 6.3 Três datas

- **`referenceDate`**: primeiro dia do mês de referência FIPE, derivado de `referenceMonth`.
- **`quoteDate`**: data usada no `timestamp` da cotação no Wealthfolio, às 12:00 UTC (a convenção do host para avaliações de ativos alternativos, que mantém o dia UTC estável em qualquer fuso).
- **`fetchedAt`**: instante da consulta; vai para `createdAt` e para as `notes`, só como auditoria.

### 6.4 Data de compra

Como o patrimônio líquido não corta pela data de compra (seção 1.1), uma cotação FIPE datada antes dela inflaria o patrimônio passado. A regra é `quoteDate = max(referenceDate, purchaseDate)`, preservando a referência original nas `notes` (as versões 0.2.x; a 0.3.0 não grava `notes`, plano seção 10). **[decisão]**

Efeito colateral verificado no código do host: quando a compra acontece no meio do mês, `quoteDate` cai na própria data de compra, onde a interface já gravou a cotação de compra (se preço e data foram informados). Um `quotes.update` nesse dia sobrescreveria essa cotação (seção 1.2), por isso ela precisa ser detectada em `getHistory` e preservada; o mês da compra fica valendo pela cotação de compra e pela cotação inicial de valor digitada pelo usuário, e a primeira cotação FIPE é a do primeiro mês de referência que começa depois da compra. Sem data de compra, nada é gravado até o usuário incluí-la na folha de detalhes do ativo. **[código upstream, decisão]**

Cotações com data futura são ignoradas pelo valor atual do ativo e pelo patrimônio do dia (`get_latest_quotes_as_of`), o que torna inofensária uma tabela publicada antes do início do mês; isso foi lido no código e não exercitado. **[código upstream]**

## 7. Limitações e riscos

- **Dependência de terceiro.** A FipeAPI é mantida por Deivid Fortuna (Parallelum) desde 2015, com camada de dados e infraestrutura proprietárias; só o cliente é open source. Depois de quase dez anos gratuita e ilimitada, passou a ter cotas e planos pagos (Pro a R$ 49 por mês, R$ 59 para novos assinantes), e a política pode mudar de novo. Os termos (`fipe.api.br/termos-de-uso`) proíbem contornar limites, engenharia reversa, redistribuir o acesso e scraping massivo; dão licença limitada e revogável e fornecem os dados "como estão". O uso previsto está muito abaixo de qualquer limite.
- **O site oficial não é uma API.** A FIPE informa no próprio site que "não disponibilizamos serviço de API" nem download da base. Os endpoints internos não têm contrato, mudam sem aviso e podem ganhar proteção contra automação; os erros chegam como HTTP 200 e as datas vêm em texto em português.
- **Cache da CDN.** As respostas ficam até 24 dias no cache. Observou-se a tabela de dezembro disponível em objetos cacheados desde 8 e 9 de dezembro, o que sugere invalidação na publicação, mas não foi possível confirmar; na virada de mês, `/references` e o preço podem divergir por alguns dias, e o addon não grava enquanto isso durar. A FAQ da FipeAPI fala em sincronizar em até 48 horas depois da publicação da FIPE.
- **Cache compartilhado entre planos.** Uma resposta de histórico com 12 meses chegou a um cliente sem token porque o objeto foi populado por outro plano.
- **Execução oportunista.** A atualização só acontece com o app aberto; quem fica meses sem abrir perde os meses intermediários, porque a importação de histórico ficou adiada.
- **Preço médio, não o preço do carro.** A FIPE dá o preço médio de mercado do modelo; ajustes por quilometragem, estado e opcional ficam por conta do usuário, que pode manter uma avaliação manual própria.
- **Ambiguidade e inconsistência da base.** Combustível no nome do modelo que não bate com o rótulo, buracos de anos-modelo e entrada zero km exigem a validação de identidade antes de cada gravação. Se a FIPE renumerar uma entrada, a consulta passa a falhar e o addon para de gravar em vez de registrar o veículo errado.
- **Versão do host.** Com `minWealthfolioVersion` 3.14.0 o addon não instala em hosts anteriores à release de 2026-12-19.
- **Cota por origem.** Sem token, a cota só pode ser associada à origem dos pedidos (inferência: nenhum outro identificador é enviado). No Wealthfolio self-hosted os pedidos saem do IP do servidor; 500 por dia continuam sendo muito para esse volume.
- **Não verificado em execução.** O comportamento de `quotes.update`, `quotes.getHistory`, `alternativeAssets.getAll`, do broker, do registro de rota em tempo de execução e do prazo de carga foi lido no código da tag `v3.14.0`; a validação contra uma instância real fica para a etapa de implementação, em modo dev.

## 8. Testes executados e resultados

Leituras reais à FipeAPI (cerca de 50 pedidos, 15 contados na cota) e ao site oficial da FIPE (cerca de 25 pedidos, 17 deles às rotas internas), sem tocar em nenhuma instância do Wealthfolio. Os scripts de sondagem (`probe.mjs` e `probe-refs.mjs`, rodados a partir de `/tmp`) exercitaram as regras candidatas contra as amostras; não são código do produto.

| Cenário | Entrada real | Resultado | Evidência |
| --- | --- | --- | --- |
| Código FIPE válido | `004278-1`, `005078-4`, `002182-2`, `811147-2` (moto) | 200 com a lista de anos | `fipe/cars-004278-1-years.json` |
| Ano-modelo válido | `2006-1`, `1999-1`, `1999-2`, `2020-6`, `2014-3` (hierárquico), `2018-5` (moto), `32000-5` | 200 com preço e `referenceMonth` | `fipe/cars-004278-1-years-2006-1.json` |
| Ano-modelo inexistente | `2014-3` em `004278-1`; 2012 em `001176-2` | 404 `veículo não encontrado`; no segundo caso o ano simplesmente não está na lista | `fipe/error-404-year-not-found.json`, `fipe/cars-brands-21-models-505-years.json` |
| Código FIPE inválido | `000000-0`, `abc`, `0042781` sem hífen | 404 `recurso não encontrado` | `fipe/error-404-code-not-found.json`, `fipe/error-404-code-without-dash.json` |
| Mais de uma correspondência para o mesmo ano | `005078-4`, ano 1999 | `1999-1` R$ 12.020,00 e `1999-2` R$ 10.298,00; mesma lista no site oficial | `fipe/cars-005078-4-years.json`, `fipe-official/ConsultarAnoModeloPeloCodigoFipe-005078-4.json` |
| Erro HTTP 404 | ano, combustível (`2006-5`), `yearId` malformado (`abc`), rota | 404 com três mensagens distintas, todas em `{"error": ...}` | `fipe/error-404-*.json` |
| Erro HTTP 429 | não provocado | **Não executado**: exigiria esgotar a cota diária; o comportamento está documentado e os cabeçalhos `x-ratelimit-*` foram observados | `fipe/response-headers-example.txt` |
| Erros HTTP 400, 401 e 402 (extras) | `reference=99999`; token inválido; `history?reference=336` | 400, 401 e 402 com mensagem em `error`; o 402 não está documentado | `fipe/error-400-invalid-reference.json`, `fipe/error-401-invalid-token.json`, `fipe/error-402-extended-history.json` |
| Resposta incompleta ou inválida | nenhuma observada na FipeAPI; duas respostas HTML reais do site oficial | Na FipeAPI todas as respostas vieram completas; do site oficial vieram uma página 404 e uma 411 em HTML, que servem de fixture para o ramo "corpo não é JSON" | `fipe-official/error-404-html-post-with-empty-form.html`, `fipe-official/error-411-html-no-content-length.html` |
| Conversão monetária brasileira | 10 preços e 15 entradas de histórico reais | Todos convertidos por regex estrita: `R$ 17.199,00` vira `17199` | plano, seção 3.3 |
| Parser de mês de referência | 312 referências, 8 preços, 15 meses de histórico | 335 strings, zero falhas, nos formatos `dezembro/2026` e `dezembro de 2026` | `fipe/references.json` |
| Seleção cronológica contra maior código | fatia real dos códigos 100 a 116 | Maior código `116` é junho/2005; mês mais recente é `111` dezembro/2005 | `fipe/references.json` |
| Consistência referência × preço | `340` e `339` | Coincidem com `dezembro de 2026` e `novembro de 2026` | `fipe/cars-004278-1-years-2006-1-reference-339.json` |
| Identificação de avaliações já existentes | histórico sintético no formato do host | Regra definida (ativo, dia UTC, `MANUAL`) e simulada; **não executada contra o Wealthfolio** | plano, seção 6 |
| Estabilidade do `yearId` entre referências | `2006-1` com e sem `?reference=339` | Mesmo identificador nas duas referências | `fipe/cars-004278-1-years-2006-1-reference-339.json` |
| Tipo de veículo | `004278-1` em `/motorcycles/` | 404 | `fipe/error-404-car-under-motorcycles.json` |
| Zero km | `811147-2` em `32000-5` | 200 com `modelYear: 32000` | `fipe/motorcycles-811147-2-years-32000-5.json` |
| Rótulo de combustível da opção × `fuel` do preço | 8 pares pela opção de `/years`, mais o Diesel pelo sufixo | Iguais em todos (Gasolina, Álcool, Flex, Híbrido); Amarok com sufixo 3 e `fuel` Diesel | `fipe/cars-002182-2-years-2020-6.json`, `fipe/cars-brands-59-models-5586-years-2014-3.json` |
| Preço pedido pelo código da referência | `?reference=340` | 200 com o mês vigente; MISS na primeira chamada e HIT na segunda | `fipe/cars-005078-4-years-1999-1-reference-340.json` |
| Cota e cache | cabeçalhos de 25 respostas | Cota consumida só em MISS e EXPIRED; `max-age` de 24 dias; throttle de 50 por minuto | seção 3.6 |
| Site oficial sem token | POST direto com `curl` | 200 com o mesmo preço da FipeAPI; "não encontrado" como 200 | `fipe-official/ConsultarValorComTodosParametros*.json` |
| Prazo de carga de 10 segundos | leitura do código | `LOAD_TIMEOUT_MS = 10_000` em 3.9.0, 3.12.0 e 3.14.0; **não exercitado** | seção 1.3 |

## 9. Histórico de decisões

| Decisão | Origem | Situação |
| --- | --- | --- |
| Representação do veículo como ativo alternativo nativo | Investigação e confirmação do usuário | Mantida |
| Baseline 3.14.0 (`sdkVersion`, `minWealthfolioVersion`, npm) | Confirmação do usuário, reafirmada na revisão com a instância rodando 3.14.0 | Mantida |
| Site oficial da FIPE como fonte secundária | Confirmada na primeira sessão | **Revertida para alternativa futura** na revisão: sem contrato público e contrária à declaração da FIPE |
| Seleção da referência pelo maior código | Primeira passagem | **Corrigida**: seleção cronológica com conferência contra o `referenceMonth` |
| Importação de histórico, motos e caminhões, token, gatilho por evento, proxy próprio, banco próprio | Primeira passagem | **Adiados** para versões futuras |
| Escopo da primeira versão | Revisão de arquitetura | Fixado no plano de implementação |
| `enable()` separado da sincronização, com `disable()` abortando operações pendentes | Segunda revisão | **Adotada**; validada na fase 0 em 2026-12-20 |
| Ativação *pinned* com registro dinâmico de rota | Segunda revisão | **Mantida**: prova de conceito aprovada em 2026-12-20 em instância descartável |
| Guarda móvel de 24 horas, espera de 30 minutos, 429 também no botão manual, `?reference={code}` definitivo, identidade `fipe-vehicles`, convenções do projeto | Segunda revisão | **Fechadas** no plano |
| Mês ignorado por avaliação manual existente, registrado no estado | Segunda revisão | **Adotada**: evita repetir a mesma tentativa todos os dias |

## Apêndice: fontes de evidência

- **FipeAPI:** documentação completa em `https://fipe.api.br/docs/llms-full.txt` (mesmo conteúdo de `https://fipe.api.br/docs/`), FAQ, página de planos e termos de uso em `https://fipe.api.br`. Repositório do cliente em `https://github.com/deividfortuna/fipe` (o servidor não é open source).
- **Site oficial da FIPE:** `https://veiculos.fipe.org.br/` e o script `content/js/modulos/veiculos_function.js`, que lista as rotas internas (`ConsultarTabelaDeReferencia`, `ConsultarMarcas`, `ConsultarModelos`, `ConsultarAnoModelo`, `ConsultarAnoModeloPeloCodigoFipe`, `ConsultarValorComTodosParametros`).
- **Wealthfolio upstream, tag `v3.14.0`** de `https://github.com/wealthfolio/wealthfolio`: `packages/addon-sdk/src/{host-api,data-types,types,manifest,permissions,utils}.ts`, README e CHANGELOG do SDK; `crates/core/src/addons/{network,service,models}.rs`; `crates/core/src/quotes/{service,model,types}.rs` e `custom_scraper_provider.rs`; `crates/core/src/custom_provider/{model,service}.rs`; `crates/storage-sqlite/src/market_data/{repository,model}.rs`; `crates/core/src/assets/{alternative_assets_service,alternative_assets_model}.rs`; `crates/core/src/portfolio/net_worth/net_worth_service.rs`; `apps/server/src/api/{market_data,alternative_assets,addon_network,api}.rs`; `apps/server/src/scheduler.rs`; `apps/server/src/config.rs`; `compose.yml`, `Dockerfile` e `.github/workflows/docker-publish.yml`; `apps/tauri/src/commands/{market_data,alternative_assets}.rs`; `apps/frontend/src/addons/{addons-core,activation-coordinator,type-bridge,addons-runtime-context,addons-loader}.ts`, `apps/frontend/src/addons/iframe/{addon-iframe-manager,addon-sandbox-entry}.tsx` e `apps/frontend/src/pages/asset/alternative-assets/components/*`; `docs/addons/*.md`. Em `v3.9.0` e `v3.12.0`, somente `addons-core.ts` e `addon-iframe-manager.ts`.
- **npm:** tarballs de `@wealthfolio/addon-sdk` 3.8.0, 3.9.0, 3.11.0, 3.12.0 e 3.13.1 na primeira passagem, e de `@wealthfolio/addon-sdk`, `@wealthfolio/addon-dev-tools` e `@wealthfolio/ui` 3.14.0 na revisão, para a matriz de recursos por versão. Releases via API pública do GitHub.
- **Ambiente local:** ausência de instalação do Wealthfolio (binário, `dpkg`, `flatpak`, `snap`, processos) e o stack `/home/danilo/code/stacks/wealthfolio/compose.yaml` (somente a linha `image:` lida).
- **Projetos irmãos:** `manifest.json`, `package.json`, `AGENTS.md` e, no `wealthfolio-brazil-addon`, `src/lib/api-fetch.ts`, `src/lib/booking.ts` e `CODING_STANDARDS.md`, usados como referência de convenção.
