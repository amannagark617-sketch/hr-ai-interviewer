// In dev, Vite proxies "/api" to the local backend (see vite.config.js). In production
// (e.g. deployed on Vercel), there's no proxy, so point this at your deployed backend's
// public URL via the VITE_API_URL environment variable (no trailing slash), e.g.
// VITE_API_URL=https://your-backend.onrender.com
const BASE = import.meta.env.VITE_API_URL ? `${import.meta.env.VITE_API_URL}/api` : "/api";

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: options.body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.error || `Request failed: ${res.status}`);
    // Keep the server's full list of problems (e.g. every reason an appraisal can't be submitted
    // yet), not just its one-line summary.
    err.status = res.status;
    err.details = Array.isArray(body.errors) ? body.errors : [];
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  // No "roles" API here on purpose — hiring rounds are tracked entirely server-side now, with no
  // UI to pick or name one (see backend/src/data/store.js's setJobDescription). Every endpoint
  // below implicitly operates on whichever round the job description text puts you in.
  getJobDescription: () => request("/candidates/job-description"),
  setJobDescription: (jobDescription) =>
    request("/candidates/job-description", { method: "PUT", body: JSON.stringify({ jobDescription }) }),
  uploadJobDescription: (file) => {
    const form = new FormData();
    form.append("jobDescription", file);
    return request("/candidates/job-description/upload", { method: "POST", body: form });
  },
  generateJobDescription: (notes) =>
    request("/candidates/job-description/generate", { method: "POST", body: JSON.stringify({ notes }) }),

  // Optional, mandatory-to-ask questions on top of the usual resume/JD-grounded ones — applies to
  // every candidate in the round, same shape as the job description endpoints above.
  getCustomQuestions: () => request("/candidates/custom-questions"),
  setCustomQuestions: (customQuestions) =>
    request("/candidates/custom-questions", { method: "PUT", body: JSON.stringify({ customQuestions }) }),
  uploadCustomQuestions: (file) => {
    const form = new FormData();
    form.append("customQuestions", file);
    return request("/candidates/custom-questions/upload", { method: "POST", body: form });
  },

  listCandidates: () => request("/candidates"),
  addCandidate: (name, resumeText, phone) =>
    request("/candidates", { method: "POST", body: JSON.stringify({ name, resumeText, phone }) }),
  uploadResumes: (files) => {
    const form = new FormData();
    files.forEach((f) => form.append("resumes", f));
    return request("/candidates/upload", { method: "POST", body: form });
  },
  updateCandidate: (id, patch) =>
    request(`/candidates/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  removeCandidate: (id) => request(`/candidates/${id}`, { method: "DELETE" }),

  rankCandidates: () => request("/rank", { method: "POST" }),

  triggerCalls: (candidateIds) =>
    request("/calls/trigger", { method: "POST", body: JSON.stringify({ candidateIds }) }),
  listCalls: () => request("/calls"),

  // Raw text, not JSON — proxied server-side by the backend (see routes/dashboard.js) so the
  // browser never has to fetch Google's published-CSV URL directly, which can hit CORS.
  getSheetCsv: async () => {
    const res = await fetch(`${BASE}/dashboard/sheet-csv`, { cache: "no-store" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Request failed: ${res.status}`);
    }
    return res.text();
  },

  // The Documents tab — HR letter templates (offer/experience/increment/internship letters) with
  // their fields auto-discovered from the .docx itself (see backend/src/services/
  // documentTemplates.js), filled in, and generated as a matching .docx + .pdf pair.
  listDocumentTemplates: () => request("/documents/templates"),
  listDocuments: () => request("/documents"),
  // Every document ever generated (Sheet history + this server's memory) - see the Dashboard.
  documentHistory: () => request("/documents/history"),
  generateDocument: (templateId, values) =>
    request("/documents", { method: "POST", body: JSON.stringify({ templateId, values }) }),
  updateDocument: (id, values) =>
    request(`/documents/${id}`, { method: "PATCH", body: JSON.stringify({ values }) }),
  removeDocument: (id) => request(`/documents/${id}`, { method: "DELETE" }),
  // Plain URLs, not fetch calls — handed straight to an <a href download> / window.open so the
  // browser handles the actual file download itself.
  documentDownloadUrl: (id, ext) => `${BASE}/documents/${id}/download.${ext}`,

  // The AI Assistant tab — HR's chatbot logs, from two separately published-CSV tabs of the same
  // Google Sheet (see backend/src/routes/aiAssistant.js for why they need separate URLs).
  getHrTicketsCsv: async () => {
    const res = await fetch(`${BASE}/ai-assistant/tickets-csv`, { cache: "no-store" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Request failed: ${res.status}`);
    }
    return res.text();
  },
  getChatHistoryCsv: async () => {
    const res = await fetch(`${BASE}/ai-assistant/chat-history-csv`, { cache: "no-store" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Request failed: ${res.status}`);
    }
    return res.text();
  },

  // Annual KRA / self-appraisal cycle. The three form endpoints below are the ones an ordinary
  // employee hits from their private link — they take a token in the path and need no login,
  // which is the whole reason the feature gets used at all (see pages/AppraisalForm.jsx).
  listAppraisals: () => request("/appraisals"),
  createAppraisals: (cycle, employees) =>
    request("/appraisals", { method: "POST", body: JSON.stringify({ cycle, employees }) }),
  deleteAppraisal: (id) => request(`/appraisals/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getAppraisalForm: (token) => request(`/appraisals/form/${encodeURIComponent(token)}`),
  saveAppraisalDraft: (token, payload) =>
    request(`/appraisals/form/${encodeURIComponent(token)}/draft`, { method: "PUT", body: JSON.stringify(payload) }),
  // Sent while the tab is closing: keepalive lets the request finish after the page is gone, and
  // ?flush=1 tells the server to write this draft to the Sheet now rather than on its timer.
  flushAppraisalDraft: (token, payload) =>
    fetch(`${BASE}/appraisals/form/${encodeURIComponent(token)}/draft?flush=1`, {
      method: "PUT",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {}),
  reopenAppraisal: (id) => request(`/appraisals/${encodeURIComponent(id)}/reopen`, { method: "POST" }),
  submitAppraisal: (token, payload) =>
    request(`/appraisals/form/${encodeURIComponent(token)}/submit`, { method: "POST", body: JSON.stringify(payload) }),

  // The Home page's banner image — a single shared image, not per-user, stored server-side (see
  // backend/src/routes/branding.js) so everyone who opens the app sees the same one.
  getBranding: () => request("/branding"),
  uploadBanner: (file) => {
    const form = new FormData();
    form.append("banner", file);
    return request("/branding/banner", { method: "POST", body: form });
  },
  removeBanner: () => request("/branding/banner", { method: "DELETE" }),
};
