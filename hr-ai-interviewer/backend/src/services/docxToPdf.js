import mammoth from "mammoth";
import PizZip from "pizzip";
import puppeteer from "puppeteer";
import { extractBackgroundImages, extractPageAnchoredDecorations } from "./docxBackgroundImages.js";
import { convertDocxToPdfViaDrive } from "./sheetsService.js";
import { overlayLetterheadOnEveryPage } from "./letterheadOverlay.js";

// Converts a filled-in .docx (see documentTemplates.js) to a PDF, so HR gets both formats without
// needing Word installed anywhere.
//
// Preferred path: hand the .docx to Drive's own importer (via convertDocxToPdfViaDrive, see
// Code.gs's convertDocxToPdf) — the same real, Word-layout-aware renderer behind "open in Google
// Docs," which reproduces direct formatting (cell shading, tinted callout boxes, letter-spaced
// headings) that the fallback below cannot. This needs Sheets logging configured
// (APPS_SCRIPT_WEB_APP_URL) since it's the same Apps Script deployment that already handles Drive
// access — see convertDocxToPdfViaDrive for what happens when it isn't.
//
// Fallback path (docxToPdfLocal below): only used when Drive conversion is unavailable or fails.
// Goes through mammoth (already a dependency — see resumeParser.js) to turn the .docx into HTML,
// then prints that HTML to PDF with headless Chromium (Puppeteer). This keeps every table and
// inline image from the original template intact — mammoth carries embedded images straight
// through as data URIs — but it is NOT a pixel-identical re-render of the .docx: mammoth only
// preserves semantic HTML (bold/tables/paragraphs), so direct Word formatting like cell shading,
// background colors, and letter-spacing is lost.
//
// Either way, the letterhead — a single image pasted "behind text" once per page in the source
// .docx rather than a real Header/Footer — is deliberately NOT handled by either renderer above.
// Neither can place it correctly: mammoth has no concept of Word's pagination so it drops every
// repeated instance but the one its reflowed HTML happens to land near, and Drive's importer
// appears to drop these page-anchored pasted images outright. Instead, see letterheadOverlay.js:
// it's composited directly onto the finished PDF's pages afterward, once page boundaries are
// already fixed and unambiguous, regardless of which renderer produced the rest of the page.
export async function docxToPdf(docxBuffer, { templateId } = {}) {
  const backgroundImages = extractBackgroundImages(docxBuffer);
  const decorations = extractPageAnchoredDecorations(docxBuffer);

  let pdf;
  try {
    pdf = await convertDocxToPdfViaDrive(docxBuffer);
  } catch (err) {
    console.error("[docxToPdf] Drive-based conversion failed, falling back to the local renderer:", err.message);
  }
  if (!pdf) {
    pdf = await docxToPdfLocal(docxBuffer, backgroundImages);
  }

  // Increment Letter's salary breakdown table routinely spills onto a 2nd (and later) page — HR
  // asked for the repeated logo + rule line at the top of those continuation pages to go, while
  // keeping the rest of the letterhead (footer bar etc.) and the full letterhead on page 1
  // exactly as-is. See overlayLetterheadOnEveryPage's own cropLogoOnContinuationPages doc for how.
  const finalPdf = await overlayLetterheadOnEveryPage(pdf, backgroundImages, {
    cropLogoOnContinuationPages: templateId === "increment-letter",
    decorations,
  });
  return { pdf: finalPdf };
}

// Launching Chromium takes real time (roughly half a second to a couple of seconds) and memory
// (order of 100-200MB) — paying that cost on every single PDF would make document generation feel
// slow and would fight the rest of this app for resources on a small Cloud Run instance. Launch
// once, lazily, on first use, and keep reusing the same browser process for every request after
// that; only re-launch if it's gone away (crashed, or this is truly the first call).
let browserPromise = null;

