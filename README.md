# StarStore | C13. Інтернет-магазин

**ІТІНФ-23-2** · Леонова Дар’я Вадимівна · Потихенський Валерій Олександрович

[Запуск](#setup) · [Перевірка](#checks) · [Архітектура](#architecture) · [Лабораторні роботи](#labs) · [Внесок учасників](#team)

**Обмін даними у Web-застосунках.** Покупець обирає варіант товару, резервує його на 15 хвилин і оплачує замовлення. Менеджер підтверджує відправлення. Покупець отримує сповіщення через WebSocket.

**Розподілені та паралельні обчислення.** Сервіс приймає заявки маркетплейсів. Чисельне інтегрування дає прогноз кількості замовлень для планування відвантажень. Spark обчислює виручку за категоріями й тижнями та аналізує додавання товарів до кошика в часових вікнах.

Обидва канали резервують товар у спільній базі PostgreSQL. Залишок не може стати від’ємним. У межах однієї робочої області оплачене замовлення маркетплейсу може потрапити лише до однієї хвилі відвантаження.

<a id="setup"></a>

## Запуск

Для локального запуску потрібні Git, Node.js 26 і Docker з Compose. Команди нижче виконуються в PowerShell.

<details>
<summary>Перевірені версії, ресурси та порти</summary>

### Середовище виконання

Проєкт розроблено та перевірено у Windows із Docker Desktop та WSL2.

- Docker Engine 29.10.2
- Docker Compose 5.8.1
- Node.js 26 для локальних сценаріїв
- Node.js 24 у контейнерах
- PostgreSQL 17 у контейнері
- Під час налаштування Docker мав 16 логічних процесорів і 15,52 ГіБ пам’яті.

### Порти

| Порт | Компонент |
|---|---|
| 3000 | Nginx |
| 5173 | Frontend |
| 5433 | PostgreSQL |
| 8000 | DPC API |
| 8001 | Web app-a |
| 8002 | Web app-b |
| 8090 | Симулятор еквайра |

</details>

```powershell
git clone https://github.com/mxMIFIX/online-shop.git
cd online-shop
```

Встановити залежності:

```powershell
npm ci
npm --prefix backend ci
npm --prefix frontend ci
```

Створити файл конфігурації:

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

У кореневому `.env` задати окремі випадкові значення для `POSTGRES_PASSWORD`, `API_TOKEN`, `JWT_SECRET`, `RAY_SECRET`, `BUYER1_PASSWORD`, `BUYER2_PASSWORD`, `MANAGER_PASSWORD`. Використати 64 шістнадцяткові символи для кожного нового значення. Не змінювати паролі вже створеної бази. Для штатного запуску встановити `DPC_MODE=ray`, `IN_FLIGHT_LIMIT=3`, `QUEUE_CAPACITY=20`, `RECEIVER_DELAY_MS=0`, `RAY_FAULTS=off`, `FAULTS=off`.

Для генерації токена:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Запустіть сервери й перевірте готовність. Контейнер `migrate` автоматично застосовує міграції та додає початкові дані.

```powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps -a
```

Коли сервіси будуть готові, виконайте `npm --prefix frontend run dev` і відкрийте [магазин](http://localhost:5173).

[Web API](openapi.yaml) · [DPC API](dpc/openapi.yaml) · [Події](asyncapi.yaml)

<details>
<summary>Готовність сервісів, варіанти товарів і зупинка</summary>

```powershell
docker compose ps -a
docker compose exec etcd /usr/local/bin/etcdctl endpoint health
Invoke-RestMethod http://localhost:3000/ready
Invoke-RestMethod http://localhost:8000/health
```

Дочекатися готовності API, обох Web-серверів і шлюзів. Для одноразових контейнерів `migrate`, `broker-init` і `cart-init` очікуваний стан після успішного виконання становить `Exited (0)`. Якщо варіанти Mouse Pad ще не підготовлено, виконати [команди ЛР6](#lab6).

### Зупинка

```powershell
docker compose down
```

Команда зберігає іменовані томи. Для відновлення координації потрібні узгоджені дані PostgreSQL і etcd. Видалення лише тому etcd може повернути лічильник ревізій до значення, нижчого за вже зареєстроване покоління.

</details>

<details>
<summary>Маршрути Web і DPC</summary>

### Web

| Метод | Маршрут | Призначення |
|---|---|---|
| GET | `/health` | Перевірка сервера |
| GET | `/ready` | Готовність приймати запити, під час зупинки повертає 503 |
| GET | `/v1/products` | Каталог товарів і доступні варіанти |
| POST | `/v1/auth/register`, `/v1/auth/login` | Реєстрація та вхід |
| POST | `/v1/auth/refresh`, `/v1/auth/logout` | Відновлення та завершення сесії |
| GET | `/v1/me` | Поточний користувач |
| GET | `/v1/staff/dispatch` | До 50 оплачених замовлень для відправлення |
| POST | `/v1/staff/orders/{id}/ship` | Підтвердження відправлення менеджером |
| GET | `/v1/staff/products` | Каталог менеджера |
| POST | `/v1/products/{id}/close`, `/v1/products/{id}/reopen` | Керування продажем |
| POST | `/v1/ws-tickets` | Одноразовий квиток |
| GET | `/v1/ws` | Перехід на WebSocket |
| GET | `/v1/me/notifications/head`, `/v1/me/notifications` | Позиція та історія сповіщень |
| POST | `/v1/orders` | Створення замовлення |
| GET | `/v1/orders` | Власні замовлення |
| GET | `/v1/orders/{id}` | Деталі замовлення та ETag |
| PATCH | `/v1/orders/{id}` | Оновлення адреси з If-Match |
| POST | `/v1/orders/{id}/cancel` | Скасування активного резерву |
| POST | `/v1/orders/{id}/payments` | Початок оплати |
| GET | `/v1/operations/{id}` | Поточний стан оплати |

З ЛР3 для замовлень потрібен `Authorization: Bearer <JWT>`. Заголовок `X-User-Id` відхиляється.

### DPC

| Метод | Маршрут | Призначення |
|---|---|---|
| GET | `/health` | Перевірка сервісу |
| POST | `/v1/order-requests` | Приймання заявки |
| GET | `/v1/order-requests/{id}` | Стан заявки |
| GET | `/v1/stock/{id}` | Стан ресурсу |
| GET | `/metrics` | Метрики оброблення |
| GET | `/metrics/prom` | Метрики Prometheus |
| POST | `/v1/reports/main/refresh` | Оновити звіт |
| GET | `/v1/reports/main` | Стан і результат |
| GET | `/v1/reports/main/reference` | Еталон |
| POST | `/v1/compute` | Чисельне інтегрування |
| GET | `/v1/histogram` | Гістограма замовлень |
| GET | `/v1/panel`, `/v1/panel/batch` | Потокові результати й пакетний еталон |
| GET | `/v1/coordinator` | Власник ролі, покоління та стан реєстрації |
| GET | `/v1/history/check` | Перевірка поколінь, повторів і годинника Лемпорта |
| GET | `/v1/history` | Історія операцій з параметрами scope і after |

Предметні маршрути DPC потребують заголовка `Authorization: Bearer <API_TOKEN>`.

Контракти:

- [Web OpenAPI](openapi.yaml)
- [DPC OpenAPI](dpc/openapi.yaml)
- [Події AsyncAPI](asyncapi.yaml)

</details>

<a id="checks"></a>

## Перевірка всіх шести робіт

Запускайте на тестових даних без активних покупок. Сценарій змінює дані, перезапускає сервіси, моделює відмови й записує результати в `experiments/latest`. Потрібен локальний образ `starstore-backend:lab5` або тег `lab5`. Поза Windows задайте `PHYSICAL_CORES`.

```powershell
node --env-file=.env scripts/check-all.mjs
```

Переглянути план без запуску можна командою `node scripts/check-all.mjs --plan`. Ознака успіху в кінці журналу `PASS StarStore Web + DPC 1-6`.

Пройдено 28 модульних тестів, 43 інтеграційні тести Web та спільну перевірку ЛР1-6. [Результати запуску](experiments/run-2026-12-26) містять вимірювання й плани Spark. У каталогах experiments/lab1 ... experiments/lab6 збережено попередні серії.

<details>
<summary>Тестові користувачі, ручна перевірка оплати й відправлення</summary>

У checks.yaml користувач reader має відповідати покупцеві. Сценарій перевіряє стан Mouse Pad до резервування, після створення замовлення та після скасування. Потрібна щонайменше одна доступна одиниця. При перериванні резерв спливає автоматично.

Сценарій checks.yaml перевіряє невід’ємність залишку. Точну зміну кількості перевіряють scripts/lab1.mjs і scripts/test-order-changes.mjs.

Для перевірки інтерфейсу після складання frontend запустіть `node scripts/check-dispatch.mjs`. Окремий профіль Chromium отримує тестові відповіді без доступу до реальних замовлень. Інтеграцію з БД перевіряє check-payments.mjs.

Для викладацького check у checks.yaml зазначені вибрані пункти поза ядром. Дані входу передаються окремо. Для buyer1@example.com, buyer2@example.com та manager@example.com підставте відповідні значення BUYER1_PASSWORD, BUYER2_PASSWORD та MANAGER_PASSWORD, задані при ініціалізації БД. OpenAPI не підставляє змінні автоматично. Приклад normal для входу відповідає прикладу реєстрації нового покупця. Приклад scarce розраховано на початкові 15 одиниць USB Microphone. Перед дослідом перевірте фактичний залишок. У прикладах DPC засіб check підставляє новий UUID замість {uuid}. Для ручного запуску замініть його самостійно.

Перевірка інтерфейсу у двох профілях браузера. Покупець оформлює замовлення та оплачує його. Перевірте повідомлення із залишком. Менеджер у другому профілі оновлює «До відправлення» та підтверджує відправлення. У першому профілі перевірте отримання повідомлення та стан замовлення після оновлення списку. Повернення міграції ShippingNotice заблоковане за наявності повідомлень про відправлення, щоб зберегти історію.

</details>

<details>
<summary>Перевірки окремих компонентів та попередження Redocly</summary>

### Попередження Redocly

Для обох контрактів перевірено 13 попереджень контрольного запуску. Правила лінтера залишено ввімкненими.

| Причина | Кількість | Рішення |
|---|---:|---|
| info-license | 2 | У кореневому пакеті вказано ISC, у серверному UNLICENSED. Ліцензію API має визначити команда. |
| no-server-example.com | 2 | localhost вказує на навчальний стенд з портами 3000 та 8000. |
| operation-2xx-response | 1 | Успішний перехід на WebSocket має код 101. |
| operation-4xx-response | 5 | Для Web health і ready та DPC health, metrics і metrics/prom не оголошуємо вигадані помилки клієнта. |
| no-invalid-media-type-examples | 1 | Приклад forbidden передає заборонене поле status для перевірки відповіді 422. |
| no-invalid-media-type-examples | 2 | У normal та antifraud значення {uuid} замінюється перед запитом. Буквальний шаблон не є UUID. |

### Перевірка ЛР6

На локальному стенді закрити вкладки магазину й дочекатися завершення поточних оплат. Для перевірки оновлення потрібен локальний образ `starstore-backend:lab5` або Git-тег `lab5`. У разі першого запуску виконати підготовку варіантів. Перевірки запускати послідовно.

```powershell
npm run check:code
node --env-file=.env scripts/variants.mjs prepare
node --env-file=.env scripts/check-rollout.mjs
node --env-file=.env scripts/check-coordination.mjs
```

Ознаки успіху: `PASS Web rollout` та `PASS DPC coordination`. [Результати й умови експериментів](#lab6).

### Перевірка ЛР5

Після запуску контейнерів і закриття вкладок магазину виконати:

```powershell
node --env-file=.env scripts/check-stream.mjs --all
```

Команда запускає досліди WebSocket і Spark. Інтерфейс перевіряється окремо у браузері. Попередні роботи мають власні сценарії.

### Перевірка ЛР4

Після запуску контейнерів виконати:

```powershell
npm run check:lab4
```

Команда перевіряє OpenAPI, збирає проєкт, запускає модульні та інтеграційні тести Web, симулятор, сценарії оплати та Spark. Виконувати в окремому навчальному середовищі без інших оплат. Для ЛР3 збережено npm run check:lab3.

| Команда | Призначення |
|---|---|
| `npm run check:code` | Перевірка коду та контрактів |
| `npm run test:unit` | Модульні тести |
| `npm run test:web` | Інтеграційні тести Web |
| `npm run test:dpc` | Інтеграційні тести DPC |
| `npm run experiment:load` | Дослідження перевантаження |
| `npm run experiment:lab1` | Конкурентний доступ, закон Літтла, завершення роботи |

Перевірка ЛР3 тимчасово зупиняє та повторно запускає контейнер `api`.

Інтеграційний тест DPC списує одну одиницю демонстраційного товару Mouse Pad.

Результати повторних запусків записуються до `experiments/latest`.

</details>

<a id="architecture"></a>

## Архітектура

Запити з React надходять через Nginx до одного з двох екземплярів NestJS. PostgreSQL зберігає замовлення та залишки. Обробник платежів отримує події з Kafka і звертається до симулятора еквайра. Шлюзи WebSocket передають сповіщення покупцям.

Сервіс DPC передає заявки виконавцям Ray. Координатори через etcd обирають лідера для формування хвиль відвантаження. PostgreSQL перевіряє покоління лідера перед записом результату.

<details>
<summary>Компоненти й технології</summary>

| Компонент | Технології |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend | NestJS, TypeScript |
| База даних | PostgreSQL 17 |
| ORM | TypeORM |
| Балансування навантаження | Nginx |
| Контейнеризація | Docker Compose |
| Контракт API | OpenAPI 3.1 |
| Тестування | Jest, Supertest |
| Розподілені задачі | Python 3.11, Ray 2.49.2 |
| Перевірка специфікації | Redocly CLI |
| Брокер подій | Kafka 4.3.1, KRaft, 3 розділи теми domain-events |
| Обробка платежів | Python 3.12, PostgreSQL, SQLite в симуляторі |
| Пакетна аналітика | Spark 3.5.5, PyArrow 18.1.0, Parquet |
| Сповіщення | WebSocket, два шлюзи, Kafka |
| Потокова аналітика | Spark Structured Streaming, Kafka |
| Координація | etcd, два координатори Python, PostgreSQL |

</details>

<details>
<summary>Схеми взаємодії Web, DPC і спільний сценарій</summary>

### Оформлення та оплата

```mermaid
flowchart LR
    UI[React] --> N[Nginx]
    N -->|HTTP| Apps[app-a та app-b]
    Apps --> DB[(PostgreSQL)]
    DB -->|outbox| P[Publisher]
    P --> K[Kafka]
    K -->|domain-events| W[Worker]
    W --> Sim[Симулятор еквайра]
    W -->|результат оплати| DB
    K -->|notifications| GW[gateway-a та gateway-b]
    DB -->|web_logout| GW
    N <-->|WebSocket| GW
```

У штатному режимі Nginx розподіляє запити за алгоритмом `least_conn`. Під час контрольного оновлення частку трафіку для нового сервера задає `split_clients`.

### Заявки маркетплейсів і відвантаження

```mermaid
flowchart TD
    M[Маркетплейс] --> API[DPC API]
    API --> Q[Обмежена черга FIFO]
    Q --> Pool[Пул обробників]
    Pool --> RH[ray-head]
    RH --> RW[ray-worker]
    RW --> Receiver[Приймач результату в API]
    Receiver --> DB[(PostgreSQL)]
    A[coordinator-a] --> ET[etcd]
    B[coordinator-b] --> ET
    A -->|реєстрація і запис| DB
    B -->|реєстрація і запис| DB
    API -->|власник ролі| ET
    API -->|історія| DB
```

DPC API приймає заявки в окремому процесі. Ray виконує перевірку, а приймач результату фіксує ефект за ідентифікатором замовлення. Координатор із чинним поколінням включає оплачені заявки до хвилі.

### Пакетна та потокова аналітика

```mermaid
flowchart LR
    API[DPC API] --> Runner[spark-runner]
    Runner --> Master[spark-master]
    Master --> Workers[Два виконавці Spark]
    Workers --> Data[(Parquet)]
    Gen[Генератор кошика] -->|cart-events| K[Kafka]
    K --> Stream[Spark Structured Streaming]
    Stream --> Panel[(panel_data)]
    Panel --> API
```

### Спільний проєкт

Web і DPC використовують спільні ідентифікатори товарів та таблицю `stock`.

Правило резервування реалізовано у `backend/src/stock/reserve-stock.ts`.

Перевірка доступної кількості та зменшення залишку виконуються атомарним SQL-запитом у межах транзакції.

Кожне замовлення обробляється лише своїм каналом.

</details>

<details>
<summary>Модель даних, діаграми станів та інваріанти</summary>

| Сутність | Призначення |
|---|---|
| users | Покупці та менеджери |
| products | Каталог товарів |
| stock | Доступні залишки товарів |
| shop_orders | Замовлення покупців |
| order_lines | Позиції замовлень |
| order_requests | Асинхронні заявки маркетплейсів |
| order_effects | Результати оброблення заявок за order_id |
| payment_operations, outbox_events | Операції оплати та події для публікації |
| web_sessions, ws_tickets, notifications | Сесії, одноразові квитки та сповіщення |
| shipment_roles | Поточний власник, покоління і логічний час ресурсу |
| shipment_items | Склад хвиль відвантаження |
| shipment_history | Історія реєстрацій, прийнятих і відхилених операцій |

### ER-діаграма каталогу й замовлень

```mermaid
erDiagram
    users ||--o{ shop_orders : "створює"
    shop_orders ||--|{ order_lines : "містить"
    products ||--o{ order_lines : "входить"
    products ||--o| stock : "має"
    products ||--o{ order_requests : "замовляється"

    users {
        uuid id PK
        varchar email UK
        enum role
    }

    products |o--o{ products : "має варіанти"

    products {
        uuid id PK
        uuid parent_id FK
        varchar variant_size
        varchar variant_color
        boolean variants_enabled
        varchar title
        integer price_minor
        char currency
        boolean on_sale
        timestamptz created_at
    }

    stock {
        uuid product_id PK, FK
        integer qty
    }

    shop_orders {
        uuid id PK
        uuid user_id FK
        bigint total_minor
        char currency
        enum status
        integer version
        varchar delivery_address
        timestamptz created_at
        timestamptz expires_at
    }

    order_lines {
        uuid order_id PK, FK
        uuid product_id PK, FK
        integer qty
        integer unit_price_minor
    }

    order_requests {
        uuid id PK
        uuid product_id FK
        integer qty
        text state
        text reason
        bigint paid_minor
        char currency
        timestamptz created_at
        float8 received_ms
        float8 started_ms
        float8 finished_ms
        float8 delivered_ms
    }
```

### Стани замовлення

```mermaid
stateDiagram-v2
    [*] --> held
    held --> expired : Завершення резерву
    held --> paid : Оплата
    held --> cancelled : Скасування
    expired --> [*]
    cancelled --> [*]
    paid --> shipped : Підтвердження менеджера
    shipped --> [*]
```

Скасування й завершення строку резерву повертають товар на склад. Після оплати користувач отримує одне сповіщення про оплату із залишком кожного товару на момент обробки. Менеджер відкриває «До відправлення», оновлює список і підтверджує відправлення. Сервер під блокуванням рядка змінює paid на shipped, збільшує версію, записує order.shipped у вихідну чергу та окреме сповіщення власника. Повтор не змінює залишок і не створює нових подій. Хвилі DPC стосуються окремих заявок order_requests.

### Стани заявки маркетплейсу

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> processing
    processing --> done
    processing --> rejected
    processing --> failed
    queued --> failed : Аварійне переривання
    done --> [*]
    rejected --> [*]
    failed --> [*]
```

| Стан | Значення |
|---|---|
| queued | Очікування в черзі |
| processing | Оброблення заявки |
| done | Успішне завершення |
| rejected | Відхилення за предметним правилом |
| failed | Технічна помилка |

## Інваріанти та параметри моделі

- Залишок товару завжди невід’ємний.
- Кількість товару в одній позиції становить від 1 до 100 одиниць.
- Замовлення містить від 1 до 50 різних позицій.
- Вартість визначається сервером.
- Грошові суми зберігаються цілими числами в копійках.
- Валюта розрахунків UAH.
- Тривалість резервування становить 15 хвилин.
- Покупець має доступ лише до власних замовлень.
- Повторне оброблення завершеної заявки не повинно призводити до повторного списання товару.

Навчальні параметри DPC:

| Параметр | Значення |
|---|---:|
| Кількість обробників | 3 |
| Місткість черги | 20 |
| Затримка антифроду | від 80 до 400 мс |
| Ліміт антифроду | 50 одиниць |
| Розмір вибірки метрик | 1000 останніх оброблень |

</details>

<details>
<summary>Структура репозиторію</summary>

| Каталог або файл | Призначення |
|---|---|
| `backend/src/products` | Каталог товарів |
| `backend/src/orders` | Створення замовлень і керування резервами |
| `backend/src/stock` | Спільна логіка резервування |
| `backend/src/dpc` | Черга, обробники та асинхронний API |
| `backend/src/database` | Сутності та міграції |
| `backend/src/common` | Журналювання, помилки й допоміжні функції |
| `backend/test` | Інтеграційні тести Web API |
| `frontend` | Клієнтський застосунок |
| `shared` | Типи даних, згенеровані зі специфікації |
| `infrastructure` | Nginx, Ray, payments, external-sim та Spark |
| `scripts` | Сценарії перевірок і дослідів |
| `experiments/lab1` … `experiments/lab6` | Збережені результати дослідів |
| `openapi.yaml` | Контракт Web API |
| `dpc/openapi.yaml` | Контракт DPC API |
| `compose.yaml` | Конфігурація контейнерів |
| `compose.override.yaml` | Потокова обробка, etcd, координатори та їхні томи |
| `infrastructure/gateway` | WebSocket і перевірка з’єднань |
| `infrastructure/stream` | Інтеграція Kafka, Spark, контрольні точки та публікація панелі |
| `infrastructure/coordinator` | Оренда в etcd і формування хвиль |
| `docs` | Архітектурні рішення |
| `checks.yaml` | Налаштування перевірки проєкту |

</details>

<a id="labs"></a>

## Лабораторні роботи та досліди

Розгорніть потрібну роботу, щоб побачити реалізовані пункти, команди перевірки та результати.

<a id="lab1"></a>

### ЛР1. Каталог, замовлення, резервування / Черга та паралельні обробники

<details>
<summary>Реалізація, досліди та результати</summary>

| Курс | Реалізація та пункти | Результат перевірки |
|---|---|---|
| Web | [Каталог і замовлення](backend/src/orders) · О1.1-О1.7, Д1.3, Д1.4 | Резерв на 15 хв, курсорна пагінація, Problem Details і трасування. Зі 100 одночасних запитів 10 створили замовлення, 90 отримали HTTP 409. |
| DPC | [Черга та пул](backend/src/dpc) · О1.1-О1.5, Д1.2, Д1.4 | За останню одиницю змагалися троє покупців. Без синхронізації продано 3 одиниці, із захистом 1. Під час зупинки завершено всі 24 заявки. |

Для локального пулу встановіть `DPC_MODE=local` у `.env`. Після перевірки поверніть `ray` і повторіть `docker compose up -d api`. Режим без захисту використовуйте лише на тестових даних.

```powershell
docker compose up -d api
npm run check:lab1
```

Результати за 26.12.2026: [results.json](experiments/run-2026-12-26/results.json) · [dpc-load-result.json](experiments/run-2026-12-26/dpc-load-result.json)

</details>

<a id="lab2"></a>

### ЛР2. Повтори запитів і конкурентні зміни / Інтегрування та синхронізація

<details>
<summary>Реалізація, досліди та результати</summary>

| Курс | Реалізація та пункти | Результат перевірки |
|---|---|---|
| Web | [Резервування та повтори](scripts/web-lab2.mjs) · О2.1-О2.4, Д2.4, Д2.5 | Ключ ідемпотентності захищає від повторного створення, версія замовлення від конфлікту змін. На 1000 запитів і 100 одиниць товару отримано 100 замовлень і 900 відповідей 409. |
| DPC | [Інтегрування](backend/compute.py) · О2.1-О2.4, Д2.2, Д2.5 | Для 1, 2 і 4 процесів прогноз за добу збігся з еталоном у 2400 замовлень. Без синхронізації 4 процеси дали 409,023. Блокування й локальні суми відновили результат 2400. |

Сценарій також перевіряє зміну адреси, повторне скасування та паралельну гістограму позицій замовлення.

```powershell
node --env-file=.env scripts/check-lab2.mjs
```

Результати за 26.12.2026: [web-lab2.json](experiments/run-2026-12-26/web-lab2.json) · [order-changes.json](experiments/run-2026-12-26/order-changes.json) · [dpc-lab2.json](experiments/run-2026-12-26/dpc-lab2.json)

</details>

<a id="lab3"></a>

### ЛР3. Вхід і права доступу / Ray і відновлення після відмови

<details>
<summary>Реалізація, досліди та результати</summary>

| Курс | Реалізація та пункти | Результат перевірки |
|---|---|---|
| Web | [Вхід і ролі](backend/src/auth) · О3.1-О3.4, Д3.1, Д3.3 | JWT, відкликання сесій, обмеження спроб входу та CORS. Чуже й відсутнє замовлення повертають 404. Спроба покупця зняти товар із продажу дає 403. |
| DPC | [Виконавці Ray](infrastructure/ray/ray_orders.py) · О3.1-О3.4, Д3.3, Д3.4 | Після збою виконавця заявку доставлено двічі. Залишок змінився з 498 до 495 один раз. Усі 12 одночасних повторів з однаковим ключем повернули один ID. |

За затримки приймача 500 мс частка відповідей 429 зросла з 31,11 % до 58,89 %.

```powershell
npm run check:lab3
```

Результати за 26.12.2026: [dpc-lab3.json](experiments/run-2026-12-26/dpc-lab3.json)

</details>

<a id="lab4"></a>

### ЛР4. Асинхронна оплата / Пакетний звіт Spark

<details>
<summary>Реалізація, досліди та результати</summary>

| Курс | Реалізація та пункти | Результат перевірки |
|---|---|---|
| Web | [Оплата через Kafka](infrastructure/payments/events.py) · О4.1-О4.5, Д4.1-Д4.3 | Після збою перед публікацією обробник завершив оплату з одним списанням і одним сповіщенням. Формат подій описано в [AsyncAPI](asyncapi.yaml). |
| DPC | [Пакетний звіт Spark](infrastructure/spark) · О4.1-О4.5, Д4.2, Д4.3 | Порівняно shuffle, broadcast і розподіл навантаження за допомогою salt. Виручка за категоріями й тижнями в усіх 40 групах збіглася з еталоном Python. |

Захист від повторного списання залежить від збереження рішень симулятора оплати.

```powershell
npm run check:lab4
```

Результати за 26.12.2026: [web-payments.json](experiments/run-2026-12-26/web-payments.json) · [spark/summary.json](experiments/run-2026-12-26/spark/summary.json)

</details>

<a id="lab5"></a>

### ЛР5. Сповіщення WebSocket / Потоковий аналіз кошика

<details>
<summary>Реалізація, досліди та результати</summary>

| Курс | Реалізація та пункти | Результат перевірки |
|---|---|---|
| Web | [WebSocket](infrastructure/gateway) · О5.1-О5.4, Д5.5, Д5.7 | Одноразові квитки, контроль зв’язку та відновлення історії. Після перезапуску одного шлюзу 10 із 20 з’єднань збереглися, ще 10 відновилися. |
| DPC | [Потік кошика](scripts/check-stream.mjs) · О5.1-О5.5, Д5.1 | За допустимого запізнення 2 хв враховано 4 з 5 подій, за 12 хв усі 5. Після відновлення з контрольної точки результат збігся з базовим. |

Параметр `--all` запускає перевірку обох шлюзів і потокові досліди з вікнами 5 та 10 хвилин.

```powershell
node --env-file=.env scripts/check-stream.mjs --all
```

Результати за 26.12.2026: [web-live.json](experiments/run-2026-12-26/web-live.json) · [dpc-stream.json](experiments/run-2026-12-26/dpc-stream.json)

</details>

<a id="lab6"></a>

### ЛР6. Варіанти товарів і поступове оновлення / Координація відвантажень через etcd

<details>
<summary>Реалізація, досліди та результати</summary>

| Курс | Реалізація та пункти | Результат перевірки |
|---|---|---|
| Web | [Варіанти й оновлення](docs/adr/ADR-001.md) · О6.1-О6.4, Д6.1, Д6.2 | Перевірено сумісність зі старим клієнтом і завершення активних запитів. Під час часткового оновлення нова версія отримала 45 із 388 запитів. За всі етапи зафіксовано 0 технічних помилок на 1518 запитів. |
| DPC | [Координація через etcd](docs/adr/ADR-002.md) · О6.1-О6.3, Д6.2, Д6.3 | Координатори використовують оренду й годинники Лемпорта. Після реєстрації покоління 21 PostgreSQL відхилив застаріле покоління 18 і незареєстроване 22. |

Для оновлення потрібен тег `lab5` або образ `starstore-backend:lab5`. Перевірку без захисту поколінь виконуйте лише на тестових даних.

```powershell
node --env-file=.env scripts/variants.mjs prepare
node --env-file=.env scripts/check-rollout.mjs
node --env-file=.env scripts/check-coordination.mjs
```

Результати за 26.12.2026: [web-rollout.json](experiments/run-2026-12-26/web-rollout.json) · [dpc-coordination.json](experiments/run-2026-12-26/dpc-coordination.json)

</details>

<a id="team"></a>

## Внесок учасників

| ЛР | Потихенський Валерій | Леонова Дар’я |
|---|---|---|
| 1 | База даних, REST API, Docker, Nginx, черга та обробники | Інтерфейс, тести, навантаження й документація |
| 2 | Ідемпотентність, повтори, зміни замовлень, інтегрування й гістограма | Тести, перевірка відновлення, експерименти та звіт |
| 3 | Тести API, перевірка відновлення, аналіз навантаження та звіт | Авторизація, ролі, інтерфейс менеджера та Ray |
| 4 | Тести, відновлення, аналіз вимірювань та звіт | Оплата, Kafka, інтерфейс оплати й пакетний звіт Spark |
| 5 | Перевірка сценаріїв, аналіз вимірювань та звіт | WebSocket, події кошика в Spark і панель результатів |
| 6 | Варіанти товарів, поступове оновлення, etcd і перевірка поколінь | Тести, аналіз експериментів та звіт |

Для ЛР4 використано ідеї [каркаса Web](https://github.com/a-kovt/web-interactions-course) та [каркаса DPC](https://github.com/a-kovt/distributed-parallel-computing-course) щодо конфігурації сервісів і сценаріїв відмов. Логіку оплати, дані C13, еталон, розрахунок і перевірки адаптовано до StarStore.
