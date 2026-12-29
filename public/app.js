if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

const el = (id) => document.getElementById(id);

const state = {
  file: null,
  hasServerKey: false,
  docData: null,
};

async function checkHealth() {
  try {
    const res = await fetch("/api/health");
    const json = await res.json();
    state.hasServerKey = Boolean(json.hasServerKey);
    const badge = el("serverStatus");
    if (state.hasServerKey) {
      badge.textContent = `Готово (${json.model})`;
      badge.className = "badge ok";
      el("keySection").hidden = true;
    } else {
      badge.textContent = "Локальний OCR (без ключа)";
      badge.className = "badge ok";
      el("keySection").hidden = false;
    }
  } catch {
    const badge = el("serverStatus");
    badge.textContent = "Локальний режим";
    badge.className = "badge ok";
    el("keySection").hidden = false;
  }
}

function setStatus(message, type = "info") {
  const box = el("statusBox");
  box.hidden = false;
  box.className = `status-box ${type}`;
  box.textContent = message;
}

function setFile(file) {
  if (!file) return;
  state.file = file;
  el("fileName").textContent = `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`;
  el("fileInfo").hidden = false;
  el("statusBox").hidden = true;
}

async function fileToImages(file) {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
    const count = Math.min(pdf.numPages, 10);
    const images = [];
    for (let i = 1; i <= count; i++) {
      setStatus(`Рендеринг сторінки ${i} з ${count}...`, "info");
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1.8 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      images.push({ mimeType: "image/jpeg", data: dataUrl.split(",")[1] });
    }
    return images;
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      resolve([{ mimeType: file.type || "image/jpeg", data: dataUrl.split(",")[1] }]);
    };
    reader.onerror = () => reject(new Error("Не вдалося прочитати файл."));
    reader.readAsDataURL(file);
  });
}

function renderEditor(data) {
  state.docData = data;
  el("docTitle").value = data.title || "";
  el("docSubtitle").value = data.subtitle || "";
  el("docPlace").value = data.place || "";
  el("docDate").value = data.date || "";

  const blocksContainer = el("blocksEditor");
  blocksContainer.innerHTML = "";
  const blocks = Array.isArray(data.blocks) ? data.blocks : [];
  blocks.forEach((block, idx) => {
    const plain = (block.runs || []).map((r) => r.text).join("");
    const ta = document.createElement("textarea");
    ta.rows = Math.max(2, Math.min(8, Math.ceil(plain.length / 95)));
    ta.value = plain;
    ta.dataset.index = String(idx);
    blocksContainer.appendChild(ta);
  });

  if (data.parties) {
    el("partiesEditor").hidden = false;
    el("leftTitle").value = data.parties.leftTitle || "";
    el("leftSubtitle").value = data.parties.leftSubtitle || "";
    el("leftLines").value = (data.parties.leftLines || []).join("\n");
    el("leftSignature").value = data.parties.leftSignature || "";
    el("rightTitle").value = data.parties.rightTitle || "";
    el("rightSubtitle").value = data.parties.rightSubtitle || "";
    el("rightLines").value = (data.parties.rightLines || []).join("\n");
    el("rightSignature").value = data.parties.rightSignature || "";
  } else {
    el("partiesEditor").hidden = true;
  }

  el("editorSection").hidden = false;
}

function rawTextToDocData(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const title = lines.length > 0 ? lines[0] : "";
  const blocks = lines.slice(1).map((line) => ({
    type: "paragraph",
    align: "justify",
    indent: true,
    runs: [{ text: line, bold: false }],
  }));
  return {
    title,
    subtitle: "",
    place: "",
    date: "",
    blocks: blocks.length > 0 ? blocks : [{ type: "paragraph", align: "justify", indent: false, runs: [{ text, bold: false }] }],
    parties: null,
  };
}

async function tryExtractPdfText(file) {
  if (!(file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) {
    return null;
  }
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  const count = Math.min(pdf.numPages, 10);
  const pages = [];
  for (let i = 1; i <= count; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str).join(" ").trim();
    if (text) pages.push(text);
  }
  const joined = pages.join("\n\n").trim();
  return joined.replace(/\s+/g, "").length > 30 ? joined : null;
}

async function runLocalOcr(images) {
  if (!window.Tesseract) {
    throw new Error("Tesseract.js не завантажився. Перевірте з'єднання з інтернетом.");
  }
  const texts = [];
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const dataUrl = `data:${img.mimeType};base64,${img.data}`;
    const result = await Tesseract.recognize(dataUrl, "ukr+eng", {
      logger: (m) => {
        if (m.status === "recognizing text" && typeof m.progress === "number") {
          setStatus(
            `Локальний OCR (сторінка ${i + 1} з ${images.length}): ${Math.round(m.progress * 100)}%...`,
            "info"
          );
        }
      },
    });
    texts.push((result?.data?.text || "").trim());
  }
  return texts.join("\n\n").trim();
}

