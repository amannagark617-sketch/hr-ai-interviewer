import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { IconRefresh, IconSearch } from "../icons.jsx";

// HR's side of the appraisal cycle: add everyone once, send each person their own link, then
// watch the status column instead of chasing spreadsheets over email.

const card = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-lg)",
  padding: 22,
  marginBottom: 18,
};

const label = { display: "block", fontSize: 12.5, fontWeight: 500, color: "var(--muted)", marginBottom: 6 };

const input = {
  width: "100%",
  fontSize: 14,
  padding: "9px 12px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--ink)",
  fontFamily: "inherit",
};

const primaryButton = {
  background: "var(--accent)",
  color: "#fff",
  border: "none",
  borderRadius: "var(--radius-pill)",
  padding: "9px 20px",
  fontSize: 13.5,
  fontWeight: 500,
  cursor: "pointer",
};

const ghostButton = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-pill)",
  padding: "7px 14px",
  fontSize: 13,
  fontWeight: 500,
  color: "var(--ink)",
  cursor: "pointer",
};

const STATUS_STYLE = {
  pending: { color: "var(--amber)", bg: "var(--amber-soft)", text: "Not started" },
  submitted: { color: "var(--accent)", bg: "var(--accent-soft)", text: "Awaiting review" },
  reviewed: { color: "var(--success)", bg: "var(--success-soft)", text: "Complete" },
};

function StatusPill({ status }) {
  const s = STATUS_STYLE[status] || { color: "var(--muted)", bg: "var(--surface-raised)", text: status };
  return (
    <span
      style={{
        display: "inline-block",
        fontSize: 12,
        fontWeight: 500,
        padding: "3px 10px",
        borderRadius: "var(--radius-pill)",
        color: s.color,
        background: s.bg,
        whiteSpace: "nowrap",
      }}
    >
      {s.text}
    </span>
  );
}

function CopyLinkButton({ link, children }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      style={{ ...ghostButton, padding: "4px 11px", fontSize: 12.5, color: copied ? "var(--success)" : "var(--ink)" }}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(link);
        } catch {
          // Clipboard access can be refused (an insecure origin, a locked-down browser). The
          // prompt below still lets HR get the link out by hand rather than hitting a dead end.
          window.prompt("Copy this link:", link);
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
    >
      {copied ? "Copied" : children}
    </button>
  );
}

// A pasted block from a spreadsheet: one person per line, columns separated by tabs or commas.
// This is the whole point of the bulk box — HR already keeps the employee list somewhere, and
// retyping forty names into a form is the work this feature is supposed to delete.
function parseBulk(text) {
  const rows = [];
  const errors = [];
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((line, i) => {
      const parts = line.split(/\t|,(?![^(]*\))/).map((p) => p.trim());
      const [employeeName, designation, department, reportingHead, email, managerFlag] = parts;
      if (!employeeName) {
        errors.push(`Line ${i + 1} has no name.`);
        return;
      }
      rows.push({
        employeeName,
        designation: designation || "",
        department: department || "",
        reportingHead: reportingHead || "",
        email: email || "",
        isManager: /^(y|yes|true|manager|1)$/i.test(managerFlag || ""),
      });
    });
  return { rows, errors };
}

