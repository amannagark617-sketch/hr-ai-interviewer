// Paste this into the Apps Script editor attached to your Google Sheet:
// Extensions -> Apps Script, replace the default Code.gs contents with this file,
// then Deploy -> New deployment -> type "Web app" -> Execute as "Me" ->
// Who has access "Anyone" -> Deploy. Copy the Web app URL it gives you into
// backend/.env as APPS_SCRIPT_WEB_APP_URL.
//
// SECRET below is a shared password between this script and your backend so
// random people who guess the URL can't write junk into your sheet. Set it to
// any long random string, and put the same value in backend/.env as
// APPS_SCRIPT_SECRET.
//
// This script also saves each candidate's resume as a file in your Google Drive
// (in a folder named DRIVE_FOLDER_NAME below, created automatically the first
// time) and links it from the row. That needs Drive access in addition to
// Sheets access — if you're updating an existing deployment rather than
// creating a fresh one, redeploy (Deploy -> Manage deployments -> Edit ->
// New version) and Google will prompt you to re-authorize with the added
// Drive scope. No new credentials or service account needed either way —
// this runs as your own Google account, the same as the Sheets access already
// granted.

const SHEET_TAB = "Round 1"; // change if you want a different tab name
const SECRET = "REPLACE_WITH_A_LONG_RANDOM_STRING";
const DRIVE_FOLDER_NAME = "HR AI Interviewer — Resumes";

// Used to durably park a candidate's "call me back later" request. The backend's own in-memory
// store forgets everything on restart (see backend/src/data/store.js) — deliberately, since this
// app runs on Cloud Run and paying to keep an instance always warm just to hold a few pending
// callbacks in RAM isn't worth it. This sheet tab is the free alternative: the backend writes a
// pending callback here the moment the candidate asks for one (see saveCallback below), and polls
// it back (listCallbacks) to notice when one is due — surviving however many restarts happen in
// between, at no extra cost. A row here carries everything needed to actually run that interview
// again from scratch (resume text, job description, custom questions) since, after a restart, the
// backend has no other record of what role or resume this candidate was even calling about.
const CALLBACKS_TAB = "Pending Callbacks";
const CALLBACK_HEADERS = [
  "ID",
  "Candidate",
  "Phone",
  "Role",
  "Resume",
  "Job description",
  "Custom questions",
  "Scheduled for",
  "Note",
  "Created at",
];

// HR letter templates (offer/experience/increment/internship letters — see the app's Documents
// tab) filled in and saved from here on. Both the .docx and the .pdf the backend generated get
// uploaded to Drive (same account as the sheet, no separate credentials) and linked from a row
// here, same pattern as saveResumeToDrive below.
const DOCUMENTS_DRIVE_FOLDER_NAME = "HR AI Interviewer — Generated Documents";
const DOCUMENTS_TAB = "Generated Documents";
const DOCUMENTS_HEADERS = ["ID", "Document type", "Name", "Generated at", "Word (.docx)", "PDF", "All field values"];

