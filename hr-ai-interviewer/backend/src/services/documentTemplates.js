import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import ImageModule from "docxtemplater-image-module-free";
import { COMPANY_LINKS, LINK_PLACEHOLDER_PREFIX } from "../data/companyLinks.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.join(__dirname, "..", "templates");

// Which fields are an uploaded image (a signature) rather than text — keyed the same way as
// FIELD_CHAR_LIMITS/COMPUTED_FIELDS below. Drives three things: getTemplateFields marks these
// with isImage so the frontend renders a file-upload control instead of a text box; renderTemplateDocx
// decodes the value as an image instead of clamping/wrapping it as text; and the template's own
// bracket text for these is "[%Signature]" rather than "[Signature]" — the leading "%" is
// docxtemplater's own (delimiter-agnostic) tag-type marker for "this is a module tag, not plain
// text", which is why getTemplateFields below also has to skip any key starting with "%": without
// that it would additionally show up as a second, bogus "%Signature" text field.
const IMAGE_FIELDS = {
  "internship-joining-letter": new Set(["Signature"]),
};

// A fixed, reasonable signature box (px, matching getSize's units below) — this is a fill-in-the-
// blank line being replaced by an image, not a photo upload, so a fixed size (rather than trying
// to preserve whatever aspect ratio someone's phone photo happens to have) is what keeps every
// generated letter's signature area looking consistent.
const SIGNATURE_IMAGE_SIZE = [180, 70];

// Used whenever a template has an image field but no image was actually provided — a signature
// line is optional at generation time (the letter often goes out for the intern to sign later),
// and the image module needs a real, valid image buffer to embed either way. A fully transparent
// 1x1 PNG stretched to SIGNATURE_IMAGE_SIZE renders as nothing, leaving that spot blank exactly
// like the original hand-fill blank line did.
const TRANSPARENT_PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=",
  "base64"
);

function dataUriToImageBuffer(dataUri) {
  const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec((dataUri || "").trim());
  return m ? Buffer.from(m[1], "base64") : null;
}

// A fresh instance per call, not a shared singleton — docxtemplater refuses to attach the same
// module instance to more than one Docxtemplater, and getTemplateFields/renderTemplateDocx both
// call openTemplate() independently (often more than once per document generation).
//
// getImage does the data-URI -> Buffer decoding itself, rather than handing it an already-decoded
// Buffer — the module's own tag-value handling special-cases anything typeof "object" as a
// pre-resolved {rId, sizePixel} reference (for reusing an image it already embedded), and a
// Buffer is typeof "object" too, so passing one straight through gets silently misinterpreted as
// that other shape instead of raw image bytes. Keeping the value a plain string until getImage
// converts it avoids that branch entirely.
function createImageModule() {
  return new ImageModule({
    centered: false,
    getImage: (tagValue) => dataUriToImageBuffer(tagValue) || TRANSPARENT_PNG_1X1,
    getSize: () => SIGNATURE_IMAGE_SIZE,
  });
}

// The six HR letter templates HR actually handed over, each a real Word doc with bracketed
// placeholders like "[Employee Name]" scattered through the body and any tables (see each
// .docx's own content — this registry only needs to know the display name and filename; the
// fields themselves are discovered directly from the document, not hand-typed here, so editing
// the .docx file in src/templates/ is the only thing needed to add/rename/remove a field).
// To add another template: drop the .docx into src/templates/ using the same "[Placeholder]"
// bracket style as the others, then add one entry here.
export const DOCUMENT_TEMPLATES = [
  // primaryField: what the stored document is called. The default (first field whose label
  // mentions "name") finds nothing in a JD, which would file every one under "Untitled".
  { id: "job-description", name: "Job Description", file: "job-description.docx", primaryField: "Job Title" },
  { id: "offer-letter", name: "Offer Letter", file: "offer-letter.docx" },
  { id: "appointment-letter", name: "Appointment Letter", file: "appointment-letter.docx" },
  { id: "confirmation-letter", name: "Confirmation Letter", file: "confirmation-letter.docx" },
  { id: "experience-letter", name: "Experience Letter", file: "experience-letter.docx" },
  { id: "increment-letter", name: "Increment Letter", file: "increment-letter.docx" },
  { id: "internship-joining-letter", name: "Internship Joining Letter", file: "internship-joining-letter.docx" },
  { id: "internship-experience-letter", name: "Internship Experience Letter", file: "internship-experience-letter.docx" },
];

