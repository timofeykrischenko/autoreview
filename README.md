# autoreview

Авторевью PR через Claude на self-hosted раннере `claude-review`. Ревью живет в одном комментарии на язык и обновляется на каждом пуше.

Комментарий устроен так:

- первый прогон пишет полное ревью;
- каждый следующий прогон пишет сверху резюме PR на текущий коммит (что еще открыто), под ним первое ревью без спойлера, затем спойлер с двумя последними обновлениями, в конце изменения этого коммита.

## Подключение

```yaml
name: Claude auto-review

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  contents: read
  pull-requests: write

concurrency:
  group: claude-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    if: github.event.pull_request.draft == false
    runs-on: [self-hosted, claude-review]
    timeout-minutes: 20
    steps:
      - name: Checkout
        uses: actions/checkout@v5
        with:
          fetch-depth: 0
          ref: ${{ github.event.pull_request.head.sha }}

      - name: Run Claude auto-review
        uses: timofeykrischenko/autoreview@main
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          atlassian-email: ${{ secrets.ATLASSIAN_EMAIL }}
          atlassian-api-token: ${{ secrets.ATLASSIAN_API_TOKEN }}
```

## Параметры

| Параметр | По умолчанию | Назначение |
|---|---|---|
| `github-token` | | токен для чтения PR и записи комментария |
| `atlassian-email`, `atlassian-api-token` | пусто | доступ к Jira и Confluence, без них ревью идет без контекста задачи |
| `atlassian-base-url` | `https://535media.atlassian.net` | |
| `jira-project-prefix` | `DFUSION` | префикс ключа задачи в ветке или заголовке PR |
| `languages` | `ru` | языки через запятую, на каждый отдельный комментарий (`ru,en` в биддере) |
| `review-notes` | пусто | строки, которые добавляются к правилам промпта для конкретного репозитория |
| `linear-api-key` | пусто | ключ Linear API, без него задачи Linear не подтягиваются |
| `linear-team-prefix` | пусто | ключи команд Linear через запятую, например `ELEV,HAL` |
| `google-sa-key` | пусто | JSON-ключ сервисного аккаунта Google с доступом к документам задачи и к Google Docs из `CLAUDE.md` |

Стандарты берутся из `CLAUDE.md` и `CLAUDE_RU.md` (если есть) репозитория, а также Confluence-страниц и Google Docs, на которые они ссылаются. По ссылкам внутри этих Google Docs ревью идёт дальше на все уровни, всего не больше 20 документов. Документы скачиваются заново при каждом запуске ревью; чтобы документ попал в ревью, его нужно открыть сервисному аккаунту из `google-sa-key` на чтение. Что попало в стандарты, видно в логе джоба по строке `[auto-review] standards:`.

Контекст задачи ищется по ключу в ветке или заголовке PR: сначала ключ команды Linear из `linear-team-prefix`, потом ключ Jira. Из Linear берутся задача, родитель, проект с его overview и документами, вложения и Google Docs по ссылкам из всего этого; свёрнутый блок «RU Version (auto-translated)» отбрасывается. Ключи Atlassian, Linear и Google в окружение Claude не передаются.

С Linear и двумя языками:

```yaml
      - name: Run Claude auto-review
        uses: timofeykrischenko/autoreview@<sha>
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          languages: ru,en
          linear-api-key: ${{ secrets.LINEAR_API_KEY }}
          linear-team-prefix: ELEV,HAL
          google-sa-key: ${{ secrets.GOOGLE_SA_KEY }}
```

## Покрытие изменённых строк

Второй экшен в этом же репозитории, `coverage`. Тесты с покрытием запускает сам проект; экшен читает готовый отчёт lcov, считает покрытие строк, которые PR изменил, пишет итог одним комментарием и роняет шаг, если покрытие ниже порога. Общее покрытие проекта показывает для справки. Работает на обычном раннере GitHub.

```yaml
permissions:
  contents: read
  pull-requests: write

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - run: npm ci
      - run: npx vitest run --coverage --coverage.reporter=lcov

      - name: Coverage gate
        uses: timofeykrischenko/autoreview/coverage@main
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

| Параметр | По умолчанию | Назначение |
|---|---|---|
| `github-token` | | токен для записи комментария |
| `lcov` | `coverage/lcov.info` | один или несколько отчётов lcov, через пробел или с новой строки |
| `threshold` | `80` | порог покрытия изменённых строк, в процентах |
| `base-ref` | базовая ветка PR | ветка, с которой сравнивается PR |
| `comment` | `true` | `false` — комментарий не пишется, остаётся итог запуска |
| `comment-marker` | `<!-- coverage-gate v1 -->` | метка, по которой экшен находит свой комментарий |

В расчёт идут только строки из отчёта: какие файлы считать, задаёт настройка покрытия в проекте. Пути из отчёта пакета в монорепозитории (`apps/web/coverage/lcov.info` с путём `lib/a.ts`) экшен сам приводит к путям репозитория. Вне PR проверки нет, в итог запуска попадает только общее покрытие. Выходы шага: `patch`, `total`, `passed`.
