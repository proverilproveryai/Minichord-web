# Minichord Web

Сенсорный инструмент для Safari на iPhone и iPad по мотивам [minichord Бенжамена Пуальве](https://github.com/BenjaminPoilve/minichord). На экране — матрица из 21 кнопки и арфа из 12 струн. Музыкальные правила и этапы разработки описаны в [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md).

## Запуск и публикация

Требуется Node.js 22.18+ в ветке 22 или более новая LTS.

```sh
npm ci
npm run dev
```

Для локального теста на iPhone или iPad откройте адрес **Network**, который выводит Vite. Оба устройства должны быть в одной сети. Нажмите **Включить звук**, возьмите аккорд и проведите пальцем по арфе. Сочетайте строки одного столбца для расширенных аккордов. ♯ повышает их на полутон. **Удержание** сохраняет аккорд после отпускания и гасит его при выключении. **Заглушить всё** сбрасывает удержание и отпускает обе партии.

```sh
npm test
npm run build
npm run preview
```

`npm run dev` и `npm run preview` запускают временные локальные серверы. Для публикации выберите **Settings → Pages → Build and deployment → Source → GitHub Actions**. Workflow в репозитории собирает и публикует `dist/` при push в `main`. После успешного деплоя ссылка на сайт будет в окружении `github-pages`. [Настройка GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## MIDI в браузере

В браузере с Web MIDI откройте страницу по HTTPS или через localhost. В меню **MIDI** задайте выход и канал каждой партии и, при необходимости, источник Clock. Если доступен один выход, обе партии используют его на канале 1 по умолчанию. У оригинального minichord два USB-выхода, с каналом 1 на каждом. [Руководство minichord](https://minichord.com/user_manual/#midi-support)

## BLE MIDI с Ableton Live на Mac

Для прототипа нужны macOS, Xcode и реальный iPhone или iPad с iOS/iPadOS 16+. Выполните `npm ci` и `npm run build:ios`, откройте `ios/Minichord.xcodeproj`, выберите команду подписи и при необходимости свой Bundle Identifier. После изменения веб-кода повторите сборку `build:ios`.

1. В оболочке выберите **MIDI → Подключить MIDI → Объявить устройство по BLE MIDI…**. На Mac в **Audio MIDI Setup → MIDI Studio → Bluetooth** подключитесь к iPhone или iPad.
2. Вернитесь в MIDI-меню Minichord и выберите выход Mac. Вход Clock подберётся автоматически для однозначной пары из одной сущности Core MIDI. При необходимости выберите источник вручную в том же меню.
3. В Live включите **Sync** у выхода в сторону iPhone/iPad и **Track** у соответствующего входа. Выберите **Song** для проверки запуска с позиции проекта. Выберите вход на MIDI-дорожке и сыграйте обе партии.
4. Выполните тесты на 60, 120 и 180 BPM. Проверьте старт, паузу и продолжение, запуск из середины проекта, смену темпа под нагрузкой, игру на арфе и переподключение. Сопоставьте число импульсов со временем и темпом ведущего, а фазу — с транспортом Live. Снимите разброс интервалов в мс на ровном темпе. Счётчик «Длинные интервалы» отмечает интервалы больше 1,75 от недавней медианы. Темповые изменения и пакетная доставка также могут влиять на этот счётчик.

Режим BLE Peripheral и измерения тайминга требуют проверки на устройствах. [Подключение BLE MIDI на Mac](https://support.apple.com/en-mide/guide/audio-midi-setup/ams33f013765/mac) · [Clock в Ableton Live](https://help.ableton.com/hc/en-us/articles/209071149-Synchronizing-Live-via-MIDI)

## Ableton Note на том же iPhone или iPad

В оболочке выберите **Локальный выход для Ableton Note**, затем включите источник **Minichord Web Local** в настройках MIDI Input приложения Note. Проверьте приём нот при переключении или одновременной работе приложений. Note документирует Ableton Link для синхронизации. Проверка LinkKit в оболочке остаётся отдельным экспериментом. [Руководство Note](https://www.ableton.com/en/note/manual/) · [Ableton LinkKit](https://github.com/Ableton/LinkKit)