// Annual KRA + self-appraisal forms (the app's Appraisals tab). Two tabs: one row per person for
// HR to track and filter, and a detail tab with one row per scored line so the actual KRAs,
// evidence and both sides' scores are readable in the Sheet without opening the app. The summary
// row also carries a JSON column the app reads back to rebuild a form after a restart — the
// backend keeps appraisals in memory only as a cache, so this Sheet is the real storage.
const APPRAISALS_TAB = "Appraisals";
const APPRAISAL_HEADERS = [
  "ID",
  "Review period",
  "Employee",
  "Employee code",
  "Designation",
  "Department",
  "Reporting head",
  "Email",
  "Is manager",
  "Status",
  "Self score (/100)",
  "Reporting head score (/100)",
  "Extra initiatives",
  "Reporting head remarks",
  "Created at",
  "Submitted at",
  "Reviewed at",
  "Data (do not edit)",
  // A Sheets cell holds at most 50,000 characters, and one appraisal with long answers can run
  // past that. The JSON is split across these cells and joined again on read.
  "Data cont. 1 (do not edit)",
  "Data cont. 2 (do not edit)",
  "Data cont. 3 (do not edit)",
];
const APPRAISAL_DATA_COLUMN = 18; // 1-based column of "Data (do not edit)"
const APPRAISAL_DATA_CHUNKS = 4;
const APPRAISAL_DATA_CHUNK_SIZE = 45000;
// Status only ever moves forward on its own. A save that would move it back (a stale draft from a
// second open tab, written after the person already submitted) is refused, unless HR reopened it.
const APPRAISAL_STATUS_RANK = { pending: 0, submitted: 1, reviewed: 2 };
const APPRAISAL_DETAILS_TAB = "Appraisal Details";
const APPRAISAL_DETAIL_HEADERS = [
  "Appraisal ID",
  "Review period",
  "Employee",
  "Department",
  "Section",
  "Point / KRA",
  "Max score",
  "Self score",
  "What I did",
  "Self remarks",
  "Reporting head score",
  "Reporting head remarks",
];

const HEADERS = [
  "Candidate",
  "Phone",
  "Resume score",
  "Resume verdict",
  "Resume pros",
  "Resume cons",
  "Resume (Drive link)",
  "Call status",
  "Call duration",
  "Interview score",
  "Recommendation",
  "Interview strengths",
  "Interview concerns",
  "Recording URL",
  "Interview summary",
  "Logged at",
  // Added after the app gained multi-role support — appended at the END rather than inserted
  // next to "Candidate" so existing rows in an already-deployed sheet keep every column they
  // already have correctly aligned (appendRow always appends a NEW row; it never rewrites the
  // header row of a sheet that already has one, so an existing sheet's header row won't pick up
  // this label automatically). If you already have data in this sheet, add "Role" yourself as
  // the header of the next empty column, so it lines up with the value this column now writes.
  "Role",
  // Same append-at-the-end rule as "Role" above. Filled in only when the candidate asked to be
  // called back later instead of doing the interview (Call status reads "callback requested" on
  // that row) — the app auto-places the follow-up call once this time arrives.
  "Callback requested for",
  "Callback note",
];

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);

    if (body.secret !== SECRET) {
      return jsonResponse({ ok: false, error: "Unauthorized" });
    }

    // "action" is new — older backend deploys never send it and only ever meant "log a call
    // result row", so that stays the default rather than requiring every caller to pass it.
    const action = body.action || "logCall";
    if (action === "saveCallback") return saveCallback(body.callback || {});
    if (action === "clearCallback") return clearCallback(body.callbackId);
    if (action === "saveGeneratedDocument") return saveGeneratedDocument(body.document || {});
    if (action === "convertDocxToPdf") return handleConvertDocxToPdf(body);
    if (action === "saveAppraisal") return saveAppraisal(body.appraisal || {}, body.options || {});
    if (action === "logCall") return logCall(body.row || {});
    // A *recognized-but-unhandled* action used to silently fall through to logCall(body.row || {})
    // here, which — since body.row is undefined for every action added after logCall — appended a
    // blank candidate row to the main sheet instead of doing nothing. That happens for real anytime
    // the backend ships a new action (like convertDocxToPdf above) before this script has been
    // redeployed with the matching handler. Fail loudly instead: the backend's callers already
    // treat any ok:false response as a normal, non-fatal error, and this message says exactly what
    // to do about it.
    return jsonResponse({
      ok: false,
      error: `Unknown action "${action}" — redeploy the latest Code.gs (Deploy -> Manage deployments -> Edit -> New version).`,
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

function logCall(row) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_TAB);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
  }

  const resumeUrl = saveResumeToDrive(row);

  sheet.appendRow([
    row.candidateName || "",
    row.phone || "",
    row.resumeScore ?? "",
    row.resumeVerdict || "",
    joinList(row.resumePros),
    joinList(row.resumeCons),
    resumeUrl,
    row.callStatus || "",
    formatDuration(row.callDurationSeconds),
    row.interviewScore ?? "",
    row.recommendation || "",
    joinList(row.interviewStrengths),
    joinList(row.interviewConcerns),
    row.recordingUrl || "",
    row.interviewSummary || "",
    nowInIst(),
    row.role || "",
    row.callbackScheduledFor || "",
    row.callbackNote || "",
  ]);

  return jsonResponse({ ok: true, resumeUrl });
}

function getCallbacksSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CALLBACKS_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(CALLBACKS_TAB);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(CALLBACK_HEADERS);
  }
  return sheet;
}

// Upsert-by-ID rather than a plain append — the interview agent can call request_callback more
// than once for the same candidate (they re-schedule mid-call, or a later call re-requests one),
// and each of those reuses the same call/candidate ID from the backend rather than minting a new
// row every time.
function saveCallback(cb) {
  if (!cb.id) return jsonResponse({ ok: false, error: "callback.id is required" });

  const sheet = getCallbacksSheet();
  const existingRow = findCallbackRow(sheet, cb.id);
  const values = [
    cb.id,
    cb.candidateName || "",
    cb.phone || "",
    cb.roleTitle || "",
    cb.resumeText || "",
    cb.jobDescription || "",
    cb.customQuestions || "",
    cb.scheduledFor || "",
    cb.note || "",
    nowInIst(),
  ];

  if (existingRow) {
    sheet.getRange(existingRow, 1, 1, values.length).setValues([values]);
  } else {
    sheet.appendRow(values);
  }
  return jsonResponse({ ok: true });
}

// Called once the backend has actually placed the callback (or the candidate's record already
// covers it locally and there's nothing left to recover) — without this, the same row would keep
// coming back from listCallbacks and get redialed on every future poll.
function clearCallback(id) {
  if (!id) return jsonResponse({ ok: false, error: "callbackId is required" });
  const sheet = getCallbacksSheet();
  const row = findCallbackRow(sheet, id);
  if (row) sheet.deleteRow(row);
  return jsonResponse({ ok: true });
}

function findCallbackRow(sheet, id) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === id) return i + 2; // +1 for header row, +1 for 0-index
  }
  return null;
}

// Saves the candidate's resume to Drive (in a dedicated folder, created on first use) and
// returns its URL, so a manager can open the actual resume straight from the sheet — same
// account as the sheet itself, no separate storage or credentials to set up.
//
// Prefers the exact original file HR uploaded (row.resumeFileBase64/resumeFileName/
// resumeMimeType) over reconstructing a .txt file from extracted text — a PDF/DOCX saved as
// plain text loses all formatting, and isn't literally the file HR uploaded. Falls back to
// saving row.resumeText as a plain-text file only for candidates added by pasting resume text
// directly into the app, who never had an original file to begin with. Returns "" if neither is
// present (e.g. Sheets logging for a call whose candidate record is gone).
function saveResumeToDrive(row) {
  const hasFile = row.resumeFileBase64 && row.resumeFileBase64.trim();
  const hasText = row.resumeText && row.resumeText.trim();
  if (!hasFile && !hasText) return "";

  const folders = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(DRIVE_FOLDER_NAME);
  const safeName = (row.candidateName || "candidate").replace(/[^\w\- ]/g, "").trim() || "candidate";

  let file;
  if (hasFile) {
    const bytes = Utilities.base64Decode(row.resumeFileBase64);
    const mimeType = row.resumeMimeType || MimeType.PDF;
    const ext = (row.resumeFileName || "").match(/\.[^.]+$/);
    const blob = Utilities.newBlob(bytes, mimeType, `${safeName} — resume${ext ? ext[0] : ""}`);
    file = folder.createFile(blob);
  } else {
    file = folder.createFile(`${safeName} — resume.txt`, row.resumeText, MimeType.PLAIN_TEXT);
  }
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getUrl();
}

