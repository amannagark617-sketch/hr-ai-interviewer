import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { IconDocument, IconDownload, IconPencil, IconRefresh, IconSearch } from "../icons.jsx";

// Every letter ever generated, on the Dashboard, so an old offer letter is two clicks away instead
// of a dig through Drive. The list comes from the Sheet's "Generated Documents" tab (permanent)
// merged with what the server holds in memory (see GET /documents/history), newest first.

const PAGE = 12;

// Always India time, whatever the viewer's laptop is set to, so it matches the "Generated at"
// column in the Sheet (written in IST by Code.gs). DD-MMM-YYYY HH:MM, e.g. 01-Dec-2026 10:15.
const IST_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function formatIst(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const p = Object.fromEntries(IST_PARTS.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
}

const linkBtn = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  padding: "4px 11px",
  fontSize: 12.5,
  fontWeight: 500,
  color: "var(--ink)",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-pill)",
  textDecoration: "none",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

// Drive's view link when the document made it to Drive; otherwise the app's own download, which
// only works while this server still holds the file in memory.
function fileLink(doc, ext) {
  const drive = ext === "pdf" ? doc.pdfUrl : doc.docxUrl;
  if (drive) return { href: drive, external: true };
  if (doc.inApp) return { href: api.documentDownloadUrl(doc.id, ext), external: false };
  return null;
}

function FileButton({ doc, ext, label }) {
  const link = fileLink(doc, ext);
  if (!link) return <span style={{ ...linkBtn, color: "var(--faint)", cursor: "default" }} title="Not saved to Drive">{label}</span>;
  return (
    <a
      href={link.href}
      style={linkBtn}
      {...(link.external ? { target: "_blank", rel: "noreferrer" } : { download: true })}
      title={link.external ? `Open the ${label} in Google Drive` : `Download the ${label}`}
    >
      <IconDownload width={13} height={13} />
      {label}
    </a>
  );
}

export default function DocumentHistory({ onOpen }) {
  const [docs, setDocs] = useState(null);
  const [history, setHistory] = useState({ available: true, message: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [showAll, setShowAll] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.documentHistory();
      setDocs(res.documents || []);
      setHistory(res.history || { available: true, message: "" });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const types = useMemo(() => Array.from(new Set((docs || []).map((d) => d.templateName).filter(Boolean))).sort(), [docs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (docs || []).filter((d) => {
      if (type && d.templateName !== type) return false;
      if (!q) return true;
      return [d.name, d.templateName].some((v) => (v || "").toLowerCase().includes(q));
    });
  }, [docs, query, type]);

  const visible = showAll ? filtered : filtered.slice(0, PAGE);

  return (
    <section
      className="fade-in"
      style={{ background: "var(--surface)", border: "1px solid var(--border-soft)", borderRadius: "var(--radius-lg)", padding: 20, marginBottom: 24 }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <span className="icon-badge" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
          <IconDocument width={17} height={17} />
        </span>
        <div style={{ flex: 1, minWidth: 180 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Generated documents</div>
          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
            {docs === null ? "Loading…" : `${docs.length} ${docs.length === 1 ? "document" : "documents"} · newest first`}
          </div>
        </div>
        <button onClick={load} disabled={loading} style={{ ...linkBtn, padding: "6px 13px" }}>
          <IconRefresh className={loading ? "spin" : undefined} width={13} height={13} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {!history.available && history.message && (
        <div style={{ fontSize: 12.5, color: "var(--amber)", background: "var(--amber-soft)", borderRadius: "var(--radius-md)", padding: "8px 12px", marginBottom: 12 }}>
          {history.message}
        </div>
      )}
      {error && <div style={{ fontSize: 13, color: "var(--rust)", marginBottom: 12 }}>{error}</div>}

      {docs && docs.length > 0 && (
        <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, minWidth: 200 }}>
            <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--faint)" }}>
              <IconSearch width={14} height={14} />
            </span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or document type…"
              style={{ width: "100%", fontSize: 13, padding: "8px 12px 8px 33px", border: "1px solid var(--border)", borderRadius: "var(--radius-pill)", background: "var(--surface)", color: "var(--ink)", fontFamily: "inherit" }}
            />
          </div>
          {types.length > 1 && (
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              style={{ fontSize: 13, padding: "8px 12px", border: "1px solid var(--border)", borderRadius: "var(--radius-pill)", background: "var(--surface)", color: "var(--ink)", fontFamily: "inherit" }}
            >
              <option value="">All document types</option>
              {types.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {docs !== null && docs.length === 0 && !error && (
        <div style={{ fontSize: 13.5, color: "var(--faint)", padding: "14px 0" }}>
          No documents generated yet. Letters you make in the Documents tab will be listed here.
        </div>
      )}
      {docs && docs.length > 0 && filtered.length === 0 && (
        <div style={{ fontSize: 13.5, color: "var(--faint)", padding: "14px 0" }}>Nothing matches that search.</div>
      )}

      {visible.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table className="data-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {["Name", "Document", "Generated", "Files", ""].map((h) => (
                  <th key={h}>
                    <span style={{ display: "block", padding: "10px 14px", fontSize: 11.5, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--muted)", whiteSpace: "nowrap" }}>
                      {h}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((d) => (
                <tr key={d.id} style={{ cursor: "default" }}>
                  <td style={{ fontWeight: 500 }}>{d.name}</td>
                  <td>
                    <span className="chip">{d.templateName || "—"}</span>
                  </td>
                  <td style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {d.generatedAt ? formatIst(d.generatedAt) : "—"}
                    {d.versions > 1 && (
                      <div style={{ fontSize: 11.5, color: "var(--faint)" }}>edited · {d.versions} versions</div>
                    )}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6 }}>
                      <FileButton doc={d} ext="pdf" label="PDF" />
                      <FileButton doc={d} ext="docx" label="Word" />
                    </div>
                  </td>
                  <td>
                    {d.templateId && (
                      <button
                        onClick={() => onOpen?.(d)}
                        style={linkBtn}
                        title={d.inApp ? "Open in the form to edit and regenerate" : "Open a copy in the form, already filled in"}
                      >
                        <IconPencil width={13} height={13} />
                        Open
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {filtered.length > PAGE && (
        <button onClick={() => setShowAll((v) => !v)} style={{ ...linkBtn, marginTop: 12 }}>
          {showAll ? "Show fewer" : `Show all ${filtered.length}`}
        </button>
      )}
    </section>
  );
}