export default function Appraisals() {
  const [appraisals, setAppraisals] = useState(null);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [cycleFilter, setCycleFilter] = useState("");

  const [showAdd, setShowAdd] = useState(false);
  const [cycle, setCycle] = useState("FY 2025–26");
  const [bulkText, setBulkText] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.listAppraisals();
      setAppraisals(res.appraisals);
      setConfigured(res.configured);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const cycles = useMemo(
    () => Array.from(new Set((appraisals || []).map((a) => a.cycle).filter(Boolean))).sort().reverse(),
    [appraisals]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (appraisals || []).filter((a) => {
      if (cycleFilter && a.cycle !== cycleFilter) return false;
      if (!q) return true;
      return [a.employeeName, a.department, a.designation, a.reportingHead, a.employeeCode]
        .some((v) => (v || "").toLowerCase().includes(q));
    });
  }, [appraisals, query, cycleFilter]);

  const counts = useMemo(() => {
    const base = { pending: 0, submitted: 0, reviewed: 0 };
    for (const a of filtered) base[a.status] = (base[a.status] || 0) + 1;
    return base;
  }, [filtered]);

  const add = async () => {
    setAddError("");
    const { rows, errors } = parseBulk(bulkText);
    if (errors.length) return setAddError(errors[0]);
    if (!rows.length) return setAddError("Add at least one person.");
    if (!cycle.trim()) return setAddError("Enter a review period.");

    setAdding(true);
    try {
      await api.createAppraisals(cycle.trim(), rows);
      setBulkText("");
      setShowAdd(false);
      await load();
    } catch (e) {
      setAddError(e.message);
    } finally {
      setAdding(false);
    }
  };

  const remove = async (a) => {
    if (!window.confirm(`Remove ${a.employeeName} from ${a.cycle}? Anything they have already filled in is deleted.`)) return;
    try {
      await api.deleteAppraisal(a.id);
      await load();
    } catch (e) {
      setError(e.message);
    }
  };

  const linkFor = (token) => `${window.location.origin}${window.location.pathname}?appraisal=${token}`;

  return (
    <div style={{ maxWidth: 1180, margin: "0 auto", padding: "32px 24px 80px" }}>
      <div className="fade-in" style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.01em", marginBottom: 4 }}>Appraisals</div>
        <div style={{ fontSize: 13, color: "var(--muted)" }}>
          Annual KRA and self-appraisal forms. Add your people once, send each of them their own link, and track who
          has filled it in.
        </div>
      </div>

      {!configured && (
        <div style={{ ...card, background: "var(--amber-soft)", borderColor: "var(--amber)" }}>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>Connect the Google Sheet first</div>
          <div style={{ fontSize: 13.5, color: "var(--muted)", lineHeight: 1.7 }}>
            Appraisals are saved to your HR Google Sheet, so they survive restarts and you can read them there
            directly. Set <code>APPS_SCRIPT_WEB_APP_URL</code> and <code>APPS_SCRIPT_SECRET</code> in the backend's
            environment variables, and deploy the latest <code>docs/apps-script/Code.gs</code> to the Sheet
            (Deploy → Manage deployments → Edit → New version).
          </div>
        </div>
      )}

      {error && (
        <div style={{ ...card, borderColor: "var(--rust)", color: "var(--rust)", fontSize: 13.5, padding: "12px 18px" }}>
          {error}
        </div>
      )}

      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: 1, minWidth: 200, maxWidth: 320 }}>
          <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--faint)" }}>
            <IconSearch width={15} height={15} />
          </span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people…"
            style={{ ...input, padding: "8px 12px 8px 34px", fontSize: 13, borderRadius: "var(--radius-pill)" }}
          />
        </div>

        {cycles.length > 0 && (
          <select
            value={cycleFilter}
            onChange={(e) => setCycleFilter(e.target.value)}
            style={{ ...input, width: "auto", fontSize: 13, padding: "8px 12px", borderRadius: "var(--radius-pill)" }}
          >
            <option value="">All review periods</option>
            {cycles.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}

        <span style={{ fontSize: 13, color: "var(--faint)" }}>
          {filtered.length} {filtered.length === 1 ? "person" : "people"} · {counts.pending} not started ·{" "}
          {counts.submitted} awaiting review · {counts.reviewed} complete
        </span>

        <button onClick={load} disabled={loading} style={{ ...ghostButton, marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
          <IconRefresh className={loading ? "spin" : undefined} width={14} height={14} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
        <button style={primaryButton} onClick={() => setShowAdd((v) => !v)}>
          {showAdd ? "Cancel" : "+ Add people"}
        </button>
      </div>

      {showAdd && (
        <div style={card}>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 14 }}>Add people to a review period</div>
          <div style={{ maxWidth: 280, marginBottom: 14 }}>
            <span style={label}>Review period</span>
            <input value={cycle} onChange={(e) => setCycle(e.target.value)} placeholder="FY 2025–26" style={input} />
          </div>
          <span style={label}>
            One person per line: Name, Designation, Department, Reporting head, Email, Manager (yes/no)
          </span>
          <textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            rows={7}
            placeholder={"Priya Nair, HR Executive, HR, Madhvi Singh, priya@littlenap.in, no\nRohan Iyer, Production Lead, Plant, Aman Nagar Koti, rohan@littlenap.in, yes"}
            style={{ ...input, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5, lineHeight: 1.7, resize: "vertical" }}
          />
          <div style={{ fontSize: 12.5, color: "var(--faint)", marginTop: 8, lineHeight: 1.6 }}>
            You can paste straight from a spreadsheet. Only the name is required. Mark someone a manager and they also
            get Form B on top of their KRAs and Form A.
          </div>
          {addError && <div style={{ fontSize: 13, color: "var(--rust)", marginTop: 10 }}>{addError}</div>}
          <div style={{ marginTop: 14 }}>
            <button style={{ ...primaryButton, opacity: adding ? 0.7 : 1 }} onClick={add} disabled={adding}>
              {adding ? "Adding…" : "Add and create links"}
            </button>
          </div>
        </div>
      )}

      {appraisals === null ? (
        <div style={{ fontSize: 13, color: "var(--faint)" }}>Loading…</div>
      ) : filtered.length === 0 ? (
        <div style={{ ...card, textAlign: "center", color: "var(--faint)", fontSize: 13.5, padding: 40 }}>
          {appraisals.length === 0 ? "No appraisals yet. Add your people to get started." : "Nobody matches that search."}
        </div>
      ) : (
        <div style={{ overflow: "auto", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", background: "var(--surface)" }}>
          <table className="data-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {["Employee", "Department", "Reporting head", "Status", "Self", "Reporting head", "Links", ""].map((h, i) => (
                  <th key={i}>
                    <span style={{ display: "block", padding: "11px 14px", fontSize: 11.5, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--muted)", whiteSpace: "nowrap" }}>
                      {h}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <tr key={a.id}>
                  <td>
                    <div style={{ fontWeight: 500 }}>
                      {a.employeeName}
                      {a.isManager && (
                        <span className="chip" style={{ marginLeft: 8, fontSize: 11 }}>
                          Manager
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--faint)" }}>
                      {[a.designation, a.employeeCode].filter(Boolean).join(" · ") || "—"}
                    </div>
                  </td>
                  <td>{a.department || "—"}</td>
                  <td>{a.reportingHead || "—"}</td>
                  <td>
                    <StatusPill status={a.status} />
                  </td>
                  <td style={{ fontVariantNumeric: "tabular-nums", fontWeight: 500 }}>
                    {a.selfTotal === null ? "—" : a.selfTotal}
                  </td>
                  <td style={{ fontVariantNumeric: "tabular-nums", fontWeight: 500 }}>
                    {a.managerTotal === null ? "—" : a.managerTotal}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <CopyLinkButton link={linkFor(a.token)}>Employee</CopyLinkButton>
                      <CopyLinkButton link={linkFor(a.reviewToken)}>Reviewer</CopyLinkButton>
                    </div>
                  </td>
                  <td>
                    <button
                      onClick={() => remove(a)}
                      title="Remove"
                      style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--faint)", fontSize: 17, padding: 4 }}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