const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// Saves a generated HR letter's .docx and .pdf to Drive and logs a row for it, mirroring
// saveResumeToDrive above (same folder-per-purpose, same "createFolder on first use" pattern).
// doc.values is an arbitrary object of every field the form had (label -> what HR typed) —
// dumped into the sheet as JSON in one column purely as an audit trail; it's never read back by
// anything, unlike doc.docxBase64/pdfBase64/name/documentType/templateName below, which are.
function saveGeneratedDocument(doc) {
  if (!doc.id) return jsonResponse({ ok: false, error: "document.id is required" });
  if (!doc.docxBase64 || !doc.pdfBase64) {
    return jsonResponse({ ok: false, error: "document.docxBase64 and document.pdfBase64 are required" });
  }

  const folders = DriveApp.getFoldersByName(DOCUMENTS_DRIVE_FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(DOCUMENTS_DRIVE_FOLDER_NAME);
  const safeName = (doc.name || "document").replace(/[^\w\- ]/g, "").trim() || "document";
  const label = `${safeName} — ${doc.templateName || "Document"}`;

  const docxFile = folder.createFile(Utilities.newBlob(Utilities.base64Decode(doc.docxBase64), DOCX_MIME_TYPE, `${label}.docx`));
  docxFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  const pdfFile = folder.createFile(Utilities.newBlob(Utilities.base64Decode(doc.pdfBase64), MimeType.PDF, `${label}.pdf`));
  pdfFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(DOCUMENTS_TAB);
  if (!sheet) sheet = ss.insertSheet(DOCUMENTS_TAB);
  if (sheet.getLastRow() === 0) sheet.appendRow(DOCUMENTS_HEADERS);

  sheet.appendRow([
    doc.id,
    doc.templateName || "",
    doc.name || "",
    nowInIst(),
    docxFile.getUrl(),
    pdfFile.getUrl(),
    JSON.stringify(doc.values || {}),
  ]);

  return jsonResponse({ ok: true, docxUrl: docxFile.getUrl(), pdfUrl: pdfFile.getUrl() });
}

// Every generated letter, for the app's "Generated documents" list on the Dashboard - the app's
// own list lives in memory and empties on every restart, this tab does not. A letter edited and
// regenerated appears once per version (same ID); the app keeps the newest. Display values are
// read so the "Generated at" text comes back exactly as written.
function listGeneratedDocuments() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DOCUMENTS_TAB);
  if (!sheet || sheet.getLastRow() < 2) return jsonResponse({ ok: true, documents: [] });
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, DOCUMENTS_HEADERS.length).getDisplayValues();
  const documents = rows
    .filter(function (r) {
      return r[0];
    })
    .map(function (r) {
      let values = {};
      try {
        values = JSON.parse(r[6] || "{}");
      } catch (err) {
        // An unreadable audit column only costs "open in form" for that one row.
      }
      return { id: r[0], templateName: r[1], name: r[2], generatedAt: r[3], docxUrl: r[4], pdfUrl: r[5], values: values };
    });
  return jsonResponse({ ok: true, documents: documents });
}

function handleConvertDocxToPdf(body) {
  if (!body.docxBase64) return jsonResponse({ ok: false, error: "docxBase64 is required" });
  try {
    return jsonResponse({ ok: true, pdfBase64: convertDocxToPdf(body.docxBase64) });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message });
  }
}