async function getBrowser() {
  if (browserPromise) {
    const existing = await browserPromise;
    if (existing.connected) return existing;
    browserPromise = null; // it died — fall through and relaunch
  }
  browserPromise = puppeteer.launch({
    headless: true,
    // --no-sandbox is required in most containerized environments (Cloud Run included) since
    // Chromium's own sandboxing needs kernel namespace permissions the container doesn't grant —
    // this is Puppeteer's own documented recommendation for exactly this kind of deployment, not
    // a security downgrade specific to this app (the page content here is our own generated HTML,
    // never arbitrary/untrusted user-supplied HTML or URLs).
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  return browserPromise;
}

// mammoth still emits its own inline copy of the letterhead image wherever its anchor paragraph
// landed (once per page it was pasted on in the original .docx) — since letterheadOverlay.js draws
// it in separately afterward as a real per-page background, those inline copies would otherwise
// show the same image twice. Strip every <img> tag whose src is exactly one of the extracted
// background data URIs; matching on the full data URI is reliable because it's the very same
// base64 payload every time — same embedded picture, just pasted onto multiple pages.
//
// Plain string search-and-splice rather than a regex: a background image's data URI easily runs
// to several hundred KB of base64, and handing that to `new RegExp(...)` blows past V8's regex
// pattern-length limit ("Invalid regular expression") — plain indexOf has no such ceiling.
function stripInlineBackgroundImages(html, backgroundImages) {
  let result = html;
  for (const { dataUri } of backgroundImages) {
    let searchFrom = 0;
    while (true) {
      const uriIndex = result.indexOf(dataUri, searchFrom);
      if (uriIndex === -1) break;
      const tagStart = result.lastIndexOf("<img", uriIndex);
      const tagEnd = result.indexOf(">", uriIndex);
      if (tagStart === -1 || tagEnd === -1) {
        searchFrom = uriIndex + dataUri.length;
        continue;
      }
      result = result.slice(0, tagStart) + result.slice(tagEnd + 1);
      searchFrom = tagStart; // resume from here in case another instance follows
    }
  }
  return result;
}

// Measured directly off the templates' own letterhead image (1813x2564px, i.e. A4-proportioned):
// the logo + rule line occupies roughly the top 11%, and the red contact-info footer bar plus
// the address/phone line below it occupies roughly the bottom 12% of the page. Body text needs to
// stay clear of both on every page, not just the first/last, so these are real page.pdf() margins
// rather than CSS padding on the content — padding on one long flowing div only ever applies once,
// at the very top of page 1 and the very bottom of the last page; actual print margins are what
// Chromium re-applies as blank space on every single generated page.
const PAGE_TOP_MARGIN = "34mm"; // clears the logo + rule line (~11% of 297mm) with headroom
const PAGE_BOTTOM_MARGIN = "40mm"; // clears the footer bar + phone/address line (~12%) with headroom
const PAGE_SIDE_MARGIN = "18mm";
const NO_IMAGE_TOP_MARGIN = "20mm"; // fallback for a template with no letterhead image at all
const NO_IMAGE_BOTTOM_MARGIN = "20mm";

// Wraps mammoth's raw HTML output in a minimal print stylesheet — A4 page size, bordered tables,
// and images capped to a sane width so an embedded signature/inline photo never blows out to
// full-page size the way an un-styled <img> would. The letterhead itself is deliberately not drawn
// here at all (see the module comment above and letterheadOverlay.js) — this only needs to leave
// clear margin space for it, via docxToPdfLocal's page.pdf() call below.
function wrapHtml(bodyHtml) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body {
    /* Every template sets Sylfaen on every run, so ask for it first — mammoth drops the run's
       own font along with the rest of its direct formatting, and a sans-serif fallback made the
       backup-rendered PDF visibly a different document from the Drive-rendered one. Sylfaen is a
       Windows font and will not exist on a Linux container, hence the serif chain behind it
       (Georgia and Charter are the closest metrically); a host that does have it now matches. */
    font-family: Sylfaen, Georgia, "Bitstream Charter", "Times New Roman", serif;
    font-size: 11pt;
    line-height: 1.55;
    color: #1d1d1f;
    margin: 0;
  }
  p { margin: 0 0 10px; }
  strong, b { font-weight: 600; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0 16px; font-size: 10pt; }
  table td, table th { border: 0.5pt solid #000; padding: 5px 9px; text-align: left; vertical-align: top; }
  img { max-width: 220px; display: block; margin: 0 auto 14px; }
  /* Linked pictures are small inline icons (the Job Description's social strip), not content
     images - without this they inherit the 220px block rule above and each fills a third of a page.
     The AmbitionBox rating badge is also a link but is a real picture, so it keeps a larger size. */
  a > img { display: inline-block; width: 0.8cm; height: 0.8cm; margin: 0 5px; vertical-align: middle; }
  a > img[alt^="AmbitionBox"] { display: block; width: 3.4cm; height: auto; margin: 0; }
  p:has(> a > img[alt]:not([alt^="AmbitionBox"])) { text-align: center; }
  /* mammoth keeps a document's named heading styles (Heading1/2/3 become h1/h2/h3) but drops the
     direct run formatting that goes with them, so a navy 11pt section heading arrives here as
     plain body-size text. Restoring the brand navy (002060, the accent every template uses) and
     the size steps here keeps the fallback-rendered PDF looking like the .docx - Drive's importer,
     the preferred renderer, honours the direct formatting itself and never sees this stylesheet.
     The steps are the letters' own: 14pt letter-spaced title with a short rule under it (Offer
     Letter), 11pt bold navy section headings (Appointment Letter). */
  h1, h2, h3 { margin: 0 0 6px; color: #002060; font-weight: 700; line-height: 1.3; }
  h1 {
    font-size: 14pt; letter-spacing: 0.22em; text-align: center; margin: 0 0 4px;
  }
  h1::after {
    content: ""; display: block; width: 3.2cm; margin: 8px auto 14px; border-bottom: 2px solid #002060;
  }
  h2 { font-size: 11pt; margin: 16px 0 6px; }
  h3 { font-size: 11pt; color: #2c2c2c; text-align: center; margin: 0 0 4px; }
  h4 { font-size: 9pt; font-weight: 400; color: #555; text-align: center; margin: 0 0 14px; }
  /* mammoth turns a Word header row (w:tblHeader) into <th>; it is the only way a table's navy bar
     fill survives the conversion, since mammoth drops cell shading. */
  table th { background: #002060; color: #fff; text-align: center; font-size: 9pt; letter-spacing: 0.04em; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

// A template that carries its own header artwork as a named media file (the Job Description: the
// letters' logo + rule as a REAL Word header) has no use for the letterhead overlay - mammoth
// ignores headers and footers entirely, so without this the fallback PDF would have no logo and
// no footer at all. Chromium can repeat a header/footer on every page natively, which is exactly
// what a Word header/footer is. The footer is the plain text one the .docx carries (company line
// + page numbers), read straight out of footer1.xml.
function extractBands(docxBuffer) {
  const zip = new PizZip(docxBuffer);
  const read = (name) => {
    const f = zip.file(`word/media/${name}`);
    return f ? `data:image/png;base64,${Buffer.from(f.asUint8Array()).toString("base64")}` : null;
  };
  const header = read("band-header.png");
  if (!header) return null;
  const footerXml = zip.file("word/footer1.xml")?.asText() || "";
  // Everything up to the PAGE field: "Little Nap Designs Pvt. Ltd.  |  www.littlenap.in  |  Page "
  const footerText = [...footerXml.split("<w:instrText")[0].matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
    .map((m) => m[1])
    .join("");
  return { header, footerText };
}

// Heights come from the .docx's own geometry (build-job-description.py): the header band is full
// A4 width and 296/1819 of it tall, and the page margins clear it.
const BAND_TOP_MARGIN = "39.7mm"; // 2250 twips
const BAND_BOTTOM_MARGIN = "24.7mm"; // 1400 twips

function bandTemplate(dataUri, heightMm) {
  return `<div style="width:210mm;height:${heightMm}mm;margin:0;padding:0;font-size:0;line-height:0;-webkit-print-color-adjust:exact"><img src="${dataUri}" style="display:block;width:210mm;height:${heightMm}mm"></div>`;
}

function textFooterTemplate(text) {
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<div style="flex:1;margin:0 19.4mm 9mm;padding-top:5px;border-top:0.75pt solid #002060;text-align:center;font-family:Sylfaen,Georgia,serif;font-size:9pt;color:#555;-webkit-print-color-adjust:exact">${safe}<span class="pageNumber"></span> of <span class="totalPages"></span></div>`;
}

async function docxToPdfLocal(docxBuffer, backgroundImages) {
  const { value: rawBodyHtml } = await mammoth.convertToHtml({ buffer: docxBuffer }, { includeDefaultStyleMap: true });
  const bodyHtml = stripInlineBackgroundImages(rawBodyHtml, backgroundImages);
  const html = wrapHtml(bodyHtml);
  const hasLetterhead = backgroundImages.length > 0;
  const bands = hasLetterhead ? null : extractBands(docxBuffer);

  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: "networkidle0" });
    const rawPdf = await page.pdf({
      format: "A4",
      printBackground: true,
      ...(bands && {
        displayHeaderFooter: true,
        headerTemplate: bandTemplate(bands.header, 34.2),
        footerTemplate: textFooterTemplate(bands.footerText),
      }),
      margin: {
        top: bands ? BAND_TOP_MARGIN : hasLetterhead ? PAGE_TOP_MARGIN : NO_IMAGE_TOP_MARGIN,
        bottom: bands ? BAND_BOTTOM_MARGIN : hasLetterhead ? PAGE_BOTTOM_MARGIN : NO_IMAGE_BOTTOM_MARGIN,
        left: bands ? "19.4mm" : PAGE_SIDE_MARGIN,
        right: bands ? "19.4mm" : PAGE_SIDE_MARGIN,
      },
    });
    // Puppeteer's page.pdf() resolves a plain Uint8Array, not a Node Buffer — Buffer.from() here
    // keeps every caller downstream (letterheadOverlay's pdf-lib load, route handlers, base64
    // encoding for Drive) working with a real Buffer without needing to know about that distinction.
    return Buffer.from(rawPdf);
  } finally {
    await page.close();
  }
}

// Called once at process shutdown (see index.js) so a killed/redeployed instance doesn't leave a
// orphaned Chromium process behind.
export async function closeBrowser() {
  if (!browserPromise) return;
  const browser = await browserPromise.catch(() => null);
  browserPromise = null;
  await browser?.close().catch(() => {});
}
