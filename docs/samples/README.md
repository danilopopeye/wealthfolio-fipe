# Amostras capturadas

Payloads reais capturados em 2026-12-19 (UTC) durante a investigação descrita em `../fipe-investigation.md`. São dados públicos (tabela FIPE), sem credenciais. Servem de fixture para a especificação de implementação.

Cada arquivo é o corpo bruto da resposta. `Cache` é o `cf-cache-status` da Cloudflare e `Restante` é o `x-ratelimit-remaining` devolvido; em resposta cacheada esses valores vêm do pedido que populou o cache, não do cliente.

## FipeAPI (`https://fipe.parallelum.com.br/api/v2`)

| Arquivo | Método e URL | Status | Cache | Restante | Observação |
| --- | --- | --- | --- | --- | --- |
| `fipe/references.json` | GET `https://fipe.parallelum.com.br/api/v2/references` | 200 | HIT | - | Todas as 312 referências, da mais recente para a mais antiga; os códigos não são contíguos |
| `fipe/cars-004278-1-years.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years` | 200 | HIT | 999 | Só existem 2005 e 2006 para este código (o modelYear 2014 do briefing não existe) |
| `fipe/cars-004278-1-years-2005-1.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2005-1` | 200 | EXPIRED | 499 | Detalhe com preço, referência vigente |
| `fipe/cars-004278-1-years-2006-1.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1` | 200 | MISS | 498 | Detalhe com preço, referência vigente |
| `fipe/cars-004278-1-years-2006-1-reference-339.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1?reference=339` | 200 | MISS | 497 | Mesmo yearId, referência anterior (novembro/2026) |
| `fipe/cars-004278-1-years-2006-1-reference-338.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1?reference=338` | 200 | HIT | 492 | Referência de dois meses atrás (outubro/2026), o último mês da janela gratuita; capturado em 2026-12-20, com os cabeçalhos de uma segunda leitura em cache |
| `fipe/cars-004278-1-years-2006-1-history.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1/history` | 200 | HIT | - | 12 entradas: veio de um cache HIT da CDN populado por outro plano; o plano gratuito devolve 3 |
| `fipe/cars-004278-1-years-2005-1-history.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2005-1/history` | 200 | HIT | 996 | 3 entradas, a profundidade documentada do plano gratuito |
| `fipe/cars-005078-4-years.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/005078-4/years` | 200 | HIT | 975 | Dois yearIds por ano-modelo (Gasolina -1 e Álcool -2) |
| `fipe/cars-005078-4-years-1999-2.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/005078-4/years/1999-2` | 200 | MISS | 491 | Variante Álcool de 1999 |
| `fipe/cars-brands-59-models-2393-years-1999-1.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/brands/59/models/2393/years/1999-1` | 200 | EXPIRED | 492 | Variante Gasolina de 1999 pelo caminho hierárquico |
| `fipe/cars-brands-21-models-505-years.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/brands/21/models/505/years` | 200 | HIT | - | Os anos-modelo 2010 a 2013 não existem |
| `fipe/cars-brands-21-models-505-years-2006-1.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/brands/21/models/505/years/2006-1` | 200 | HIT | - | Código FIPE 001176-2; combustível diz Gasolina embora o nome do modelo diga Fire Flex |
| `fipe/motorcycles-811147-2-years.json` | GET `https://fipe.parallelum.com.br/api/v2/motorcycles/811147-2/years` | 200 | HIT | 995 | Inclui a entrada zero km 32000-5 |
| `fipe/motorcycles-brands-80-models-8071-years-2018-5.json` | GET `https://fipe.parallelum.com.br/api/v2/motorcycles/brands/80/models/8071/years/2018-5` | 200 | HIT | 869 | vehicleType 2 |
| `fipe/motorcycles-811147-2-years-32000-5.json` | GET `https://fipe.parallelum.com.br/api/v2/motorcycles/811147-2/years/32000-5` | 200 | HIT | 904 | A entrada zero km devolve modelYear 32000 |
| `fipe/error-404-year-not-found.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2014-3` | 404 | HIT | 497 | O yearId usado como exemplo no briefing |
| `fipe/error-404-fuel-not-found.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-5` | 404 | MISS | 496 | Ano válido, código de combustível errado |
| `fipe/error-404-code-not-found.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/000000-0/years` | 404 | HIT | 416 |  |
| `fipe/error-404-code-without-dash.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/0042781/years` | 404 | MISS | 489 |  |
| `fipe/error-404-yearid-malformed.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/abc` | 404 | MISS | 495 |  |
| `fipe/error-404-car-under-motorcycles.json` | GET `https://fipe.parallelum.com.br/api/v2/motorcycles/004278-1/years` | 404 | MISS | 494 | Código de carro no caminho de motos |
| `fipe/error-400-invalid-reference.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1?reference=99999` | 400 | BYPASS | 493 |  |
| `fipe/error-401-invalid-token.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1?reference=340&research=1` | 401 | BYPASS | - | Só acontece em cache miss; resposta cacheada ignora o cabeçalho Pedido: `X-Subscription-Token: invalid-token-for-research` |
| `fipe/error-402-extended-history.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1/years/2006-1/history?reference=336` | 402 | BYPASS | 487 | Status não documentado. Em 2026-12-20 o mesmo corpo veio do endpoint de preço com `?reference=337`, `110` e `59`: sem token, três meses atrás já é só para assinantes |
| `fipe/error-404-route-not-found.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/004278-1` | 404 | MISS | 490 |  |
| `fipe/cars-002182-2-years.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/002182-2/years` | 200 | HIT | 931 | Toyota Corolla Altis Híbrido: sufixo 6 com rótulo Híbrido |
| `fipe/cars-002182-2-years-2020-6.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/002182-2/years/2020-6` | 200 | EXPIRED | 486 | Combustível Híbrido igual ao rótulo da opção em /years |
| `fipe/cars-brands-59-years-2014-3-models.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/brands/59/years/2014-3/models` | 200 | HIT | 998 | Modelos da marca por ano e combustível (fluxo alternativo), só para achar amostra a diesel |
| `fipe/cars-brands-59-models-5586-years-2014-3.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/brands/59/models/5586/years/2014-3` | 200 | HIT | - | VW Amarok, código FIPE 005330-9: sufixo 3 com combustível Diesel |
| `fipe/cars-005078-4-years-1999-1-reference-340.json` | GET `https://fipe.parallelum.com.br/api/v2/cars/005078-4/years/1999-1?reference=340` | 200 | MISS | 485 | Preço da referência vigente pedido pelo código: a primeira chamada foi MISS na CDN e a segunda HIT |

