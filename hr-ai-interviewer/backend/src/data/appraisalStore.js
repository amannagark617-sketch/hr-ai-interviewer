import { nanoid } from "nanoid";
import { blankSections, formsFor, KRA_SECTION } from "./appraisalForms.js";
import { listAppraisalRows, saveAppraisalRow } from "../services/appraisalSheets.js";

// Appraisals are the one thing in this app that genuinely cannot live in store.js's in-memory
// maps. A hiring round's candidates can be re-uploaded in ten minutes if Cloud Run scales to zero
// and forgets them; a year's worth of self-appraisals and a reporting head's ratings cannot. So
// the Google Sheet is the real storage (same Apps Script the callbacks and generated documents
// already use — no new infrastructure, and HR can read, sort and export the result without
// opening this app at all), and the map below is only a cache in front of it.
//
// Cloud Run can run more than one instance and restarts them freely, so this cache can be stale:
// an employee submits on instance A while HR's list, or the reporting head's link, is served by
// instance B. Anything that decides something (HR's list, opening a link, submitting, reopening,
// deleting) therefore re-reads the Sheet first; only the autosave path trusts the cache.
let cache = new Map(); // id -> appraisal
let lastRefreshAt = 0;
let refreshPromise = null;
const lastPersistedAt = new Map(); // id -> ms, for draft write throttling

// Drafts are written to the Sheet at most this often per appraisal (and always when the page is
// being closed - see the route's ?flush=1). Often enough that a reload or a different instance
// finds the draft; rare enough that typing doesn't queue a Sheet write every second and a half.
const DRAFT_PERSIST_MS = 15000;

// Re-reads every appraisal from the Sheet. A local draft newer than what the Sheet holds (typed
// since the last throttled write) is kept rather than thrown away.
async function refresh() {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const rows = await listAppraisalRows();
      const next = new Map();
      for (const row of rows) {
        const local = cache.get(row.id);
        const keepLocal = local?.pendingDraft && (local.updatedAt || "") > (row.updatedAt || "") && local.status === row.status;
        next.set(row.id, keepLocal ? local : row);
      }
      cache = next;
      lastRefreshAt = Date.now();
    })().finally(() => {
      refreshPromise = null;
    });
  }
  await refreshPromise;
}

async function ensureLoaded({ maxAgeMs = Infinity } = {}) {
  if (!lastRefreshAt || Date.now() - lastRefreshAt > maxAgeMs) await refresh();
}

// What gets written: the appraisal minus anything that only means something in this process.
function forStorage(appraisal) {
  const { pendingDraft, ...stored } = appraisal;
  return stored;
}

