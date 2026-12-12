import { config } from "../config.js";

// Google-Sheet persistence for appraisals, over the same Apps Script Web App the call log,
// pending callbacks and generated documents already go through (see sheetsService.js and
// docs/apps-script/Code.gs). Kept in its own module rather than bolted onto sheetsService.js
// because appraisals need to READ their rows back — everything else in there is write-only
// logging — and because HR reads this tab directly, so its shape is a thing to keep stable.

async function postToAppsScript(body) {
  const response = await fetch(config.appsScript.webAppUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: config.appsScript.secret, ...body }),
  });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error(
      `Apps Script returned a non-JSON response (check the deployment is "Anyone" access): ${text.slice(0, 200)}`
    );
  }
  if (!result.ok) {
    const err = new Error(`Apps Script call failed: ${result.error || "unknown error"}`);
    // "stale": the Sheet already holds a later status than this write (see Code.gs saveAppraisal).
    // "too_large": the appraisal JSON is past what the Sheet's data cells can hold.
    err.code = result.code;
    err.userMessage = result.error;
    throw err;
  }
  return result;
}

function configured() {
  return !!config.appsScript.webAppUrl;
}

export function appraisalsConfigured() {
  return configured();
}

// One row per appraisal. The readable columns are what HR actually works with in the Sheet; the
// JSON column is what this app reads back to rebuild the form after a restart. Writing both means
// HR never has to open the app to see where everyone is, and the app never has to parse the
// human-readable columns back into scores.
// options.skipDetails     - a draft: don't rewrite the slow per-line detail tab.
// options.allowStatusRegression - HR reopened it, so pending/submitted after submitted/reviewed is
//                           intended. Without it the Sheet refuses any status that moves backwards.
export async function saveAppraisalRow(appraisal, options = {}) {
  if (!configured()) {
    throw new Error(
      "APPS_SCRIPT_WEB_APP_URL is not set, so appraisals cannot be saved. Set it in the backend's environment variables (see README) before starting an appraisal cycle."
    );
  }
  await postToAppsScript({ action: "saveAppraisal", appraisal, options });
}

export async function listAppraisalRows() {
  if (!configured()) {
    console.warn("[appraisalSheets] APPS_SCRIPT_WEB_APP_URL not set — no saved appraisals can be loaded.");
    return [];
  }
  const url = `${config.appsScript.webAppUrl}?action=listAppraisals&secret=${encodeURIComponent(
    config.appsScript.secret
  )}`;
  const response = await fetch(url, { redirect: "follow" });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error(`Apps Script returned a non-JSON response when listing appraisals: ${text.slice(0, 200)}`);
  }
  if (!result.ok) throw new Error(`Apps Script listAppraisals failed: ${result.error || "unknown error"}`);
  return result.appraisals || [];
}