// Converts a filled-in HR letter .docx to PDF using Drive's own DOCX importer — the same
// Word-compatible rendering engine behind "open in Google Docs" — instead of the Node backend's
// own mammoth+Puppeteer pipeline. mammoth deliberately converts to plain semantic HTML and
// discards direct formatting it doesn't recognize as meaningful (cell background shading, the
// tinted callout box, letter-spaced headings, the full-page decorative letterhead graphic), which
// is why letters generated that way came out visually flat compared to the original template.
// Drive's importer reproduces all of that because it's a real Word-layout-aware renderer, not a
// simplifying one.
//
// The mechanism: upload the .docx bytes but *ask Drive to store them as* a Google Doc
// (mimeType: MimeType.GOOGLE_DOCS) — that's what triggers Drive's own conversion on upload, the
// same thing happens when you drag a .docx into Drive and open it. Then export that temporary
// Google Doc back out as a PDF and delete it — only the PDF bytes are kept; the original .docx
// this app hands out for editing is untouched by any of this.
//
// This goes through raw Drive v3 REST calls (UrlFetchApp + ScriptApp.getOAuthToken()) rather than
// the Advanced Drive Service, so it works with zero extra setup: the script already holds full
// Drive scope from the DriveApp calls elsewhere in this file (saveResumeToDrive,
// saveGeneratedDocument), and that's all a bearer token from getOAuthToken() needs to carry.
function convertDocxToPdf(base64Docx) {
  const boundary = "hr-ai-interviewer-boundary";
  const metadata = { name: "HR AI Interviewer — temp PDF conversion", mimeType: MimeType.GOOGLE_DOCS };
  const multipartBody =
    "--" + boundary + "\r\n" +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    JSON.stringify(metadata) + "\r\n" +
    "--" + boundary + "\r\n" +
    "Content-Type: " + DOCX_MIME_TYPE + "\r\n" +
    "Content-Transfer-Encoding: base64\r\n\r\n" +
    base64Docx + "\r\n" +
    "--" + boundary + "--";

  const uploadResponse = UrlFetchApp.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", {
    method: "post",
    contentType: "multipart/related; boundary=" + boundary,
    payload: multipartBody,
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  });
  const uploaded = JSON.parse(uploadResponse.getContentText());
  if (!uploaded.id) {
    throw new Error("Drive conversion upload failed: " + uploadResponse.getContentText().slice(0, 300));
  }

  try {
    const exportResponse = UrlFetchApp.fetch(
      `https://www.googleapis.com/drive/v3/files/${uploaded.id}/export?mimeType=application/pdf`,
      { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }
    );
    if (exportResponse.getResponseCode() !== 200) {
      throw new Error("Drive PDF export failed: " + exportResponse.getContentText().slice(0, 300));
    }
    return Utilities.base64Encode(exportResponse.getBlob().getBytes());
  } finally {
    // Best-effort cleanup — a failed trash call shouldn't fail the whole conversion when the PDF
    // itself already came back fine.
    try {
      DriveApp.getFileById(uploaded.id).setTrashed(true);
    } catch (cleanupErr) {
      // ignore
    }
  }
}

function joinList(list) {
  return Array.isArray(list) ? list.join("; ") : list || "";
}

// new Date().toISOString() is always UTC — that's what was showing up as e.g.
// "2026-09-11T13:37:58.576Z" in the sheet instead of the actual India time the call happened at
// (13:37 UTC is 19:07 IST — 5 hours 30 minutes later, easy to misread as "wrong by hours" if you
// don't do the offset math). Format explicitly in the India time zone instead, human-readable,
// so "Logged at" matches what a HR person actually experienced on the clock.
function nowInIst() {
  return Utilities.formatDate(new Date(), "Asia/Kolkata", "dd MMM yyyy, HH:mm:ss 'IST'");
}

