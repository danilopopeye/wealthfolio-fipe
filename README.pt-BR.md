# Veículos FIPE — o addon da FIPE para o Wealthfolio

**English:** [README.md](README.md)

*Veículos FIPE* é um addon do [Wealthfolio](https://github.com/wealthfolio/wealthfolio) que registra a avaliação mensal dos seus veículos pela [Tabela FIPE](https://veiculos.fipe.org.br) no histórico de cotações de cada veículo, para o carro ser avaliado como qualquer outro ativo: uma avaliação por mês de referência, um valor atual que acompanha a tabela e um histórico de patrimônio que mostra a depreciação degrau a degrau.

O Wealthfolio continua sendo a única fonte de verdade: o addon apenas lê os ativos de veículo e grava cotações pelo SDK do host. Os preços vêm da FipeAPI pública em `fipe.parallelum.com.br`, sem conta e sem chave. A página acompanha o idioma do host, inglês ou português; o item da barra lateral é sempre *Veículos FIPE*.

## O que faz

- **Uma cotação FIPE por mês.** Para cada veículo associado, o addon grava o preço médio FIPE do mês de referência atual como uma avaliação manual do ativo, datada no primeiro dia desse mês.
- **Não sobrescreve nada.** O que já estiver naquela data continua valendo, e o mês conta como registrado. As cotações não levam nota: são avaliações comuns.
- **Respeita a compra.** Nenhuma cotação é datada antes da data de compra, e um veículo comprado no meio do mês mantém a avaliação de compra naquele mês.
- **Recupera meses perdidos.** Cada verificação também preenche os dois meses anteriores ao atual, até a data de compra. A API gratuita da FIPE não informa meses mais antigos.
- **Verifica sozinho.** Quando o Wealthfolio abre, no máximo uma vez a cada 24 horas, e sempre que a página é aberta. O botão *Atualizar agora* força uma verificação.

## Requisitos

- Wealthfolio **3.14.0 ou mais novo**.
- Acesso à rede para `https://fipe.parallelum.com.br` (HTTPS simples, sem chave).
- Carros, em BRL. Motos e caminhões ainda não são suportados.

## Instalação

1. Baixe o zip do addon na [página de releases](https://github.com/danilopopeye/wealthfolio-fipe/releases), ou gere com `pnpm bundle`.
2. No Wealthfolio, abra **Configurações → Extensões → Instalar a partir de arquivo** e escolha o zip.
3. O diálogo de instalação lista o host de rede: marque `fipe.parallelum.com.br`, senão o addon não alcança a API da FIPE. As atualizações mostram o mesmo diálogo, então marque de novo a cada vez.

A barra lateral ganha *Veículos FIPE*.

## Cadastrando um veículo

1. Crie o veículo no Wealthfolio como um **ativo alternativo do tipo veículo**, em BRL, com o valor atual, o preço e a **data de compra**. A data de compra é o que mantém o histórico honesto: sem ela o addon não grava nada.
2. Abra *Veículos FIPE*, escolha o ativo, digite o **código FIPE** (consulte em [veiculos.fipe.org.br](https://veiculos.fipe.org.br)) e o **ano-modelo** (`32000` para veículo zero km) e pressione **Procurar ano**. Quando mais de um ano FIPE corresponder, por exemplo as versões a gasolina e a álcool do mesmo ano-modelo, escolha o combustível: o addon nunca chuta.
3. Pressione **Associar e sincronizar**. A primeira verificação roda na hora e também registra os dois meses anteriores, se o veículo já era seu.

**Remover associação** desfaz o vínculo. As cotações já gravadas continuam no histórico do ativo.

## Como a avaliação funciona

- Cada cotação é uma avaliação manual datada ao meio-dia UTC no primeiro dia do mês de referência, ou na data de compra quando a compra aconteceu dentro daquele mês.
- O valor atual do veículo é a cotação mais recente, então acompanha a tabela mês a mês. Uma avaliação sua datada entre dois dias primeiro vale até a próxima cotação FIPE.
- O histórico de patrimônio conta o veículo a partir da primeira cotação. O total do painel mostra só os investimentos: os veículos entram no patrimônio líquido, não naquele total.
- No mês de uma compra feita com preço e data, o próprio Wealthfolio grava uma avaliação de compra no dia da compra. Ela continua valendo e o mês fica sem cotação FIPE; a página avisa.

## Quando verifica, e o que pede à API

- As verificações automáticas rodam quando o Wealthfolio abre, no máximo uma vez a cada 24 horas, e quando a página é aberta. Não há agendamento no SDK de addons do Wealthfolio: um mês é registrado na primeira vez que você abre o Wealthfolio depois que a tabela FIPE sai.
- **Atualizar agora** força uma verificação. Depois de um limite de requisições (HTTP 429), todo gatilho espera o limite acabar; depois de uma falha de rede, a próxima tentativa automática vem 30 minutos depois.
- Uma verificação faz um pedido à lista de referências e, por veículo, no máximo um pedido de preço por mês que faltar: três na primeira sincronização de um veículo comprado há mais de dois meses, cerca de um por mês dali em diante. O plano gratuito da FipeAPI permite 500 pedidos sem cache por dia.

## Problemas

**"O host fipe.parallelum.com.br ainda não foi aprovado"** — aprove o host em Configurações → Extensões; a página tem um atalho. Nada é pedido à API até lá.

**"O ativo não tem data de compra"** — preencha a data de compra nos detalhes do ativo. Nada é gravado sem ela, para o veículo nunca ser avaliado antes de existir.

**"… não recebe cotação FIPE: o valor de compra datado em … continua valendo"** — o veículo foi comprado dentro daquele mês e a avaliação de compra está naquele dia. Esperado: a primeira cotação FIPE é a do mês seguinte.

**"Código FIPE não encontrado" ou "Preço não encontrado para esse código, ano e combustível"** — confira o código e o ano-modelo em veiculos.fipe.org.br. A tabela tem anos com lacunas: um modelo pode saltar de 2009 direto para 2014.

**"Mais de um ano FIPE corresponde"** — escolha o combustível da sua versão.

**"A FIPE respondeu sobre outro veículo"** — a resposta não descreveu o código, o ano e o combustível associados. Refaça a associação.

**"O preço veio de outro mês"** — atraso de cache da API da FIPE na virada de mês. Repetido automaticamente; nada é gravado enquanto isso.

**Um mês antigo está faltando e não volta** — o addon preenche até dois meses para trás. O que for mais antigo continua faltando, porque a API gratuita não o precifica.

**"O preço FIPE não é o que eu venderia no carro"** — é o preço médio da tabela para o modelo. Para usar um valor seu, lance uma avaliação datada depois do dia primeiro do mês: ela vale até a próxima cotação FIPE.

## Fonte de dados

Os preços vêm da [FipeAPI](https://fipe.api.br) em `fipe.parallelum.com.br`, um serviço não oficial mantido pela Parallelum desde 2015. A própria FIPE não oferece API. Sem chave, o serviço responde a partir do cache, precifica o mês de referência atual e os dois anteriores, e permite 500 pedidos sem cache por dia. O addon envia apenas códigos FIPE, anos-modelo e códigos de referência: nada sobre você ou seus veículos sai do Wealthfolio.

## Verificando o artefato

Os zips de release levam uma assinatura de [proveniência de build SLSA](https://slsa.dev), gerada pelo workflow de release. Para verificar que um zip baixado foi construído por este repositório:

```bash
gh attestation verify wealthfolio-fipe-vehicles-addon-*.zip \
  --repo danilopopeye/wealthfolio-fipe
```

## Desenvolvimento

Documentação de desenvolvimento de addons: <https://wealthfolio.app/docs/addons/getting-started/>

```bash
pnpm install
pnpm lint         # tsc --noEmit
pnpm test         # vitest, sobre as amostras capturadas da FipeAPI
pnpm build        # build de produção
pnpm bundle       # dist/wealthfolio-fipe-vehicles-addon-<versão>.zip
```

`pnpm bundle` precisa de Python 3 para o script de empacotamento. `pnpm dev:server` serve o addon para um build de desenvolvimento do Wealthfolio; a imagem publicada só carrega addons instalados por zip.

- `docs/fipe-investigation.md`: as evidências por trás do projeto, cada afirmação com o seu nível de prova.
- `docs/fipe-implementation-plan.md`: escopo, arquitetura, fluxos e decisões.
- `docs/samples/`: payloads reais da FipeAPI usados como fixture dos testes.

## Licença

[MIT](LICENSE)