async function handleConvert() {
  if (!state.file) return;
  const btn = el("convertBtn");
  btn.disabled = true;
  try {
    const savedKey = localStorage.getItem("gemini_api_key") || "";
    const useGemini = state.hasServerKey || Boolean(savedKey);

    if (useGemini) {
      const images = await fileToImages(state.file);
      setStatus(`Розпізнавання (${images.length} стор.) через Gemini Vision...`, "info");

      const headers = { "Content-Type": "application/json" };
      if (savedKey) headers["X-Gemini-Key"] = savedKey;

      const res = await fetch("/api/extract", {
        method: "POST",
        headers,
        body: JSON.stringify({ images }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.code === "MISSING_KEY") el("keySection").hidden = false;
        throw new Error(json.error || "Помилка розпізнавання");
      }

      renderEditor(json.data);
      setStatus("Готово (Gemini Vision)! Перевірте текст нижче та натисніть «Завантажити .docx».", "ok");
      return;
    }

    setStatus("Перевірка текстового шару PDF...", "info");
    const pdfText = await tryExtractPdfText(state.file);
    if (pdfText) {
      renderEditor(rawTextToDocData(pdfText));
      setStatus("Готово (текстовий шар PDF, без AI-валідації). Перевірте текст та натисніть «Завантажити .docx».", "ok");
      return;
    }

    const images = await fileToImages(state.file);
    setStatus(`Запуск локального OCR (${images.length} стор., ukr+eng)...`, "info");
    const ocrText = await runLocalOcr(images);
    if (!ocrText) {
      throw new Error("Не вдалося розпізнати текст на зображенні.");
    }
    renderEditor(rawTextToDocData(ocrText));
    setStatus("Готово (локальний Tesseract OCR, без AI-валідації). Перевірте текст та натисніть «Завантажити .docx».", "ok");
  } catch (err) {
    setStatus(err.message || "Помилка обробки документа.", "error");
  } finally {
    btn.disabled = false;
  }
}

async function handleDownloadDocx() {
  const {
    Document,
    Packer,
    Paragraph,
    TextRun,
    AlignmentType,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
  } = window.docx;

  const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const noBorders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder };

  const makeRun = (text, bold = false, size = 23) =>
    new TextRun({ text, bold, size, font: "Times New Roman" });

  const children = [];
  const title = el("docTitle").value.trim();
  const subtitle = el("docSubtitle").value.trim();
  const place = el("docPlace").value.trim();
  const date = el("docDate").value.trim();

  if (title) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 80 },
        children: [makeRun(title, true, 24)],
      })
    );
  }
  if (subtitle) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: [makeRun(subtitle, true, 24)],
      })
    );
  }
  if (place || date) {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: { ...noBorders, insideH: noBorder, insideV: noBorder },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: noBorders,
                width: { size: 50, type: WidthType.PERCENTAGE },
                children: [new Paragraph({ children: [makeRun(place, false, 23)] })],
              }),
              new TableCell({
                borders: noBorders,
                width: { size: 50, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    children: [makeRun(date, false, 23)],
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );
    children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
  }

  const origBlocks = state.docData?.blocks || [];
  const textareas = el("blocksEditor").querySelectorAll("textarea");
  textareas.forEach((ta, i) => {
    const edited = ta.value;
    const orig = origBlocks[i];
    const origPlain = (orig?.runs || []).map((r) => r.text).join("");
    const runs =
      orig && edited === origPlain && Array.isArray(orig.runs)
        ? orig.runs.map((r) => makeRun(r.text, Boolean(r.bold), 23))
        : [makeRun(edited, false, 23)];

    children.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        indent: { firstLine: orig?.indent === false ? 0 : 708 },
        spacing: { after: 100, line: 276 },
        children: runs,
      })
    );
  });

  if (!el("partiesEditor").hidden) {
    const buildPartyCell = (titleVal, subtitleVal, linesVal, sigVal) => {
      const paras = [];
      if (titleVal) {
        paras.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 40 },
            children: [makeRun(titleVal, true, 23)],
          })
        );
      }
      if (subtitleVal) {
        paras.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 80 },
            children: [makeRun(subtitleVal, true, 22)],
          })
        );
      }
      linesVal
        .split("\n")
        .filter((l) => l.trim() !== "")
        .forEach((line) => {
          paras.push(
            new Paragraph({
              spacing: { after: 20, line: 264 },
              children: [makeRun(line, false, 22)],
            })
          );
        });
      if (sigVal) {
        paras.push(
          new Paragraph({
            spacing: { before: 480 },
            children: [makeRun(sigVal, false, 23)],
          })
        );
      }
      return new TableCell({
        borders: noBorders,
        width: { size: 50, type: WidthType.PERCENTAGE },
        children: paras,
      });
    };

    children.push(new Paragraph({ spacing: { before: 200 }, children: [] }));
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: { ...noBorders, insideH: noBorder, insideV: noBorder },
        rows: [
          new TableRow({
            children: [
              buildPartyCell(
                el("leftTitle").value.trim(),
                el("leftSubtitle").value.trim(),
                el("leftLines").value,
                el("leftSignature").value.trim()
              ),
              buildPartyCell(
                el("rightTitle").value.trim(),
                el("rightSubtitle").value.trim(),
                el("rightLines").value,
                el("rightSignature").value.trim()
              ),
            ],
          }),
        ],
      })
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, bottom: 850, left: 1134, right: 850 },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const baseName = (state.file?.name || "document").replace(/\.[^.]+$/, "");
  a.href = url;
  a.download = `${baseName}.docx`;
  a.click();
  URL.revokeObjectURL(url);
}

// Event bindings
el("apiKeyInput").value = localStorage.getItem("gemini_api_key") || "";
el("saveKeyBtn").addEventListener("click", () => {
  localStorage.setItem("gemini_api_key", el("apiKeyInput").value.trim());
  setStatus("API-ключ збережено у браузері.", "ok");
});

const dropzone = el("dropzone");
el("pickFileBtn").addEventListener("click", () => el("fileInput").click());
dropzone.addEventListener("click", (e) => {
  if (e.target.id !== "pickFileBtn") el("fileInput").click();
});
el("fileInput").addEventListener("change", (e) => setFile(e.target.files[0]));
dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  setFile(e.dataTransfer.files[0]);
});

el("convertBtn").addEventListener("click", handleConvert);
el("downloadBtn").addEventListener("click", handleDownloadDocx);

checkHealth();