## Site oficial da FIPE (`https://veiculos.fipe.org.br/api/veiculos`)

Requisições `POST` com formulário (`application/x-www-form-urlencoded`), sem cookie, `Referer` ou `Origin`.

| Arquivo | Rota | Corpo do pedido | Status | Observação |
| --- | --- | --- | --- | --- |
| `fipe-official/ConsultarTabelaDeReferencia.json` | `/ConsultarTabelaDeReferencia` | `Content-Length: 0` | 200 | Não precisa de cookie, Referer ou Origin |
| `fipe-official/ConsultarValorComTodosParametros.json` | `/ConsultarValorComTodosParametros` | `codigoTabelaReferencia=340&codigoMarca=&codigoModelo=&codigoTipoVeiculo=1&anoModelo=2006&codigoTipoCombustivel=1&tipoVeiculo=carro&modeloCodigoExterno=004278-1&tipoConsulta=codigo` | 200 | Mesmo valor da FipeAPI |
| `fipe-official/ConsultarValorComTodosParametros-tabela-339.json` | `/ConsultarValorComTodosParametros` | `codigoTabelaReferencia=339&codigoMarca=&codigoModelo=&codigoTipoVeiculo=1&anoModelo=2006&codigoTipoCombustivel=1&tipoVeiculo=carro&modeloCodigoExterno=004278-1&tipoConsulta=codigo` | 200 | Mês anterior pelo código da tabela |
| `fipe-official/ConsultarValorComTodosParametros-nadaencontrado.json` | `/ConsultarValorComTodosParametros` | `codigoTabelaReferencia=340&codigoMarca=&codigoModelo=&codigoTipoVeiculo=1&anoModelo=2006&codigoTipoCombustivel=1&tipoVeiculo=carro&modeloCodigoExterno=000000-0&tipoConsulta=codigo` | 200 | "Não encontrado" chega como HTTP 200 |
| `fipe-official/ConsultarAnoModeloPeloCodigoFipe-004278-1.json` | `/ConsultarAnoModeloPeloCodigoFipe` | `codigoTipoVeiculo=1&codigoTabelaReferencia=340&codigoModelo=&codigoMarca=&ano=&codigoTipoCombustivel=&anoModelo=&modeloCodigoExterno=004278-1` | 200 |  |
| `fipe-official/ConsultarAnoModeloPeloCodigoFipe-005078-4.json` | `/ConsultarAnoModeloPeloCodigoFipe` | `codigoTipoVeiculo=1&codigoTabelaReferencia=340&codigoModelo=&codigoMarca=&ano=&codigoTipoCombustivel=&anoModelo=&modeloCodigoExterno=005078-4` | 200 | Mesma ambiguidade da FipeAPI |
| `fipe-official/error-404-html-post-with-empty-form.html` | `/ConsultarTabelaDeReferencia` | `corpo vazio com Content-Type application/x-www-form-urlencoded` | 404 | Corpo não JSON: um POST com formulário vazio devolve a página 404 genérica do ASP.NET |
| `fipe-official/error-411-html-no-content-length.html` | `/ConsultarTabelaDeReferencia` | `sem corpo e sem Content-Length` | 411 | Corpo não JSON: o servidor exige Content-Length, mesmo que zero |

## Cabeçalhos de resposta

- `fipe/response-headers-example.txt`: resposta de `GET /cars/004278-1/years` com os cabeçalhos de limite (`x-ratelimit-*`, `x-throttle-*`) e de cache.
- `fipe-official/response-headers-example.txt`: resposta de `ConsultarValorComTodosParametros` (ASP.NET MVC atrás da Cloudflare).
