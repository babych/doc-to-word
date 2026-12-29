# DocToWord

Вебзастосунок для конвертації PDF, сканів та фото у редагований документ Word (`.docx`) на базі Cloudflare Pages.

**Live:** https://doc-to-word.pages.dev

## Можливості
- **З Gemini API-ключем:** точне розпізнавання через **Gemini Vision** (`gemini-2.5-flash`) із виправленням артефактів OCR, збереженням жирного шрифту та двоколонкової таблиці реквізитів.
- **Без ключа (повністю в браузері):**
  - для цифрових PDF — локальне витягування текстового шару через `pdf.js`;
  - для сканів та фото — локальний OCR через `Tesseract.js` (`ukr+eng`).
- **Редагування перед експортом:** перевірка та правка заголовка, дати, абзаців і таблиці сторін прямо на сторінці.
- **Експорт у `.docx`:** генерація чистого Word-документа (Times New Roman, A4, вирівнювання, таблиця без рамок) на клієнті через `docx.js`.

## Структура
- `public/index.html`, `public/styles.css`, `public/app.js` — статичний фронтенд.
- `functions/api/extract.js` — Cloudflare Pages Function для проксіювання запитів до Gemini Vision.
- `functions/api/health.js` — діагностичний ендпоінт.

## Деплой на Cloudflare Pages
```bash
npx wrangler pages deploy public --project-name doc-to-word --branch main
```

Опціонально (щоб не вводити ключ у браузері):
```bash
npx wrangler pages secret put GEMINI_API_KEY --project-name doc-to-word
```
