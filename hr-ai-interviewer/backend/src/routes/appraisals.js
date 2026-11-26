import { Router } from "express";
import { appraisalStore, overallTotal, sectionTotal, validateSections } from "../data/appraisalStore.js";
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
        title: String(r.title || "").slice(0, 300),
        whatIDid: String(r.whatIDid || "").slice(0, 4000),
        weightage: normalizeScore(r.weightage) ?? 0,
        selfScore: normalizeScore(r.selfScore),
        selfRemarks: String(r.selfRemarks || "").slice(0, 2000),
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
        managerRemarks: sent ? String(sent.managerRemarks || "").slice(0, 2000) : row.managerRemarks,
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
          which === "self" ? String(sent.selfRemarks || "").slice(0, 4000) : existing.selfRemarks ?? "",
        managerScore: which === "manager" ? normalizeScore(sent.managerScore) : existing.managerScore ?? null,
        managerRemarks:
          which === "manager" ? String(sent.managerRemarks || "").slice(0, 4000) : existing.managerRemarks ?? "",
      };
    });
  }

  return merged;
}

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

  try {
    const created = [];
    for (const e of employees) {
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
    res.status(201).json({ appraisals: created.map(hrView) });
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

// ------------------------------------------------------- Link-holder endpoints

appraisalsRouter.get("/form/:token", async (req, res) => {
  try {
    const found = await appraisalStore.getByToken(req.params.token);
    if (!found) return res.status(404).json({ error: "This appraisal link is not valid. Please ask HR for a new one." });
    res.json(employeeView(found.appraisal, found.as));
  } catch (err) {
    console.error("[appraisals] Failed to open form:", err);
    res.status(500).json({ error: err.message });
  }
});

// Draft save — deliberately in-memory only (see appraisalStore.updateLocal). Called as the person
// types, so it must not hammer the Sheet; a submit or a review is what gets written durably.
appraisalsRouter.put("/form/:token/draft", async (req, res) => {
  try {
    const found = await appraisalStore.getByToken(req.params.token);
    if (!found) return res.status(404).json({ error: "This appraisal link is not valid." });
    const { appraisal, as } = found;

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
    if (which === "self") patch.extraInitiatives = String(req.body?.extraInitiatives || "").slice(0, 4000);
    else patch.managerOverallRemarks = String(req.body?.managerOverallRemarks || "").slice(0, 4000);

    const updated = await appraisalStore.updateLocal(appraisal.id, patch);
    res.json({ savedAt: new Date().toISOString(), status: updated.status });
  } catch (err) {
    console.error("[appraisals] Failed to save draft:", err);
    res.status(500).json({ error: err.message });
  }
});

appraisalsRouter.post("/form/:token/submit", async (req, res) => {
  try {
    const found = await appraisalStore.getByToken(req.params.token);
    if (!found) return res.status(404).json({ error: "This appraisal link is not valid." });
    const { appraisal, as } = found;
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
    if (errors.length) return res.status(400).json({ error: errors[0], errors });

    const patch = { sections };
    if (which === "self") {
      patch.extraInitiatives = String(req.body?.extraInitiatives || "").slice(0, 4000);
      patch.status = "submitted";
      patch.submittedAt = new Date().toISOString();
    } else {
      patch.managerOverallRemarks = String(req.body?.managerOverallRemarks || "").slice(0, 4000);
      patch.status = "reviewed";
      patch.reviewedAt = new Date().toISOString();
    }

    const updated = await appraisalStore.update(appraisal.id, patch);
    res.json(employeeView(updated, as));
  } catch (err) {
    console.error("[appraisals] Failed to submit:", err);
    res.status(500).json({ error: err.message });
  }
});