export function getTemplateMeta(templateId) {
  return DOCUMENT_TEMPLATES.find((t) => t.id === templateId);
}

function loadZip(templateId) {
  const meta = getTemplateMeta(templateId);
  if (!meta) throw new Error(`Unknown document template "${templateId}"`);
  const filePath = path.join(TEMPLATES_DIR, meta.file);
  const content = fs.readFileSync(filePath, "binary");
  return { meta, zip: new PizZip(content) };
}

function openTemplate(templateId) {
  const { meta, zip } = loadZip(templateId);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    // The templates use plain square brackets ("[Employee Name]") rather than docxtemplater's
    // default {curly} syntax, since that's the convention whoever wrote these letters already
    // used — matching it means the original .docx files don't need to be touched at all.
    delimiters: { start: "[", end: "]" },
    // Harmless for the five templates that never use a "[%...]" image tag — the module only
    // does anything when the parser actually finds one.
    modules: [createImageModule()],
  });
  return { meta, doc };
}

// A first version of this only capped the handful of fields that looked genuinely open-ended
// (prose-like labels). That missed the real lesson: ANY field can end up with an unreasonably long
// value — the field that actually broke a real letter's layout ("Work Location," of all things) was
// never something anyone would guess needs a limit. Rather than keep discovering these one at a
// time, every field gets a cap now — a generous DEFAULT_MAX_LENGTH for the ones with no reason to
// expect more than a short value, and a specific, larger override (below) only for the handful that
// genuinely need real room, each sized from that field's actual home in its template (checked
// directly against the .docx's own XML), not a flat guess:
//   - experience-letter's four "Responsibility" fields are each ONE bullet line in a ~171mm-wide
//     single-column table cell at 10.5pt — 90 characters keeps each bullet to roughly one line,
//     tightened down from an earlier 160 (about 2 lines) once real filled-in letters showed that
//     much room let a bullet run long enough to look like a formatting problem rather than a
//     clean, scannable list.
//   - internship-experience-letter's "area / project" sits mid-sentence in a flowing paragraph
//     ("...projects relating to [area / project], and gained...") — it reads as a short phrase or
//     a short list of project names, not a multi-sentence block, so 110 characters keeps it a
//     clause rather than a paragraph. This one has no noWrap to fall back on (it's a flowing
//     paragraph, not a table cell — Word wraps prose normally there), so the cap is the only real
//     lever on how bad a worst-case value can look; kept tighter than the table-cell fields for
//     exactly that reason.
//   - internship-joining-letter's "Address" is a postal address — 180 characters covers any real
//     address with room to spare. Its "Name & Designation" (the reporting manager's combined
//     field) and "Authorised Signatory Name" are both just "Person Name" or "Person Name, Title" —
//     tightened below since a bare 80-character default reads as "no real limit" for a value that
//     short.
const DEFAULT_MAX_LENGTH = 80;

const FIELD_CHAR_LIMITS = {
  // A JD's body fields are real prose — responsibilities and skills are whole bullet lists, and
  // capping them at the 80-character default would cut a job description off mid-word.
  "job-description": {
    "Job Brief": 1200,
    "Key Responsibilities": 2500,
    "Skills Required": 1500,
    "Qualification": 800,
    "What We Offer": 1000,
    "How To Apply": 600,
    "Salary Range": 120,
    "Working Days and Hours": 120,
    "Experience Required": 120,
    "Location": 200,
  },
  "experience-letter": {
    "Responsibility 1 – factual, role-based": 90,
    "Responsibility 2 – factual, role-based": 90,
    "Responsibility 3 – factual, role-based": 90,
    "Responsibility 4 – factual, role-based": 90,
  },
  "internship-experience-letter": {
    "area / project": 110,
  },
  "internship-joining-letter": {
    Address: 180,
    "Name & Designation": 70,
    "Authorised Signatory Name": 60,
  },
};