async function persist(appraisal, options) {
  try {
    await saveAppraisalRow(forStorage(appraisal), options);
    lastPersistedAt.set(appraisal.id, Date.now());
  } catch (err) {
    // The Sheet has moved on (submitted from another tab or instance): pick up its version so
    // the caller's next look is right, then let the caller decide what to tell the person.
    if (err.code === "stale") await refresh().catch(() => {});
    throw err;
  }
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

const STATUS_BACK = { submitted: "pending", reviewed: "submitted" };

export const appraisalStore = {
  // HR's view: always re-read. Concurrent calls share one fetch (see refresh).
  async list(cycle) {
    await ensureLoaded({ maxAgeMs: 0 });
    const all = Array.from(cache.values());
    return (cycle ? all.filter((a) => a.cycle === cycle) : all).sort((a, b) =>
      (a.employeeName || "").localeCompare(b.employeeName || "")
    );
  },

  async listCycles() {
    await ensureLoaded({ maxAgeMs: 0 });
    return Array.from(new Set(Array.from(cache.values()).map((a) => a.cycle).filter(Boolean))).sort().reverse();
  },

  async getById(id, { fresh = false } = {}) {
    await ensureLoaded(fresh ? { maxAgeMs: 0 } : {});
    return cache.get(id) || null;
  },

  // Both links into an appraisal resolve here. They are separate random tokens rather than one
  // shared link with a "&role=manager" flag, so forwarding an employee their own link can never
  // hand them the rating screen their reporting head is supposed to fill.
  // fresh: re-read the Sheet first (opening a link, submitting). Without it the cache is used,
  // falling back to one re-read if the token is not in it (created on another instance).
  async getByToken(token, { fresh = false } = {}) {
    const find = () => {
      for (const a of cache.values()) {
        if (a.token === token) return { appraisal: a, as: "employee" };
        if (a.reviewToken === token) return { appraisal: a, as: "manager" };
      }
      return null;
    };
    await ensureLoaded(fresh ? { maxAgeMs: 0 } : {});
    let found = find();
    if (!found && !fresh) {
      await refresh();
      found = find();
    }
    return found;
  },

  // Re-read the Sheet now. Bulk add calls this once per paste, then checks every row against the
  // cache, rather than re-reading once per person.
  async sync() {
    await ensureLoaded({ maxAgeMs: 0 });
  },

  // The same person already in this review period: same employee code when both have one,
  // otherwise the same name in the same department. Uses the cache - call sync() first.
  async findDuplicate(cycle, employee) {
    await ensureLoaded();
    const norm = (v) => String(v || "").trim().toLowerCase();
    return (
      Array.from(cache.values()).find((a) => {
        if (norm(a.cycle) !== norm(cycle)) return false;
        if (norm(a.employeeCode) && norm(employee.employeeCode)) return norm(a.employeeCode) === norm(employee.employeeCode);
        return norm(a.employeeName) === norm(employee.employeeName) && norm(a.department) === norm(employee.department);
      }) || null
    );
  },

  async create({ cycle, employeeName, employeeCode, designation, department, reportingHead, email, isManager }) {
    const now = new Date().toISOString();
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
      createdAt: now,
      updatedAt: now,
      submittedAt: null,
      reviewedAt: null,
    };
    // Sheet first: if that write fails, nothing is left in memory pretending it exists.
    await persist(appraisal);
    cache.set(appraisal.id, appraisal);
    return appraisal;
  },

  // A durable change (submit, review, reopen). Written to the Sheet before the cache, so a failed
  // write is reported to the person instead of showing "Submitted" for something that was not.
  async update(id, patch, options = {}) {
    const existing = cache.get(id);
    if (!existing) return null;
    const updated = { ...forStorage(existing), ...patch, updatedAt: new Date().toISOString() };
    await persist(updated, options);
    cache.set(id, updated);
    return updated;
  },

  // An autosave. Kept in memory at once; written to the Sheet when the last write is older than
  // DRAFT_PERSIST_MS or when `flush` is set. A failed draft write is not an error (the next one
  // will carry the same content) - except "stale", which means the form is no longer editable.
  async saveDraft(id, patch, { flush = false } = {}) {
    const existing = cache.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch, updatedAt: new Date().toISOString(), pendingDraft: true };
    cache.set(id, updated);
    const due = flush || Date.now() - (lastPersistedAt.get(id) || 0) > DRAFT_PERSIST_MS;
    if (!due) return { appraisal: updated, persisted: false };
    try {
      await persist(updated, { skipDetails: true });
      const clean = forStorage(updated);
      if (cache.get(id) === updated) cache.set(id, clean);
      return { appraisal: clean, persisted: true };
    } catch (err) {
      if (err.code === "stale") throw err;
      console.warn(`[appraisals] Draft for ${id} not written to the Sheet yet: ${err.message}`);
      return { appraisal: updated, persisted: false };
    }
  },

  // HR sends an appraisal back one step: a submitted one to the employee, a reviewed one to the
  // reporting head. Everything filled in is kept; only the status (and its timestamp) moves.
  async reopen(id) {
    await ensureLoaded({ maxAgeMs: 0 });
    const existing = cache.get(id);
    if (!existing) return null;
    const back = STATUS_BACK[existing.status];
    if (!back) return { notReopenable: true, appraisal: existing };
    const patch = back === "pending" ? { status: back, submittedAt: null } : { status: back, reviewedAt: null };
    return { appraisal: await this.update(id, patch, { allowStatusRegression: true }) };
  },

  async remove(id) {
    await ensureLoaded({ maxAgeMs: 0 });
    const existing = cache.get(id);
    if (!existing) return null;
    await persist({ ...forStorage(existing), deleted: true });
    cache.delete(id);
    lastPersistedAt.delete(id);
    return existing;
  },
};

// How much text each box takes. Sized so even a long appraisal fits the Sheet's data cells (see
// Code.gs) - and so nobody pastes a whole document into a remarks box.
export const APPRAISAL_LIMITS = {
  maxKras: 15,
  kraTitle: 150,
  whatIDid: 2000,
  kraRemarks: 1000,
  pointRemarks: 2000,
  extraInitiatives: 3000,
  managerOverallRemarks: 3000,
};

// Validation shared by the employee form and the manager review, so a hand-crafted API request
// can't store a score the form itself would have refused.
export function validateSections({ appraisal, sections, which }) {
  const key = which === "manager" ? "managerScore" : "selfScore";
  const errors = [];

  const kra = sections.kra || [];
  if (which === "self") {
    if (!kra.length) errors.push("Add at least one KRA.");
    if (kra.length > APPRAISAL_LIMITS.maxKras) errors.push(`Add at most ${APPRAISAL_LIMITS.maxKras} KRAs.`);
    kra.forEach((r, i) => {
      const name = (r.title || "").trim() ? `KRA "${r.title.trim()}"` : `KRA ${i + 1}`;
      if (!(r.title || "").trim()) errors.push(`KRA ${i + 1} needs a title.`);
      // The whole point of the form: the old Excel came back with scores and nothing to back them.
      if (!(r.whatIDid || "").trim()) errors.push(`Write what you did against ${name}.`);
      if (!(Number(r.weightage) > 0)) errors.push(`${name} needs a weightage above 0.`);
    });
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
