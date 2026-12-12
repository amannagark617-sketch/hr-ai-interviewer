import { Router } from "express";
import { nanoid } from "nanoid";
import { store } from "../data/store.js";
import { DOCUMENT_TEMPLATES, getTemplateMeta, getTemplateFields, renderTemplateDocx, validateTemplate } from "../services/documentTemplates.js";
import { docxToPdf } from "../services/docxToPdf.js";
import { saveGeneratedDocument, listGeneratedDocuments } from "../services/sheetsService.js";

export const documentsRouter = Router();

// Buffers never leave the server as JSON — see download routes below, which stream them directly.
// Same reasoning as candidates.js's sanitizeCandidate: this list gets polled/re-fetched, and a
// multi-hundred-KB docx+pdf pair per row would make that expensive for no reason.
function sanitizeDocument(doc) {
  const { docxBuffer, pdfBuffer, ...rest } = doc;
  return rest;
}

// Best-effort guess at "whose letter is this" for the Drive filename/sheet row and the documents
// list — every template's fields are different, so rather than hard-coding "Employee Name" vs
// "Intern Full Name" per template, just take the first field whose label mentions "name" at all.
function derivePrimaryName(fields, values, primaryField) {
  // A template can name its own field (the Job Description has no "name" in any label, so the
  // guess below would file every one as "Untitled").
  if (primaryField && (values[primaryField] || "").trim()) return values[primaryField].trim();
  const nameField = fields.find((f) => /name/i.test(f.label));
  const value = nameField && values[nameField.key];
  return (value || "").trim() || "Untitled";
}

documentsRouter.get("/templates", (req, res) => {
  const templates = DOCUMENT_TEMPLATES.map((t) => getTemplateFields(t.id));
  res.json({ templates });
});

// "12 Dec 2026, 14:05:33 IST" (how Code.gs's nowInIst writes it) -> ISO. Anything else that
// Date can read is accepted too; unreadable text comes back as null rather than a wrong date.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function parseIstTimestamp(text) {
  const m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4}), (\d{2}):(\d{2}):(\d{2})/.exec(String(text || "").trim());
  if (m) {
    const month = MONTHS.indexOf(m[2].toLowerCase());
    if (month >= 0) {
      const iso = `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}T${m[4]}:${m[5]}:${m[6]}+05:30`;
      return new Date(iso).toISOString();
    }
  }
  const t = Date.parse(text);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

// Every document ever generated, newest first, for the Dashboard's "Generated documents" list.
// Two sources, merged by document ID:
//  - the Sheet's "Generated Documents" tab: permanent, survives restarts, has the Drive links and
//    every field value (so an old letter can be opened back in its form). A letter edited and
//    regenerated has one row per version; the newest wins.
//  - this server's memory: everything generated since it started, including letters whose Drive
//    save failed (those are still downloadable from the app itself) and edits not yet in the Sheet.
// If the Sheet can't be read (not configured, or an Apps Script deployed before this existed),
// the memory list is still returned, with `history` saying why it is short.
documentsRouter.get("/history", async (req, res) => {
  const byId = new Map();
  let history = { available: true, message: "" };

  try {
    const rows = await listGeneratedDocuments();
    if (rows === null) {
      history = {
        available: false,
        message:
          "Only documents generated since the app last restarted are shown. Redeploy the latest Apps Script to see every document ever generated.",
      };
    } else {
      const versionCount = new Map();
      for (const row of rows) versionCount.set(row.id, (versionCount.get(row.id) || 0) + 1);
      for (const row of rows) {
        const generatedAt = parseIstTimestamp(row.generatedAt);
        const previous = byId.get(row.id);
        if (previous && (previous.generatedAt || "") > (generatedAt || "")) continue;
        byId.set(row.id, {
          id: row.id,
          templateId: DOCUMENT_TEMPLATES.find((t) => t.name === row.templateName)?.id || null,
          templateName: row.templateName,
          name: row.name || "Untitled",
          generatedAt,
          docxUrl: row.docxUrl || null,
          pdfUrl: row.pdfUrl || null,
          values: row.values || {},
          versions: versionCount.get(row.id),
          inApp: false,
        });
      }
    }
  } catch (err) {
    console.error("[documents] Could not read document history from the Sheet:", err.message);
    history = { available: false, message: "The Google Sheet couldn't be read just now, so only recent documents are shown." };
  }

  for (const doc of store.listDocuments()) {
    const fromSheet = byId.get(doc.id);
    byId.set(doc.id, {
      id: doc.id,
      templateId: doc.templateId,
      templateName: doc.templateName,
      name: doc.name || "Untitled",
      generatedAt: [fromSheet?.generatedAt, doc.updatedAt || doc.createdAt].filter(Boolean).sort().pop(),
      // Drive links from this session's save if it worked, else from the Sheet's last version.
      docxUrl: doc.driveDocxUrl || fromSheet?.docxUrl || null,
      pdfUrl: doc.drivePdfUrl || fromSheet?.pdfUrl || null,
      values: doc.values || fromSheet?.values || {},
      versions: fromSheet?.versions || 1,
      inApp: true,
    });
  }

  const documents = [...byId.values()].sort((a, b) => (b.generatedAt || "").localeCompare(a.generatedAt || ""));
  res.json({ documents, history });
});