// A salary-table cell that is usually "nothing" — a component the offer doesn't include prints as
// "0" (or "–" for the ESIC rows, which don't apply above the ESIC wage ceiling). They used to be
// typed straight into the .docx, which meant HR couldn't ever put a real figure there; they're
// real [placeholders] now, and this is what an untouched (blank) one still prints, so a letter
// that doesn't use them looks exactly as before. Keyed templateId -> field key -> default text.
// The Job Description's own defaults. A JD with a blank "Working days" or "How to apply" line is
// worse than useless — it's the exact gap that made the old emailed Word JD unusable (no contact
// anywhere on it, so a candidate who wanted the job had no way to say so). Every field here is
// one whose answer is the same for nearly every role, so HR only types the handful that genuinely
// differ and a half-filled form still produces a complete, sendable document.
//
// Salary Range deliberately has a weak default rather than a confident-sounding one: a stated pay
// band is the single biggest driver of applications on Naukri/Apna, so "To be discussed during
// the interview" is meant to look like the placeholder it is and prompt HR to replace it.
const JOB_DESCRIPTION_DEFAULTS = {
  "Employment Type": "Full-time, permanent",
  "Experience Required": "As per role requirement",
  "Salary Range": "To be discussed during the interview",
  "Working Days and Hours": "Monday to Saturday, 9:30 AM to 6:30 PM",
  "Qualification": "Graduate in any discipline. Relevant experience is valued over a specific degree.",
  "What We Offer":
    "Provident Fund and ESI as applicable; health insurance cover; an annual appraisal with a structured KRA review; and the chance to grow with one of India's leading premium recliner brands.",
  "How To Apply":
    "Send your CV to hr@littlenap.in with the job title in the subject line, or WhatsApp it to us. We reply to every application we receive.",
};

// Fields whose value is a LIST, not a sentence: one responsibility or requirement per line. Every
// other field in every other template is a single continuous line (a name, a date, an amount), so
// the frontend strips newlines out of them on principle — a stray hard break inside "[Employee
// Name]" would wreck a letter. A job description is the one document where the opposite is true:
// "What you will do" is unusable as one run-on paragraph. getTemplateFields marks these with
// multiline so the form keeps the line breaks, and docxtemplater's linebreaks option (see
// openTemplate above) turns each one into a real Word line break.
const MULTILINE_FIELDS = {
  "job-description": new Set(["Job Brief", "Key Responsibilities", "Skills Required", "Qualification", "What We Offer", "How To Apply"]),
};

const ZERO_ROWS = ["Conveyance", "Special Allowances", "Medical Allowance", "Bonus", "Employee LWF", "Company LWF"];
const DASH_ROWS = ["Employee ESIC", "Company ESIC"];
// How the FORM should collect a field, when the label-based guess in Documents.jsx would get it
// wrong. That guess is a regex over the label, and these labels trip it:
//   "Salary Range"            matches /salary/  -> digits-only rupee box, so "25,000 - 35,000 +
//                              incentives" (the normal way a range is written) cannot be typed
//   "Working Days and Hours"  matches /hours/   -> two clock pickers, so "Monday to Saturday" has
//                              nowhere to go
//   "Offer Validity Time"     matches /time/    -> a from/to PAIR of pickers, but the letter reads
//                              "valid till <date> till <time>" - one time - so it printed
//                              "till 09:00 AM to 06:00 PM"
// "text" = a plain free-text box; "time" = one clock picker.
const FIELD_KINDS = {
  "job-description": { "Salary Range": "text", "Working Days and Hours": "text" },
  "offer-letter": { "Offer Validity Time": "time" },
};

