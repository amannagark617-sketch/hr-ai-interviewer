import React, { useEffect, useState, useCallback } from "react";
import { api } from "./api.js";
import Home from "./pages/Home.jsx";
import Setup from "./pages/Setup.jsx";
import Results from "./pages/Results.jsx";
import Calls from "./pages/Calls.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Documents from "./pages/Documents.jsx";
import AiAssistant from "./pages/AiAssistant.jsx";
import Appraisals from "./pages/Appraisals.jsx";
import AppraisalForm from "./pages/AppraisalForm.jsx";

const iconBtnStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: 30,
  height: 30,
  background: "transparent",
  border: "none",
  borderRadius: "var(--radius-pill)",
  cursor: "pointer",
  color: "var(--ink)",
  fontSize: 16,
};

const tabStyle = (active) => ({
  padding: "7px 16px",
  fontSize: 13.5,
  fontWeight: 500,
  borderRadius: "var(--radius-pill)",
  border: "none",
  cursor: "pointer",
  background: active ? "var(--surface)" : "transparent",
  color: active ? "var(--accent)" : "var(--muted)",
  boxShadow: active ? "0 2px 8px -2px rgba(20,24,40,0.16)" : "none",
});

// An "?appraisal=<token>" link is an ordinary employee opening their own appraisal form, not HR
// using the app. Read once at module load rather than on every render: the whole app below —
// header, tabs, candidate pipeline — is skipped for them, so this is a routing decision, not UI
// state. Deliberately a query parameter rather than a path, so the link works on any host this
// frontend is deployed to without server-side rewrite rules.
const appraisalToken = new URLSearchParams(window.location.search).get("appraisal");

export default function App() {
  if (appraisalToken) return <AppraisalForm token={appraisalToken} />;

  return <HrApp />;
}

function HrApp() {
  const [step, setStep] = useState("home"); // "home" | "setup" | "results" | "calls" | "dashboard" | "documents" | "ai-assistant" | "appraisals"
  // A document picked on the Dashboard's "Generated documents" list, waiting for the Documents
  // tab to open it in its form.
  const [documentToOpen, setDocumentToOpen] = useState(null);
  const [logoOk, setLogoOk] = useState(true);
  const [jd, setJd] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [rankError, setRankError] = useState("");

  // There's no role picker anymore — the backend tracks "hiring rounds" entirely on its own,
  // auto-naming and auto-splitting them from the job description text alone (see
  // store.setJobDescription). The frontend just always asks for "whatever's currently active."
  const refreshCandidates = useCallback(async () => {
    try {
      const { candidates } = await api.listCandidates();
      setCandidates(candidates);
    } catch {
      // backend not reachable yet — surfaced elsewhere
    }
  }, []);

  useEffect(() => {
    api.getJobDescription().then((r) => setJd(r.jobDescription || "")).catch(() => {});
    refreshCandidates();
  }, [refreshCandidates]);

  // Poll while anything is still being scored, so the results view updates live.
  useEffect(() => {
    if (step !== "results") return;
    const anyScoring = candidates.some((c) => c.status === "scoring");
    if (!anyScoring) return;
    const id = setInterval(refreshCandidates, 1500);
    return () => clearInterval(id);
  }, [step, candidates, refreshCandidates]);

  const onRank = async () => {
    setRankError("");
    setStep("results");
    try {
      await api.rankCandidates();
      refreshCandidates();
    } catch (e) {
      setRankError(e.message);
    }
  };

  return (
    <div style={{ minHeight: "100vh" }}>
      <header className="glass-bar" style={{ borderBottom: "1px solid var(--border)", padding: "14px 28px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          {step !== "home" && (
            <button onClick={() => setStep("home")} aria-label="Back to home" style={iconBtnStyle}>
              ←
            </button>
          )}
          {logoOk ? (
            <img
              src="/logo.png"
              alt="Little Nap Recliners"
              width={34}
              height={34}
              onError={() => setLogoOk(false)}
              style={{ borderRadius: "var(--radius-sm)", objectFit: "contain", flexShrink: 0 }}
            />
          ) : (
            <div
              aria-hidden="true"
              style={{
                width: 34,
                height: 34,
                flexShrink: 0,
                borderRadius: "var(--radius-sm)",
                background: "var(--accent)",
                color: "#FFFFFF",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              LN
            </div>
          )}
          <div>
            <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em" }}>
              Little Nap Recliners
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)" }}>Smart Hiring Assistant</div>
          </div>
        </div>
        <div className="glass-segment" style={{ display: "flex", alignItems: "center", gap: 4, background: "var(--surface-raised)", borderRadius: "var(--radius-pill)", padding: 4, flexWrap: "wrap" }}>
          <button style={tabStyle(step === "home")} onClick={() => setStep("home")}>Home</button>
          <button style={tabStyle(step === "setup")} onClick={() => setStep("setup")}>Setup</button>
          <button style={tabStyle(step === "results")} onClick={() => setStep("results")} disabled={candidates.length === 0}>
            Rank &amp; select
          </button>
          <button style={tabStyle(step === "calls")} onClick={() => setStep("calls")}>Calls</button>
          <button style={tabStyle(step === "dashboard")} onClick={() => setStep("dashboard")}>Dashboard</button>
          <button style={tabStyle(step === "documents")} onClick={() => setStep("documents")}>Documents</button>
          <button style={tabStyle(step === "ai-assistant")} onClick={() => setStep("ai-assistant")}>AI Assistant</button>
          <button style={tabStyle(step === "appraisals")} onClick={() => setStep("appraisals")}>Appraisals</button>
        </div>
      </header>

      {rankError && (
        <div style={{ maxWidth: 780, margin: "16px auto 0", padding: "0 24px", fontSize: 13, color: "var(--rust)" }}>
          {rankError}
        </div>
      )}

      {step === "home" && <Home candidates={candidates} onNavigate={setStep} />}
      {step === "setup" && (
        <Setup jd={jd} setJd={setJd} candidates={candidates} refreshCandidates={refreshCandidates} onRank={onRank} />
      )}
      {step === "results" && (
        <Results candidates={candidates} refreshCandidates={refreshCandidates} onCallsTriggered={() => setStep("calls")} />
      )}
      {step === "calls" && <Calls />}
      {step === "dashboard" && (
        <Dashboard
          onOpenDocument={(doc) => {
            setDocumentToOpen(doc);
            setStep("documents");
          }}
        />
      )}
      {step === "documents" && <Documents openRequest={documentToOpen} onOpenHandled={() => setDocumentToOpen(null)} />}
      {step === "ai-assistant" && <AiAssistant />}
      {step === "appraisals" && <Appraisals />}
    </div>
  );
}