documentsRouter.get("/", (req, res) => {
  res.json({ documents: store.listDocuments().map(sanitizeDocument) });
});

// Generates a filled .docx + .pdf from a template and the given field values, and tries to save
// both to Drive/the Sheet. The generated document is kept either way (see store.createDocument
// below) — a Drive/Sheets hiccup only means HR needs to download it manually instead of finding
// it archived there, not that the letter itself is lost.
documentsRouter.post("/", async (req, res) => {
  const { templateId, values } = req.body;
  const meta = getTemplateMeta(templateId);
  if (!meta) return res.status(400).json({ error: `Unknown template "${templateId}"` });
  if (typeof values !== "object" || values === null) {
    return res.status(400).json({ error: "values (an object of field -> text) is required" });
  }
  const { problems, missing } = validateTemplate(templateId, values);
  if (problems.length) return res.status(400).json({ error: problems.join(". "), problems, missing });

  try {
    const { fields } = getTemplateFields(templateId);
    const docxBuffer = renderTemplateDocx(templateId, values);
    const { pdf: pdfBuffer } = await docxToPdf(docxBuffer, { templateId });
    const name = derivePrimaryName(fields, values, meta.primaryField);

    const document = store.createDocument({
      id: nanoid(),
      templateId,
      templateName: meta.name,
      name,
      values,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      docxBuffer,
      pdfBuffer,
      driveDocxUrl: null,
      drivePdfUrl: null,
      driveError: null,
    });

    // trySaveToDrive updates the stored record in place (driveDocxUrl/drivePdfUrl/driveError) —
    // re-fetch rather than reusing the local `document` reference, which is now stale.
    await trySaveToDrive(document);
    res.status(201).json({ document: sanitizeDocument(store.getDocument(document.id)) });
  } catch (err) {
    console.error("[documents] Failed to generate document:", err);
    res.status(500).json({ error: err.message });
  }
});

// Lets HR fix a typo or fill in something they skipped, without starting the whole letter over —
// re-renders from the same template with the merged field values and re-saves to Drive as a fresh
// version (see the matching comment on saveGeneratedDocument in Code.gs: each save is logged as
// its own row, an audit trail of what changed and when, rather than silently overwriting).
documentsRouter.patch("/:id", async (req, res) => {
  const existing = store.getDocument(req.params.id);
  if (!existing) return res.status(404).json({ error: "Document not found" });

  const { values } = req.body;
  if (typeof values !== "object" || values === null) {
    return res.status(400).json({ error: "values (an object of field -> text) is required" });
  }

  const mergedForCheck = { ...existing.values, ...values };
  const check = validateTemplate(existing.templateId, mergedForCheck);
  if (check.problems.length) {
    return res.status(400).json({ error: check.problems.join(". "), problems: check.problems, missing: check.missing });
  }

  try {
    const mergedValues = { ...existing.values, ...values };
    const { fields } = getTemplateFields(existing.templateId);
    const docxBuffer = renderTemplateDocx(existing.templateId, mergedValues);
    const { pdf: pdfBuffer } = await docxToPdf(docxBuffer, { templateId: existing.templateId });
    const name = derivePrimaryName(fields, mergedValues, getTemplateMeta(existing.templateId)?.primaryField);

    const document = store.updateDocument(existing.id, {
      values: mergedValues,
      name,
      updatedAt: new Date().toISOString(),
      docxBuffer,
      pdfBuffer,
      driveDocxUrl: null,
      drivePdfUrl: null,
      driveError: null,
    });

    await trySaveToDrive(document);
    res.json({ document: sanitizeDocument(store.getDocument(document.id)) });
  } catch (err) {
    console.error("[documents] Failed to update document:", err);
    res.status(500).json({ error: err.message });
  }
});

documentsRouter.delete("/:id", (req, res) => {
  store.removeDocument(req.params.id);
  res.status(204).end();
});

documentsRouter.get("/:id/download.docx", (req, res) => {
  const doc = store.getDocument(req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found" });
  res.set({
    "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "Content-Disposition": `attachment; filename="${sanitizeFilename(doc.name)} - ${sanitizeFilename(doc.templateName)}.docx"`,
  });
  res.send(doc.docxBuffer);
});

documentsRouter.get("/:id/download.pdf", (req, res) => {
  const doc = store.getDocument(req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found" });
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="${sanitizeFilename(doc.name)} - ${sanitizeFilename(doc.templateName)}.pdf"`,
  });
  res.send(doc.pdfBuffer);
});

function sanitizeFilename(s) {
  return (s || "document").replace(/[^\w\- ]/g, "").trim() || "document";
}

async function trySaveToDrive(document) {
  try {
    const result = await saveGeneratedDocument({
      id: document.id,
      templateName: document.templateName,
      name: document.name,
      values: document.values,
      docxBase64: document.docxBuffer.toString("base64"),
      pdfBase64: document.pdfBuffer.toString("base64"),
    });
    if (result) {
      store.updateDocument(document.id, { driveDocxUrl: result.docxUrl, drivePdfUrl: result.pdfUrl });
    }
  } catch (err) {
    console.error(`[documents] Failed to save document ${document.id} to Drive/Sheets:`, err.message);
    store.updateDocument(document.id, { driveError: err.message });
  }
}