// Greyed example text shown in an empty box, for fields that have no default to show instead.
const FIELD_HINTS = {
  "job-description": {
    "Job Title": "e.g. Senior Sales Executive",
    Department: "e.g. Sales",
    Location: "e.g. Ghitorni, New Delhi",
    "Reports To": "e.g. Regional Sales Manager",
    "Salary Range": "e.g. \u20B925,000 \u2013 \u20B935,000 per month + incentives",
    "Job Brief": "Two or three sentences: what the role is and why it matters to the business.",
    "Key Responsibilities": "One responsibility per line. Bullets are added for you.",
    "Skills Required": "One requirement per line. Bullets are added for you.",
  },
};

// A JD missing any of these is not worth publishing: no title or brief means nothing to apply
// for, and without responsibilities and skills a candidate cannot tell if they fit. Everything
// else has a sensible default or is genuinely optional.
const REQUIRED_FIELDS = {
  "job-description": new Set(["Job Title", "Department", "Location", "Job Brief", "Key Responsibilities", "Skills Required"]),
};

// Fields whose lines are list items: every non-blank line becomes "\u2022 <line>", whatever
// bullet (or none) the person typed - pasted lists arrive with -, *, \u25AA, \u25CF or nothing.
const BULLET_FIELDS = {
  "job-description": new Set(["Key Responsibilities", "Skills Required"]),
};

// Returns the labels of required fields left empty (blank, or whitespace only). The form checks
// this before submitting; the route checks it again, since a direct API call skips the form.
export function missingRequiredFields(templateId, values) {
  const required = REQUIRED_FIELDS[templateId];
  if (!required) return [];
  return [...required].filter((key) => !String(values?.[key] ?? "").trim());
}

// Clauses 16-18 of the Appointment Letter (non-compete, non-solicitation, liquidated damages,
// penalty) used to be fixed text. They vary by position - a showroom executive and a plant head
// do not get the same restraint - so they are placeholders now, defaulting to exactly what the
// letter said before, which means a letter nobody edits is byte-for-byte what HR sends today.
const APPOINTMENT_COVENANT_DEFAULTS = {
  "Non-Compete Period": "6 months",
  "Non-Solicitation Period": "6 months",
  "Liquidated Damages Amount": "50,000",
  "Penalty Amount": "25,000",
};

const FIELD_DEFAULTS = {
  "job-description": JOB_DESCRIPTION_DEFAULTS,
  "appointment-letter": APPOINTMENT_COVENANT_DEFAULTS,
  "offer-letter": Object.fromEntries([
    ...ZERO_ROWS.flatMap((r) => [[`${r} - Monthly`, "0"], [`${r} - Annual`, "0"]]),
    ...DASH_ROWS.flatMap((r) => [[`${r} - Monthly`, "–"], [`${r} - Annual`, "–"]]),
  ]),
};

const MONTH_ABBRS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Some bracket placeholders shouldn't be HR-fillable form fields at all — the Internship Joining
// Letter's acknowledgement date is always "today, whenever this letter is generated," never a
// value someone should be typing in themselves. Keyed by templateId -> bracket text -> a function
// producing the fill value; getTemplateFields skips these entirely (so no field ever shows up in
// the form for them) and renderTemplateDocx fills them in unconditionally, on every render.
const COMPUTED_FIELDS = {
  "internship-joining-letter": {
    "Acknowledgement Date": () => {
      const d = new Date();
      return `${String(d.getDate()).padStart(2, "0")}-${MONTH_ABBRS[d.getMonth()]}-${d.getFullYear()}`;
    },
  },
};

