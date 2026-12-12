import { Router } from "express";
import { appraisalStore, overallTotal, sectionTotal, validateSections, APPRAISAL_LIMITS as L } from "../data/appraisalStore.js";
import { formsFor, KRA_SECTION } from "../data/appraisalForms.js";
import { appraisalsConfigured } from "../services/appraisalSheets.js";

export const appraisalsRouter = Router();

// What the person filling the form is allowed to see. Deliberately omits `token` and
// `reviewToken` (nobody holding one link should be able to read the other), and omits the
// manager's scores until the review is finished — an employee seeing a draft rating mid-review
// is how an appraisal turns into an argument.
function employeeView(appraisal, as) {
  const reviewed = appraisal.status === "reviewed";
  const showManager = as === "manager" || reviewed;
  const strip = (rows) =>
    (rows || []).map((r) => ({
      ...r,
      managerScore: showManager ? r.managerScore : null,
      managerRemarks: showManager ? r.managerRemarks : "",
    }));

  return {
    id: appraisal.id,
    as,
    cycle: appraisal.cycle,
    employeeName: appraisal.employeeName,
    employeeCode: appraisal.employeeCode,
    designation: appraisal.designation,
    department: appraisal.department,
    reportingHead: appraisal.reportingHead,
    isManager: appraisal.isManager,
    status: appraisal.status,
    forms: formsFor({ isManager: appraisal.isManager }),
    kraTotalWeightage: KRA_SECTION.totalWeightage,
    limits: L,
    sections: Object.fromEntries(Object.entries(appraisal.sections).map(([k, v]) => [k, strip(v)])),
    extraInitiatives: appraisal.extraInitiatives,
    managerOverallRemarks: showManager ? appraisal.managerOverallRemarks : "",
    submittedAt: appraisal.submittedAt,
    reviewedAt: appraisal.reviewedAt,
  };
}

// The HR list view — totals and status for everyone, plus both links so HR can send them out.
function hrView(appraisal) {
  return {
    id: appraisal.id,
    cycle: appraisal.cycle,
    employeeName: appraisal.employeeName,
    employeeCode: appraisal.employeeCode,
    designation: appraisal.designation,
    department: appraisal.department,
    reportingHead: appraisal.reportingHead,
    email: appraisal.email,
    isManager: appraisal.isManager,
    status: appraisal.status,
    token: appraisal.token,
    reviewToken: appraisal.reviewToken,
    selfTotal: overallTotal(appraisal, "self"),
    managerTotal: overallTotal(appraisal, "manager"),
    sectionTotals: Object.fromEntries(
      Object.keys(appraisal.sections).map((id) => [
        id,
        { self: sectionTotal(appraisal.sections[id], "self"), manager: sectionTotal(appraisal.sections[id], "manager") },
      ])
    ),
    extraInitiatives: appraisal.extraInitiatives,
    managerOverallRemarks: appraisal.managerOverallRemarks,
    createdAt: appraisal.createdAt,
    submittedAt: appraisal.submittedAt,
    reviewedAt: appraisal.reviewedAt,
  };
}

