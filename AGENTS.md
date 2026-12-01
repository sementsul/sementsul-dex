# Sementsul DEX — инструкции для агента

## Обязательно прочитать перед расчётами доходности

Файл **[CALC-RULES.md](CALC-RULES.md)** — правила расчёта LP-доходности.
Нарушение этих правил приводило к неверным выводам, которые пришлось отзывать.

Кратко:

1. **LVR не считать никогда.** Это упущенная выгода, а не расход.
   При возврате цены в исходную точку состав позиции восстанавливается точно.
2. **Доход LP = объём × ставка комиссии.** Больше ничего не вычитать.
3. **Риск LP = направленное движение цены, которое не вернулось.** Не волатильность.
4. **Ширина полосы влияет только на:** сколько комиссий собрано и как часто нужен ре-центр (газ).
5. **Не выдумывать ограничения** — проверять по коду с номером строки.

Скрипт-проверка правила: `node scripts/check-lvr-claim.mjs`
**Единственный расчёт доходности: `node scripts/FINAL-one-model.mjs`** — с самопроверкой, падает при расхождении >15%
Итог: [docs/YIELD-FINAL.md](docs/YIELD-FINAL.md)

---

## Что это за проект

Браузерная DEX на BSC (chainId 56): собственные контракты V2 и V3, без Pancake на бэкенде.

- Сайт: https://sementsul.net (Cloudflare Pages, проект `sementsul-dex`)
- GitHub: https://github.com/sementsul/sementsul-dex, ветка `main`
- CWD проекта: `sementsul-dex/` внутри workspace

Токены **SML** и **SEM** в обменник не входят — это отдельные активы.

---

## Проверенные факты по сети

| параметр | значение |
|---|---|
| chainId | 56 (BSC mainnet) |
| gasPrice | 0,05 gwei |
| baseFeePerGas | 0 |
| время блока | 0,45 с |
| BNB | ≈ $552,86 |
| slisBNB | ≈ $574,15 |

**Публичные RPC:** `getLogs` не работает ни на одном. Архивный `eth_call` — только
`bsc-rpc.publicnode.com` и `bsc-mainnet.public.blastapi.io`.
`eth_getTransactionByHash` для старых блоков — только blastapi.

**BscScan API:** V1 (`api.bscscan.com/api`) мёртв, отдаёт HTML.
Использовать `https://api.etherscan.io/v2/api` с обязательным `chainid=56`.
Параметры в POST-теле — исходник 206 КБ не влезает в URL (даёт 414).

---

## Деплой

```powershell
$env:CLOUDFLARE_API_TOKEN = '<токен>'
npx wrangler pages deploy dist --project-name=sementsul-dex --branch=main --commit-dirty=true
```

**Важно:** изменение контрактов требует пересборки артефактов, обновления
`src/contracts/deployments.js` и повторной верификации
(`node scripts/check-verification.mjs` → ожидается 10 из 10).

---

## Тесты

```powershell
& "C:\Users\Геннадий\.foundry\forge.exe" test --no-match-path "test/Fork.t.sol"
```

Базовая линия: **169 passed / 15 failed**. Пятнадцать падений — это
fork-зависимые `setUp`, они были до любых изменений.

`forge build` возвращает exit 1, когда любой контракт превышает размер —
читать таблицу размеров, а не считать это ошибкой сборки.

---

## Особенности окружения

- PowerShell портит `$` и кириллицу в heredoc — писать файлы через
  `@'...'@ | Out-File -Encoding utf8`, JS-код класть в файлы, не в `-e`/`-c`.
- `git push` возвращает `[exit code: 1]` при успехе — проверять `main -> main`.
- Проект использует **viem**, не ethers. Для записи нужен `createWalletClient`.
- `$env:` переменные: `DEPLOYER_KEY`, `ETHERSCAN_API_KEY`, `RECEIVER_KEY`, `MIRROR_KEY`.
  `BOT_PRIVATE_KEY` отсутствует — не искать.