# Верификация контрактов на BscScan

Дата: 2026-12-01. Все контракты, которые сейчас используются, верифицированы.

## Итог

| контракт | адрес | статус | runs |
|---|---|---|---|
| SementsulV3Factory | `0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3` | ✅ | 1 |
| SementsulV3Router | `0x8c1aa13258928e3af969f8f46666dd7dba0b052d` | ✅ | 1 |
| SementsulSwapRouter | `0x061b24ea2a6198f8dda1ef6faa70652e92c93605` | ✅ | 1 |
| SementsulV3Quoter | `0x35119e821c1a899ed60990e46f4ce73ef30b7b51` | ✅ | 1 |
| SementsulPoolViewAdapter | `0x8779b055a355adbcec49af3b99beaac2bc8d0058` | ✅ | 1 |
| V3Pool WBNB/slisBNB 0,05% (рабочий) | `0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187` | ✅ | 1 |
| V3Pool WBNB/USDT 0,05% (пустой) | `0x099511Abd308B9bfCbdbcDE21e13e0AD00d2D504` | ✅ | 1 |
| V3Pool WBNB/slisBNB 0,25% (пустой) | `0xcd1500ba60083856629569C15c212c4388f61417` | ✅ | 1 |
| SementsulFactory (V2) | `0x6f950C2212754f54Cf4e99EBA6c3F699725B89b6` | ✅ | 200 |
| SementsulRouter (V2) | `0x2069336bD5E70c4F359Ff4142a8B072D074cbbe6` | ✅ | 200 |
| V2 пара WBNB/SEM | `0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18` | ✅ | 200 |

Старые контракты (тоже верифицированы, кроме одного):

| контракт | адрес | статус |
|---|---|---|
| Old V3Factory | `0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9` | ✅ |
| Old V3Router | `0xf98b7f4effb34dae1f785010ecf71ff796e7fdd1` | ✅ |
| Old V3Pool WBNB/USDT | `0x37c7702B589c69D1e4f4ad32E19f372ED6780278` | ✅ |
| Old V3Pool WBNB/USDT (ранний) | `0x3688726E5811E766A0cA014dCEC24622c0d02583` | ✅ |
| Old V3Pool WBNB/slisBNB | `0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC` | ✅ |
| **Old SwapRouter** | `0x7e9C223A53Afa8f57374F5AC12773e8CB2405A3e` | ❌ **невозможно** |

## Почему старый SwapRouter не верифицируется

Он в сети 6 703 байта, а текущий исходник собирается в 7 176 байт — разница
473 байта. Это ровно то, что добавили позже: `_checkLimitSide()` и проверку
направления лимита. Контракт в сети собран из ПРЕЖНЕЙ версии
`SementsulSwapRouter.sol`, которой в репозитории больше нет.

Верифицировать его текущим кодом нельзя в принципе: Etherscan пересобирает
исходник и сравнивает байткод. Чтобы верифицировать, нужен исторический
исходник из коммита до правки лимита.

Контракт при этом безопасен для использования не был и остаётся: он указывает
на старую фабрику `0xc0B597…` и старый пул. Рабочий роутер — новый,
`0x061b24ea…`, и он верифицирован.

## Две ошибки, из-за которых первая попытка провалилась

### 1. `runs: 200` вместо `runs: 1`

`scripts/verify.mjs` отправлял настройки оптимизатора `runs: 200`, а контракты
собирались с `runs: 1` (`scripts/compile.mjs` и `foundry.toml`). Etherscan
собирал другой байткод и отвечал:

```
Fail - Unable to verify. Compiled contract deployment bytecode does NOT match
the transaction deployment bytecode.
```

Это **та же рассинхронизация, что уже один раз стоила нам неверного размера
фабрики**: тесты гоняли байткод 24 564 байта, а в сеть уходил 24 914. Тогда
причиной было `runs: 200` в `compile.mjs` против `runs: 1` в `foundry.toml`.
Теперь то же самое повторилось в `verify.mjs`.

Исправлено: `SETTINGS.optimizer.runs = 1`.

### 2. Неполный список исходников

`scripts/verify.mjs` собирал standard-json из фиксированного списка семи
файлов:

```js
for (const f of ['SementsulV2.sol', 'SementsulV3.sol', 'SementsulV3Router.sol',
                 'SementsulV3Math.sol', 'SementsulRouter.sol',
                 'SementsulToken.sol', 'interfaces.sol'])
```

В нём не было `SementsulSwapRouter.sol`, `SementsulV3Quoter.sol` и
`SementsulPoolViewAdapter.sol`. Etherscan отвечал:

```
Fail - Unable to verify. Unable to locate ContractName
'contracts/SementsulSwapRouter.sol:SementsulSwapRouter',
did you specify the correct Contract Name ?
```

Файл, которого нет во входе, невозможно ни скомпилировать, ни найти.
Исправлено: теперь берутся все `.sol` из `contracts/` через `readdirSync`.

## Что ещё было сломано

### Адаптер принимает один аргумент, а не два

`SementsulPoolViewAdapter` имеет конструктор `constructor(address _pool)` —
один адрес. В `verify.mjs` он попадал под общее правило
`['address','address']` и падал на кодировании:

```
ABI encoding params/values length mismatch.
Expected length (params): 2
Given length (values): 1
```

Добавлена отдельная ветка `['address']`. Аргумент — `wbnbUsdtV3Pool`
(`0x0995…d504`), потому что адаптер задеплоен именно под этот пул; проверено
чтением `POOL()` с контракта.

### BscScan V1 API отключён

`https://api.bscscan.com/api` отдаёт HTML-страницу вместо JSON. Все запросы
переведены на `https://api.etherscan.io/v2/api` с обязательным `chainid=56`.

### POST, а не query string

При отправке исходника 206 КБ через query string nginx отвечал
`414 Request-URI Too Large`. `chainid` и `apikey` идут в строке запроса,
остальное — в теле POST.

## Сверка артефактов с сетью

Проверено `scripts/diag-artifacts.mjs`: `deployedBytecode` из
`src/contracts/artifacts.json` сравнивался с `eth_getCode`.

- **SementsulV3Pool — совпадает полностью.**
- Остальные расходятся **только в слотах неизменяемых значений**
  (immutables): адрес админа, адрес WBNB, адрес фабрики подставляются при
  деплое, а в артефакте стоят нулями. Это нормально и верификации не мешает.

Деплой шёл из `src/contracts/artifacts.json` (его собирает
`scripts/compile.mjs`), а не из `foundry-out` — последний нужен только тестам.
Сверять надо именно `artifacts.json`.

## Скрипты

| файл | назначение |
|---|---|
| `scripts/verify.mjs` | основная верификация всех контрактов |
| `scripts/check-verification.mjs` | независимая проверка статуса через API |
| `scripts/diag-verify.mjs` | диагностика: пути исходников, байткод, настройки |
| `scripts/diag-artifacts.mjs` | сверка `artifacts.json` с кодом в сети |
| `scripts/verify-old-swaprouter.mjs` | попытка верификации старого роутера |

## Проверка

```powershell
node scripts/check-verification.mjs
```

Ожидаемый результат: **10 из 10 верифицированы** (для актуальных контрактов).