const SYSTEM_PROMPT = `Ти — точний OCR- та документ-парсер для ділових і юридичних документів (українською та іншими мовами).
Проаналізуй зображення сторінок документа та поверни СТРОГО валідний JSON без markdown-обгорток.

Правила:
1. Виправляй очевидні артефакти сканування/OCR (наприклад, "рн" -> "р-н", зайві пробіли перед комами/крапками).
2. Не вигадуй текст, якого немає на зображенні.
3. Ігноруй печатки поверх тексту, відновлюючи текст під ними, якщо він читається.
4. Якщо у шапці 1-ї сторінки є логотип/емблема/картинка (не печатка), вкажи її координати у полі "headerLogoBox": [ymin, xmin, ymax, xmax] у масштабі від 0 до 1000 (де 0,0 — верхній лівий кут, 1000,1000 — нижній правий кут). Якщо логотипа немає — поверни null.
5. Печатки та підписи внизу НЕ додавай у текст і НЕ включай у headerLogoBox.
6. Зберігай жирне виділення через фрагменти runs: [{"text": "...", "bold": true/false}].

Формат JSON:
{
  "headerLogoBox": [ymin, xmin, ymax, xmax],
  "title": "Назва документа (наприклад: ДОДАТКОВА УГОДА № 1) або порожній рядок",
  "subtitle": "Підзаголовок (наприклад: до Договору № 65 від ...) або порожній рядок",
  "place": "Місце складання (наприклад: с. Стовпин) або порожній рядок",
  "date": "Дата (наприклад: « ___ » грудня 2026 року) або порожній рядок",
  "blocks": [
    {
      "type": "paragraph",
      "align": "justify",
      "indent": true,
      "runs": [{"text": "Текст ", "bold": false}, {"text": "жирний", "bold": true}]
    }
  ],
  "parties": {
    "leftTitle": "ЗАМОВНИК",
    "leftSubtitle": "",
    "leftLines": ["рядок 1", "рядок 2"],
    "leftSignature": "Директор   В.БАБИЧ",
    "rightTitle": "ПОСТАЧАЛЬНИК",
    "rightSubtitle": "Товариство з обмеженою відповідальністю «Поділля Фінанс»",
    "rightLines": ["рядок 1", "рядок 2"],
    "rightSignature": "Директор   Б. ГВЯЗДОВСЬКИЙ"
  }
}

Якщо на сторінці немає таблиці реквізитів/сторін, встанови "parties": null.
Усі дати, номери рахунків IBAN, ЄДРПОУ, МФО, ІПН, email та телефони переноси максимально точно.`;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Gemini-Key",
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request, env }) {
  try {
    const userKey = request.headers.get("X-Gemini-Key")?.trim();
    const apiKey = env.GEMINI_API_KEY || userKey;
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: "Не налаштовано GEMINI_API_KEY. Вкажіть власний ключ Gemini API у налаштуваннях сторінки.",
          code: "MISSING_KEY",
        }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const body = await request.json();
    const images = Array.isArray(body?.images) ? body.images : [];
    if (images.length === 0 || images.length > 10) {
      return new Response(
        JSON.stringify({ error: "Передайте від 1 до 10 сторінок документа." }),
        { status: 400, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const parts = [{ text: SYSTEM_PROMPT }];
    for (const img of images) {
      if (!img?.data || !img?.mimeType) continue;
      parts.push({
        inline_data: {
          mime_type: img.mimeType,
          data: img.data,
        },
      });
    }

    const model = env.GEMINI_MODEL || "gemini-2.5-flash";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      return new Response(
        JSON.stringify({
          error: `Помилка Gemini API (${upstream.status})`,
          details: errText.slice(0, 500),
        }),
        { status: upstream.status === 429 ? 429 : 502, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
      );
    }

    const result = await upstream.json();
    const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(rawText);

    return new Response(JSON.stringify({ ok: true, model, data: parsed }), {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err?.message || "Внутрішня помилка обробки документа" }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } }
    );
  }
}
