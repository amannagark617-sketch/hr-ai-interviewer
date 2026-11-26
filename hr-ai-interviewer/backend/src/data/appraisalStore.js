import { nanoid } from "nanoid";
import { blankSections, formsFor, KRA_SECTION } from "./appraisalForms.js";
import { listAppraisalRows, saveAppraisalRow } from "../services/appraisalSheets.js";

// Appraisals are the one thing in this app that genuinely cannot live in store.js's in-memory
// maps. A hiring round's candidates can be re-uploaded in ten minutes if Cloud Run scales to zero
// and forgets them; a year's worth of self-appraisals and a reporting head's ratings cannot. So
// the Google Sheet is the real storage (same Apps Script the callbacks and generated documents
// already use — no new infrastructure, and HR can read, sort and export the result without
// opening this app at all), and the map below is only a cache in front of it.
const cache = new Map(); // id -> appraisal
let loadedAll = false;
let loadingPromise = null;

// Lazy, once-per-process: the first request after a restart pulls every appraisal back out of the
// Sheet. Concurrent callers share one in-flight fetch rather than each firing their own.
async function ensureLoaded() {
  if (loadedAll) return;
  if (!loadingPromise) {
    loadingPromise = (async () => {
      const rows = await listAppraisalRows();
      for (const row of rows) cache.set(row.id, row);
      loadedAll = true;
    })().finally(() => {
      loadingPromise = null;
    });
  }
  await loadingPromise;
}

function roundTo2(n) {
  return Math.round(n * 100) / 100;
}

// A section's score is just the sum of its per-point scores, because a point's weightage IS its
// maximum (see appraisalForms.js) — so every section already lands on a 0-100 scale with no
// weighting arithmetic. `which` is "self" or "manager".
export function sectionTotal(rows, which) {
  if (!rows?.length) return null;
  const key = which === "manager" ? "managerScore" : "selfScore";
  const scored = rows.filter((r) => typeof r[key] === "number");
  if (!scored.length) return null;
  return roundTo2(scored.reduce((sum, r) => sum + r[key], 0));
}

// The headline number: the average of whichever sections this person actually has (KRA + Form A,
// plus Form B for a manager). Averaged rather than summed so a manager's three sections stay
// comparable with an employee's two — a manager filling one extra form shouldn't score 150.
export function overallTotal(appraisal, which) {
  const totals = Object.keys(appraisal.sections)
    .map((sectionId) => sectionTotal(appraisal.sections[sectionId], which))
    .filter((t) => typeof t === "number");
  if (!totals.length) return null;
  return roundTo2(totals.reduce((a, b) => a + b, 0) / totals.length);
}

export const appraisalStore = {
  async list(cycle) {
    await ensureLoaded();
    const all = Array.from(cache.values());
    return (cycle ? all.filter((a) => a.cycle === cycle) : all).sort((a, b) =>
      (a.employeeName || "").localeCompare(b.employeeName || "")
    );
  },

  async listCycles() {
    await ensureLoaded();
    return Array.from(new Set(Array.from(cache.values()).map((a) => a.cycle).filter(Boolean))).sort().reverse();
  },

  async getById(id) {
    await ensureLoaded();
    return cache.get(id) || null;
  },

  // Both links into an appraisal resolve here. They are separate random tokens rather than one
  // shared link with a "&role=manager" flag, so forwarding an employee their own link can never
  // hand them the rating screen their reporting head is supposed to fill.
  async getByToken(token) {
    await ensureLoaded();
    for (const a of cache.values()) {
      if (a.token === token) return { appraisal: a, as: "employee" };
      if (a.reviewToken === token) return { appraisal: a, as: "manager" };
    }
    return null;
  },

  async create({ cycle, employeeName, employeeCode, designation, department, reportingHead, email, isManager }) {
    await ensureLoaded();
    const appraisal = {
      id: nanoid(12),
      token: nanoid(24),
      reviewToken: nanoid(24),
      cycle,
      employeeName,
      employeeCode: employeeCode || "",
      designation: designation || "",
      department: department || "",
      reportingHead: reportingHead || "",
      email: email || "",
      isManager: !!isManager,
      status: "pending", // pending -> submitted -> reviewed
      sections: blankSections({ isManager: !!isManager }),
      extraInitiatives: "",
      managerOverallRemarks: "",
      createdAt: new Date().toISOString(),
      submittedAt: null,
      reviewedAt: null,
    };
    cache.set(appraisal.id, appraisal);
    await saveAppraisalRow(appraisal);
    return appraisal;
  },

  async update(id, patch) {
    await ensureLoaded();
    const existing = cache.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    cache.set(id, updated);
    await saveAppraisalRow(updated);
    return updated;
  },

  // Local-only write, for a draft save: keeps the Sheet from being rewritten on every keystroke.
  // The Sheet is written on submit and on review, which are the states that must survive a
  // restart; a lost draft costs someone a few minutes of retyping, a lost submission costs the
  // appraisal.
  async updateLocal(id, patch) {
    await ensureLoaded();
    const existing = cache.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    cache.set(id, updated);
    return updated;
  },

  async remove(id) {
    await ensureLoaded();
    const existing = cache.get(id);
    if (!existing) return null;
    cache.delete(id);
    await saveAppraisalRow({ ...existing, deleted: true });
    return existing;
  },
};

// Validation shared by the employee form and the manager review, so a hand-crafted API request
// can't store a score the form itself would have refused.
export function validateSections({ appraisal, sections, which }) {
  const key = which === "manager" ? "managerScore" : "selfScore";
  const errors = [];

  const kra = sections.kra || [];
  if (which === "self") {
    if (!kra.length) errors.push("Add at least one KRA.");
    const named = kra.filter((r) => (r.title || "").trim());
    if (named.length !== kra.length) errors.push("Every KRA needs a title.");
    const weightTotal = kra.reduce((sum, r) => sum + (Number(r.weightage) || 0), 0);
    if (kra.length && Math.abs(weightTotal - KRA_SECTION.totalWeightage) > 0.01) {
      errors.push(`KRA weightages must total ${KRA_SECTION.totalWeightage} — they currently total ${roundTo2(weightTotal)}.`);
    }
  }

  for (const row of kra) {
    const score = row[key];
    const max = Number(row.weightage) || 0;
    if (score === null || score === undefined || score === "") {
      errors.push(`Score missing for KRA "${row.title || "(untitled)"}".`);
    } else if (typeof score !== "number" || Number.isNaN(score) || score < 0 || score > max) {
      errors.push(`Score for KRA "${row.title || "(untitled)"}" must be between 0 and ${max}.`);
    }
  }

  for (const form of formsFor({ isManager: appraisal.isManager })) {
    const rows = sections[form.id] || [];
    for (const point of form.points) {
      const row = rows.find((r) => r.pointId === point.id);
      const score = row?.[key];
      if (score === null || score === undefined || score === "") {
        errors.push(`Score missing for "${point.title}".`);
      } else if (typeof score !== "number" || Number.isNaN(score) || score < 0 || score > point.weightage) {
        errors.push(`Score for "${point.title}" must be between 0 and ${point.weightage}.`);
      }
    }
  }

  return errors;
}