// A field's raw bracket text is sometimes an authoring note rather than a clean label — e.g.
// "[Responsibility 1 – factual, role-based]" in the Experience Letter. Keep the full original
// text as the field's key (docxtemplater needs the exact match to fill it back in), but show HR
// a shorter, cleaner label by dropping anything after a " - "/" – " dash.
function displayLabel(key) {
  return key.split(/\s+[-–]\s+/)[0].trim();
}

// Discovers every distinct "[Bracket]" placeholder in a template, in the order it first appears,
// so the frontend can build a form from it without either side hand-maintaining a field list.
// docxtemplater's getFullText() is used (rather than reading document.xml directly) specifically
// because Word frequently splits a single bracketed placeholder across multiple XML runs (e.g.
// when spellcheck/grammar squiggles touch part of it) — docxtemplater already has to solve that
// exact problem to do tag substitution at all, so reusing it here means field discovery sees
// precisely the same tags that rendering will actually fill.
export function getTemplateFields(templateId) {
  const { meta, doc } = openTemplate(templateId);
  const fullText = doc.getFullText();
  const seen = new Set();
  const fields = [];
  for (const m of fullText.matchAll(/\[([^[\]]{1,120}?)\]/g)) {
    let key = m[1].trim();
    // "%Signature" (from the image tag "[%Signature]") — strip docxtemplater's own leading "%"
    // module-tag marker to get back the real field name, "Signature".
    const isImageTag = key.startsWith("%");
    if (isImageTag) key = key.slice(1).trim();
    if (!key || seen.has(key) || COMPUTED_FIELDS[meta.id]?.[key]) continue;
    seen.add(key);
    fields.push({
      key,
      label: displayLabel(key),
      maxLength: FIELD_CHAR_LIMITS[meta.id]?.[key] ?? DEFAULT_MAX_LENGTH,
      isImage: isImageTag || IMAGE_FIELDS[meta.id]?.has(key) || false,
      multiline: MULTILINE_FIELDS[meta.id]?.has(key) || false,
      kind: FIELD_KINDS[meta.id]?.[key],
      hint: FIELD_HINTS[meta.id]?.[key] ?? "",
      required: REQUIRED_FIELDS[meta.id]?.has(key) || false,
      defaultValue: FIELD_DEFAULTS[meta.id]?.[key] ?? "",
    });
  }
  return { id: meta.id, name: meta.name, fields };
}

// Word (and every layout engine) only ever breaks a line at whitespace/hyphens — an unbroken run
// of characters has nowhere natural to wrap, no matter how short the character cap is. A pasted
// string of digits or a run-together URL will render as one long blob that either overflows the
// page or gets forced onto its own line, however small maxLength is. The fix isn't a shorter cap
// (that just makes a smaller blob) — it's giving the line breaker somewhere to break: insert an
// invisible zero-width space (U+200B) every BREAK_RUN_LENGTH characters inside any run that has
// gone that long with no whitespace. U+200B renders as nothing and is a legal break point almost
// universally (Word, Docs, any PDF renderer that shells out to real text layout), so normal text
// (which already has spaces well within that length) is completely untouched.
const BREAK_RUN_LENGTH = 20;

function insertBreakOpportunities(value) {
  return value.replace(/\S+/g, (run) => {
    if (run.length <= BREAK_RUN_LENGTH) return run;
    const chunks = [];
    for (let i = 0; i < run.length; i += BREAK_RUN_LENGTH) {
      chunks.push(run.slice(i, i + BREAK_RUN_LENGTH));
    }
    return chunks.join("​");
  });
}

// Text pasted from a web page or an AI chat often carries HTML entities with it - "customer&#39;s",
// "R&amp;D" - which then print literally on the letter. Nothing downstream is wrong (the .docx
// escapes correctly, see the XML), the entities were simply IN the text, so they are decoded here.
// Repeats because a double-escaped paste ("&amp;#39;") needs two passes.
const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201D", ldquo: "\u201C", ndash: "\u2013", mdash: "\u2014" };
function decodeHtmlEntities(text) {
  let current = text;
  for (let pass = 0; pass < 3; pass++) {
    const next = current.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
      if (body[0] === "#") {
        const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : match;
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    });
    if (next === current) break;
    current = next;
  }
  return current;
}