function formatDuration(seconds) {
  if (seconds == null || isNaN(seconds)) return "";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

// With no query params, this just lets you open the Web app URL directly in a browser to
// sanity-check it's deployed. ?action=listCallbacks&secret=... (used by callbackScheduler.js on
// the backend) returns every still-pending callback row instead, so the backend can notice one is
// due even after losing its own in-memory record of it.
function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params.action === "listCallbacks") {
    if (params.secret !== SECRET) {
      return jsonResponse({ ok: false, error: "Unauthorized" });
    }
    const sheet = getCallbacksSheet();
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return jsonResponse({ ok: true, callbacks: [] });

    const rows = sheet.getRange(2, 1, lastRow - 1, CALLBACK_HEADERS.length).getValues();
    const callbacks = rows.map((r) => ({
      id: r[0],
      candidateName: r[1],
      phone: r[2],
      roleTitle: r[3],
      resumeText: r[4],
      jobDescription: r[5],
      customQuestions: r[6],
      scheduledFor: r[7],
      note: r[8],
      createdAt: r[9],
    }));
    return jsonResponse({ ok: true, callbacks });
  }

  if (params.action === "listGeneratedDocuments") {
    if (params.secret !== SECRET) {
      return jsonResponse({ ok: false, error: "Unauthorized" });
    }
    return listGeneratedDocuments();
  }

  if (params.action === "listAppraisals") {
    if (params.secret !== SECRET) {
      return jsonResponse({ ok: false, error: "Unauthorized" });
    }
    return listAppraisals();
  }

  return jsonResponse({ ok: true, message: "HR interviewer logging endpoint is live." });
}

function getAppraisalsSheet() {
  const sheet = sheetWithHeaders_(APPRAISALS_TAB, APPRAISAL_HEADERS);
  // A tab created by an older version of this script has fewer header cells; bring it up to date.
  if (sheet.getLastColumn() < APPRAISAL_HEADERS.length) {
    sheet.getRange(1, 1, 1, APPRAISAL_HEADERS.length).setValues([APPRAISAL_HEADERS]);
  }
  return sheet;
}

function getAppraisalDetailsSheet() {
  return sheetWithHeaders_(APPRAISAL_DETAILS_TAB, APPRAISAL_DETAIL_HEADERS);
}

// Shared tab bootstrap: create the tab with its header row the first time, and leave an existing
// one alone (never rewrite a header row — a sheet HR has already filtered or added columns to
// must keep working).
function sheetWithHeaders_(tabName, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function findRowById_(sheet, id) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return null;
}

// Upsert by ID, so the same appraisal being saved on create, on submit and again on review
// updates one row rather than appending three.
function saveAppraisal(a, options) {
  if (!a.id) return jsonResponse({ ok: false, error: "appraisal.id is required" });

  // One save at a time. Without this, a save that finds "row 12" while a delete removes row 5
  // writes into what is now somebody else's row.
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return jsonResponse({ ok: false, error: "The Sheet is busy, please try again." });
  }
  try {
    return saveAppraisalLocked_(a, options || {});
  } finally {
    lock.releaseLock();
  }
}

function saveAppraisalLocked_(a, options) {
  const sheet = getAppraisalsSheet();
  const existingRow = findRowById_(sheet, a.id);

  if (existingRow && !a.deleted && !options.allowStatusRegression) {
    const current = sheet.getRange(existingRow, 10).getValue(); // "Status"
    const from = APPRAISAL_STATUS_RANK[current];
    const to = APPRAISAL_STATUS_RANK[a.status];
    if (from !== undefined && to !== undefined && to < from) {
      return jsonResponse({ ok: false, code: "stale", error: "This appraisal was already " + current + "." });
    }
  }

  if (a.deleted) {
    if (existingRow) sheet.deleteRow(existingRow);
    clearAppraisalDetails_(a.id);
    return jsonResponse({ ok: true });
  }

  const values = [
    a.id,
    a.cycle || "",
    a.employeeName || "",
    a.employeeCode || "",
    a.designation || "",
    a.department || "",
    a.reportingHead || "",
    a.email || "",
    a.isManager ? "Yes" : "No",
    a.status || "",
    appraisalOverall_(a, "selfScore"),
    appraisalOverall_(a, "managerScore"),
    a.extraInitiatives || "",
    a.managerOverallRemarks || "",
    a.createdAt || "",
    a.submittedAt || "",
    a.reviewedAt || "",
  ];
  const json = JSON.stringify(a);
  if (json.length > APPRAISAL_DATA_CHUNK_SIZE * APPRAISAL_DATA_CHUNKS) {
    return jsonResponse({ ok: false, code: "too_large", error: "This appraisal is too long to save." });
  }
  for (let i = 0; i < APPRAISAL_DATA_CHUNKS; i++) {
    values.push(json.slice(i * APPRAISAL_DATA_CHUNK_SIZE, (i + 1) * APPRAISAL_DATA_CHUNK_SIZE));
  }

  if (existingRow) {
    sheet.getRange(existingRow, 1, 1, values.length).setValues([values]);
  } else {
    sheet.appendRow(values);
  }

  // Draft saves skip the per-line detail tab: it is rewritten row by row, which is slow, and it
  // only needs to be right once something is submitted or reviewed.
  if (!options.skipDetails) writeAppraisalDetails_(a);
  return jsonResponse({ ok: true });
}

