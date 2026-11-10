# AGENTS.md — Férias Inteligente

> Contexto para agentes de IA. Escopo: **esta pasta**.

## O que é

App que sugere as **melhores datas de férias** e emendas de feriados para servidores
públicos: **USP** (estadual, por cidade), **Prefeitura de Ribeirão Preto** e
**Prefeitura de Limeira**. Calcula abonadas, doação de sangue e fracionamento em
dois períodos, com minicalendários e plano final para impressão.

## Stack

- PWA **100% no navegador, sem backend**. HTML/CSS/vanilla JS.
- Dados de feriados e regras em `data/*.json` (`entes.json` concentra as regras).
- Motor de cálculo em `js/motor.js`; montagem de calendários em `js/dados.js`.

## Rodar localmente

```powershell
python -m http.server 8000   # abrir http://localhost:8000
```

## Testes

```powershell
node --test test/*.test.js   # 26 testes
node scripts/check-syntax.js # sintaxe de todos os JS
npm run gerar-ano            # gera o calendário do próximo ano
npm run gerar-icones         # regenera os ícones do PWA
```

## Deploy

- GitHub Pages a partir da `main`: <https://matheusdochapeu-hub.github.io/ferias-inteligente/>
- CI em `.github/workflows/ci.yml`; geração anual em `gerar-proximo-ano.yml`.

## Arquivos-chave

| Arquivo | Papel |
|---|---|
| `js/motor.js` | Regras de abonadas, doação, emendas e pontuação das sugestões |
| `js/dados.js` | `montarCalendarios` e carga dos JSON |
| `data/entes.json` | Regras por órgão (USP, PMRP, Limeira) |
| `sw.js` | Service Worker e precache |
| `test/` | Suíte (dados, motor, móveis, personalizado, PWA, split) |

## Regras críticas

1. **Toda propriedade nova em `data/entes.json` precisa ser mapeada em
   `montarCalendarios`** (`js/dados.js`). O código usa uma whitelist manual: um campo
   esquecido vira `undefined` no navegador e o cálculo ignora a regra em silêncio
   (foi exatamente o bug do `regrasInicio`).
2. **Regras por ente:** USP e PMRP têm 1 abonada/mês com teto de 6/ano. Limeira tem teto
   de 12/ano e permite 2 abonadas no mesmo mês — mas **não** quando as férias são
   fracionadas em mais de um período.
3. **Regra de virada de ano:** o app decide o ano pelo 1º de outubro. Não simplificar.
4. Ao publicar assets, **incrementar o `CACHE_NAME`** no `sw.js` e manter o `PRECACHE`
   completo (todo JS/CSS novo precisa entrar na lista, senão quebra o offline).
5. O app não coleta dados pessoais — mantenha assim.

## Vizinhança (ecossistema)

- Independente dos demais apps. Não tem integração com o Matrix.
- Compartilha convenções de PWA (sw.js versionado, testes em Node) com `../maracaju88`,
  que é a referência de padrão do ecossistema.