function bulletize(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-*\u2022\u00B7\u25AA\u25CF\u2013\u2014]+\s*/, ""))
    .filter(Boolean)
    .map((line) => `\u2022 ${line}`)
    .join("\n");
}

// The JD's icon strip is hyperlinks written against a marker host (see companyLinks.js). At render
// time each is pointed at the real URL, and any icon whose URL is not configured is removed
// outright - the picture and its link both - rather than left pointing nowhere.
function applyCompanyLinks(zip) {
  const relsPath = "word/_rels/document.xml.rels";
  const docPath = "word/document.xml";
  let rels = zip.file(relsPath)?.asText();
  let xml = zip.file(docPath)?.asText();
  if (!rels || !xml) return;

  for (const m of [...rels.matchAll(/<Relationship\b[^>]*\/>/g)]) {
    const tag = m[0];
    const target = /\bTarget="([^"]+)"/.exec(tag)?.[1] || "";
    if (!target.startsWith(LINK_PLACEHOLDER_PREFIX)) continue;
    const key = target.slice(LINK_PLACEHOLDER_PREFIX.length);
    const id = /\bId="([^"]+)"/.exec(tag)?.[1];
    const url = COMPANY_LINKS[key];
    if (url) {
      rels = rels.replace(tag, tag.replace(target, url.replace(/&/g, "&amp;")));
    } else {
      rels = rels.replace(tag, "");
      xml = xml.replace(new RegExp(`<w:hyperlink\\b[^>]*r:id="${id}"[^>]*>[\\s\\S]*?</w:hyperlink>`, "g"), "");
    }
  }
  zip.file(relsPath, rels);
  zip.file(docPath, xml);
}

// Fills a template with the given values (an object keyed by each field's exact bracket text —
// see getTemplateFields above) and returns the rendered .docx as a Buffer, formatting fully
// intact (fonts, tables, the letterhead/signature images embedded in the original file).
// A value missing from `values` renders as an empty string rather than leaving the bracket
// behind, so a half-filled form never leaks "[Employee Name]" into a document HR downloads.
//
// Values are clamped to each field's maxLength (see FIELD_CHAR_LIMITS above) here too, not just in
// the form — the frontend's own limit only stops someone typing past it there; this is what
// actually protects the rendered letter's layout if this is ever called some other way (a direct
// API request, a future integration) that skips the form entirely.
export function renderTemplateDocx(templateId, values) {
  const { meta, doc } = openTemplate(templateId);
  const fields = getTemplateFields(templateId).fields;
  const data = {};
  for (const { key, maxLength, isImage, defaultValue } of fields) {
    const raw = values?.[key] ?? "";
    const value = raw.trim() === "" && defaultValue ? defaultValue : raw;
    if (isImage) {
      // Must stay a non-empty string — an empty/falsy tag value makes the image module fall back
      // to leaving the literal "[%Signature]" tag text in the document instead of rendering
      // anything. getImage (see createImageModule) treats anything that isn't a real data URI as
      // "no signature provided" and falls back to the transparent placeholder itself.
      data[key] = value || "none";
      continue;
    }
    let text = decodeHtmlEntities(value);
    if (BULLET_FIELDS[meta.id]?.has(key)) text = bulletize(text);
    const clamped = maxLength ? text.slice(0, maxLength) : text;
    data[key] = insertBreakOpportunities(clamped);
  }
  for (const [key, compute] of Object.entries(COMPUTED_FIELDS[meta.id] || {})) {
    data[key] = compute();
  }
  doc.render(data);
  const zip = doc.getZip();
  if (meta.id === "job-description") applyCompanyLinks(zip);
  return zip.generate({ type: "nodebuffer" });
}