// Coerces whatever the client sent into the stored shape, so a missing field or a numeric string
// from a text input can't quietly become a score of "12" that later arithmetic turns into NaN.
function normalizeScore(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function mergeSections({ appraisal, incoming, which }) {
  const key = which === "manager" ? "managerScore" : "selfScore";
  const remarksKey = which === "manager" ? "managerRemarks" : "selfRemarks";
  const merged = {};

  // KRA rows are authored by the employee, so on a self-save they replace what was there; on a
  // manager review the titles/weightages/evidence are the employee's and must not be editable,
  // so only the manager's own two fields are taken from the request.
  if (which === "self") {
    merged.kra = (incoming.kra || []).map((r) => {
      const previous = (appraisal.sections.kra || []).find((p) => p.rowId === r.rowId);
      return {
        rowId: r.rowId || `kra-${Math.random().toString(36).slice(2, 10)}`,
        title: String(r.title || "").slice(0, L.kraTitle),
        whatIDid: String(r.whatIDid || "").slice(0, L.whatIDid),
        weightage: normalizeScore(r.weightage) ?? 0,
        selfScore: normalizeScore(r.selfScore),
        selfRemarks: String(r.selfRemarks || "").slice(0, L.kraRemarks),
        managerScore: previous?.managerScore ?? null,
        managerRemarks: previous?.managerRemarks ?? "",
      };
    });
  } else {
    merged.kra = (appraisal.sections.kra || []).map((row) => {
      const sent = (incoming.kra || []).find((r) => r.rowId === row.rowId);
      return {
        ...row,
        managerScore: sent ? normalizeScore(sent.managerScore) : row.managerScore,
        managerRemarks: sent ? String(sent.managerRemarks || "").slice(0, L.kraRemarks) : row.managerRemarks,
      };
    });
  }

  for (const form of formsFor({ isManager: appraisal.isManager })) {
    const existingRows = appraisal.sections[form.id] || [];
    merged[form.id] = form.points.map((point) => {
      const existing = existingRows.find((r) => r.pointId === point.id) || {};
      const sent = (incoming[form.id] || []).find((r) => r.pointId === point.id) || {};
      return {
        pointId: point.id,
        title: point.title,
        weightage: point.weightage,
        selfScore: which === "self" ? normalizeScore(sent.selfScore) : existing.selfScore ?? null,
        selfRemarks:
          which === "self" ? String(sent.selfRemarks || "").slice(0, L.pointRemarks) : existing.selfRemarks ?? "",
        managerScore: which === "manager" ? normalizeScore(sent.managerScore) : existing.managerScore ?? null,
        managerRemarks:
          which === "manager" ? String(sent.managerRemarks || "").slice(0, L.pointRemarks) : existing.managerRemarks ?? "",
      };
    });
  }

  return merged;
}

// The Sheet refused a write. "stale": it already holds a later status (submitted from another tab
// or device); "too_large": the answers don't fit. Anything else is a real failure.
function sheetErrorResponse(res, err, as) {
  if (err.code === "stale") {
    return res.status(409).json({
      error:
        as === "manager"
          ? "This review was already submitted (perhaps from another tab). Reload the page to see it."
          : "This appraisal was already submitted (perhaps from another tab). Reload the page to see it.",
    });
  }
  if (err.code === "too_large") {
    return res.status(400).json({ error: "Your answers are too long to save. Please shorten the longest ones." });
  }
  return null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ---------------------------------------------------------------- HR endpoints

appraisalsRouter.get("/", async (req, res) => {
  try {
    const list = await appraisalStore.list(req.query.cycle || undefined);
    res.json({ configured: appraisalsConfigured(), appraisals: list.map(hrView) });
  } catch (err) {
    console.error("[appraisals] Failed to list:", err);
    res.status(500).json({ error: err.message });
  }
});

appraisalsRouter.get("/cycles", async (req, res) => {
  try {
    res.json({ cycles: await appraisalStore.listCycles() });
  } catch (err) {
    console.error("[appraisals] Failed to list cycles:", err);
    res.status(500).json({ error: err.message });
  }
});

// HR adds people to a cycle — one at a time from the form, or in bulk from a pasted list, which
// is the path that actually matters: typing forty names into forty forms is exactly the kind of
// work this whole feature exists to delete.
appraisalsRouter.post("/", async (req, res) => {
  const { cycle, employees } = req.body || {};
  if (!cycle || !String(cycle).trim()) return res.status(400).json({ error: "A review period (cycle) is required." });
  if (!Array.isArray(employees) || employees.length === 0) {
    return res.status(400).json({ error: "At least one employee is required." });
  }

  const missingName = employees.findIndex((e) => !String(e?.employeeName || "").trim());
  if (missingName !== -1) {
    return res.status(400).json({ error: `Row ${missingName + 1} has no employee name.` });
  }

  const badEmail = employees.findIndex((e) => String(e?.email || "").trim() && !EMAIL_PATTERN.test(String(e.email).trim()));
  if (badEmail !== -1) {
    return res.status(400).json({ error: `Row ${badEmail + 1} (${employees[badEmail].employeeName}) has an invalid email: ${employees[badEmail].email}` });
  }

  try {
    const created = [];
    // Pasting the same list twice must not give someone two forms (and two links) for one year.
    // Duplicates - against people already in the period, or repeated inside this paste - are
    // skipped and named back to HR rather than failing the whole batch.
    const skipped = [];
    const seenInBatch = new Set();
    await appraisalStore.sync();
    for (const e of employees) {
      const batchKey = String(e.employeeCode || "").trim().toLowerCase() ||
        `${String(e.employeeName).trim().toLowerCase()}|${String(e.department || "").trim().toLowerCase()}`;
      if (seenInBatch.has(batchKey) || (await appraisalStore.findDuplicate(String(cycle).trim(), e))) {
        skipped.push(String(e.employeeName).trim());
        continue;
      }
      seenInBatch.add(batchKey);
      created.push(
        await appraisalStore.create({
          cycle: String(cycle).trim(),
          employeeName: String(e.employeeName).trim(),
          employeeCode: String(e.employeeCode || "").trim(),
          designation: String(e.designation || "").trim(),
          department: String(e.department || "").trim(),
          reportingHead: String(e.reportingHead || "").trim(),
          email: String(e.email || "").trim(),
          isManager: !!e.isManager,
        })
      );
    }
    res.status(201).json({ appraisals: created.map(hrView), skipped });
  } catch (err) {
    console.error("[appraisals] Failed to create:", err);
    res.status(500).json({ error: err.message });
  }
});

appraisalsRouter.delete("/:id", async (req, res) => {
  try {
    const removed = await appraisalStore.remove(req.params.id);
    if (!removed) return res.status(404).json({ error: "Appraisal not found." });
    res.status(204).end();
  } catch (err) {
    console.error("[appraisals] Failed to delete:", err);
    res.status(500).json({ error: err.message });
  }
});

// Sends an appraisal back one step, keeping everything filled in: submitted -> the employee can
// edit again; reviewed -> the reporting head can change their scores. Without this, a mis-typed
// score could only be fixed by deleting the appraisal and losing everything in it.
appraisalsRouter.post("/:id/reopen", async (req, res) => {
  try {
    const result = await appraisalStore.reopen(req.params.id);
    if (!result) return res.status(404).json({ error: "Appraisal not found." });
    if (result.notReopenable) return res.status(409).json({ error: "This appraisal hasn't been submitted yet, so there is nothing to reopen." });
    res.json({ appraisal: hrView(result.appraisal) });
  } catch (err) {
    console.error("[appraisals] Failed to reopen:", err);
    res.status(500).json({ error: err.message });
  }
});

// ------------------------------------------------------- Link-holder endpoints

appraisalsRouter.get("/form/:token", async (req, res) => {
  try {
    const found = await appraisalStore.getByToken(req.params.token, { fresh: true });
    if (!found) return res.status(404).json({ error: "This appraisal link is not valid. Please ask HR for a new one." });
    res.json(employeeView(found.appraisal, found.as));
  } catch (err) {
    console.error("[appraisals] Failed to open form:", err);
    res.status(500).json({ error: err.message });
  }
});

// Draft save, called as the person types. Kept in memory at once and written to the Sheet at most
// every 15 seconds (see appraisalStore.saveDraft), or right away with ?flush=1, which the form
// sends when the tab is being closed - so a reload, a restart or another instance finds it.
appraisalsRouter.put("/form/:token/draft", async (req, res) => {
  let as;
  try {
    const found = await appraisalStore.getByToken(req.params.token);
    if (!found) return res.status(404).json({ error: "This appraisal link is not valid." });
    const { appraisal } = found;
    as = found.as;

    if (as === "employee" && appraisal.status !== "pending") {
      return res.status(409).json({ error: "This appraisal has already been submitted and can no longer be edited." });
    }
    if (as === "manager" && appraisal.status !== "submitted") {
      return res.status(409).json({
        error:
          appraisal.status === "pending"
            ? "The employee has not submitted their appraisal yet."
            : "This review has already been completed.",
      });
    }

    const which = as === "manager" ? "manager" : "self";
    const sections = mergeSections({ appraisal, incoming: req.body?.sections || {}, which });
    const patch = { sections };
    if (which === "self") patch.extraInitiatives = String(req.body?.extraInitiatives || "").slice(0, L.extraInitiatives);
    else patch.managerOverallRemarks = String(req.body?.managerOverallRemarks || "").slice(0, L.managerOverallRemarks);

    const saved = await appraisalStore.saveDraft(appraisal.id, patch, { flush: req.query.flush === "1" });
    res.json({ savedAt: new Date().toISOString(), status: saved.appraisal.status, persisted: saved.persisted });
  } catch (err) {
    if (sheetErrorResponse(res, err, as)) return;
    console.error("[appraisals] Failed to save draft:", err);
    res.status(500).json({ error: err.message });
  }
});

appraisalsRouter.post("/form/:token/submit", async (req, res) => {
  let as;
  try {
    const found = await appraisalStore.getByToken(req.params.token, { fresh: true });
    if (!found) return res.status(404).json({ error: "This appraisal link is not valid." });
    const { appraisal } = found;
    as = found.as;
    const which = as === "manager" ? "manager" : "self";

    if (which === "self" && appraisal.status !== "pending") {
      return res.status(409).json({ error: "This appraisal has already been submitted." });
    }
    if (which === "manager" && appraisal.status !== "submitted") {
      return res.status(409).json({
        error:
          appraisal.status === "pending"
            ? "The employee has not submitted their appraisal yet."
            : "This review has already been completed.",
      });
    }

    const sections = mergeSections({ appraisal, incoming: req.body?.sections || {}, which });
    const candidate = { ...appraisal, sections };
    const errors = validateSections({ appraisal: candidate, sections, which });
    if (errors.length) {
      return res.status(400).json({
        error: errors.length === 1 ? errors[0] : `${errors.length} things to fix before submitting.`,
        errors,
      });
    }

    const patch = { sections };
    if (which === "self") {
      patch.extraInitiatives = String(req.body?.extraInitiatives || "").slice(0, L.extraInitiatives);
      patch.status = "submitted";
      patch.submittedAt = new Date().toISOString();
    } else {
      patch.managerOverallRemarks = String(req.body?.managerOverallRemarks || "").slice(0, L.managerOverallRemarks);
      patch.status = "reviewed";
      patch.reviewedAt = new Date().toISOString();
    }

    const updated = await appraisalStore.update(appraisal.id, patch);
    res.json(employeeView(updated, as));
  } catch (err) {
    if (sheetErrorResponse(res, err, as)) return;
    console.error("[appraisals] Failed to submit:", err);
    res.status(500).json({ error: err.message });
  }
});