// Average of the sections the person actually has, matching the backend's own overallTotal — a
// manager filling a third form shouldn't score 150 out of 100.
function appraisalOverall_(a, key) {
  const sections = a.sections || {};
  const totals = [];
  Object.keys(sections).forEach(function (sectionId) {
    const rows = sections[sectionId] || [];
    const scored = rows.filter(function (r) {
      return typeof r[key] === "number";
    });
    if (scored.length) {
      totals.push(
        scored.reduce(function (sum, r) {
          return sum + r[key];
        }, 0)
      );
    }
  });
  if (!totals.length) return "";
  const avg =
    totals.reduce(function (x, y) {
      return x + y;
    }, 0) / totals.length;
  return Math.round(avg * 100) / 100;
}

function clearAppraisalDetails_(id) {
  const sheet = getAppraisalDetailsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return sheet;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(id)) sheet.deleteRow(i + 2);
  }
  return sheet;
}

// Rewritten wholesale for this appraisal on every save: the employee can add or remove KRA rows
// between a draft and a submit, so patching row by row would leave orphans behind.
function writeAppraisalDetails_(a) {
  const sheet = clearAppraisalDetails_(a.id);
  const sections = a.sections || {};
  const sectionLabels = { kra: "KRA", formA: "Form A — Self Appraisal", formB: "Form B — Team Leader" };
  const rows = [];

  Object.keys(sections).forEach(function (sectionId) {
    (sections[sectionId] || []).forEach(function (r) {
      rows.push([
        a.id,
        a.cycle || "",
        a.employeeName || "",
        a.department || "",
        sectionLabels[sectionId] || sectionId,
        r.title || "",
        r.weightage === null || r.weightage === undefined ? "" : r.weightage,
        r.selfScore === null || r.selfScore === undefined ? "" : r.selfScore,
        r.whatIDid || "",
        r.selfRemarks || "",
        r.managerScore === null || r.managerScore === undefined ? "" : r.managerScore,
        r.managerRemarks || "",
      ]);
    });
  });

  if (rows.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, APPRAISAL_DETAIL_HEADERS.length).setValues(rows);
  }
}

// The app reads every appraisal back from here after a restart. Only the JSON column is parsed —
// the readable columns are for HR, and a stray edit to one of them must never corrupt a form.
function listAppraisals() {
  const sheet = getAppraisalsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return jsonResponse({ ok: true, appraisals: [] });

  const width = Math.min(APPRAISAL_DATA_CHUNKS, sheet.getLastColumn() - APPRAISAL_DATA_COLUMN + 1);
  const values = sheet.getRange(2, APPRAISAL_DATA_COLUMN, lastRow - 1, width).getValues();
  const appraisals = [];
  values.forEach(function (row) {
    const raw = row.join("");
    if (!raw) return;
    try {
      appraisals.push(JSON.parse(raw));
    } catch (err) {
      // One unparseable row must not take down everyone else's appraisal.
    }
  });
  return jsonResponse({ ok: true, appraisals: appraisals });
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
