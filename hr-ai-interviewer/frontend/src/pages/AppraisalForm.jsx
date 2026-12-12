import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";

// The screen an employee or a reporting head lands on from their private link. It is deliberately
// NOT part of the HR app shell (see App.jsx's token check): the person opening it is an ordinary
// employee who should see their own form and nothing else — no tabs, no candidate pipeline.
//
// Every complaint about the old Excel is a design constraint here:
//   - people changed the format        -> the structure is fixed; only values can be typed
//   - name/designation/department wrong -> those come from HR's own list and are read-only
//   - rows and columns missed           -> nothing submits until every score is filled
//   - scores that don't add up          -> each box is capped at that point's weightage, and the
//                                          KRA weightages must total 100 before Submit unlocks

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

const scoreInput = { ...input, width: 92, textAlign: "center", fontVariantNumeric: "tabular-nums" };

function ReadOnlyField({ labelText, value }) {
  return (
    <div>
      <span style={label}>{labelText}</span>
      <div
        style={{
          fontSize: 14,
          fontWeight: 500,
          padding: "9px 12px",
          borderRadius: "var(--radius-md)",
          background: "var(--surface-raised)",
          color: "var(--ink)",
        }}
      >
        {value || "—"}
      </div>
    </div>
  );
}

function AutoTextarea({ value, onChange, placeholder, disabled, minRows = 2, maxLength }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      value={value || ""}
      onChange={onChange}
      placeholder={placeholder}
      disabled={disabled}
      rows={minRows}
      maxLength={maxLength}
      style={{ ...input, resize: "none", lineHeight: 1.55, overflow: "hidden" }}
    />
  );
}

// One score box. Capped at `max` on the way in rather than validated on submit, so the person
// never gets to the end of the form and is told a number they typed ten minutes ago is wrong.
function ScoreBox({ value, max, onChange, disabled }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        value={value === null || value === undefined ? "" : value}
        disabled={disabled}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") return onChange(null);
          const n = Number(raw);
          if (Number.isNaN(n)) return;
          onChange(Math.max(0, Math.min(max, n)));
        }}
        style={scoreInput}
      />
      <span style={{ fontSize: 13, color: "var(--faint)", whiteSpace: "nowrap" }}>/ {max}</span>
    </div>
  );
}

export default function AppraisalForm({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [sections, setSections] = useState({});
  const [extraInitiatives, setExtraInitiatives] = useState("");
  const [managerOverallRemarks, setManagerOverallRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitProblems, setSubmitProblems] = useState([]);

  const isManagerReview = data?.as === "manager";
  const locked =
    !data ||
    (isManagerReview ? data.status !== "submitted" : data.status !== "pending");

  useEffect(() => {
    let cancelled = false;
    api
      .getAppraisalForm(token)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setSections(d.sections || {});
        setExtraInitiatives(d.extraInitiatives || "");
        setManagerOverallRemarks(d.managerOverallRemarks || "");
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Autosave the draft a couple of seconds after typing stops. Losing half a filled appraisal to
  // a closed tab is the fastest way to make people go back to emailing the spreadsheet.
  const dirtyRef = useRef(false);
  useEffect(() => {
    if (!data || locked || !dirtyRef.current) return;
    const timer = setTimeout(async () => {
      setSaving(true);
      try {
        const res = await api.saveAppraisalDraft(token, { sections, extraInitiatives, managerOverallRemarks });
        setSavedAt(res.savedAt);
      } catch (e) {
        // A failed draft save is not worth interrupting someone mid-sentence over - Submit does
        // its own save and surfaces any real problem there. The exception is 409: the appraisal
        // was submitted (another tab, another device), so typing here is going nowhere.
        if (e.status === 409) setSubmitError(e.message);
      } finally {
        setSaving(false);
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [sections, extraInitiatives, managerOverallRemarks, data, locked, token]);

  const touch = useCallback(() => {
    dirtyRef.current = true;
  }, []);

  // Closing the tab inside the autosave's 1.5 s wait would otherwise lose the last few words, and
  // the server only writes drafts to the Sheet every 15 s. On the way out, send everything once
  // more and ask for it to be written now.
  const latestRef = useRef({});
  latestRef.current = { sections, extraInitiatives, managerOverallRemarks, locked, data };
  useEffect(() => {
    const flush = () => {
      const { sections: sec, extraInitiatives: extra, managerOverallRemarks: mor, locked: lk, data: d } = latestRef.current;
      if (!d || lk || !dirtyRef.current) return;
      api.flushAppraisalDraft(token, { sections: sec, extraInitiatives: extra, managerOverallRemarks: mor });
    };
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, [token]);

  const kra = sections.kra || [];
  const scoreKey = isManagerReview ? "managerScore" : "selfScore";
  const remarksKey = isManagerReview ? "managerRemarks" : "selfRemarks";

  const kraWeightTotal = useMemo(
    () => kra.reduce((sum, r) => sum + (Number(r.weightage) || 0), 0),
    [kra]
  );

  const setKra = (rows) => {
    touch();
    setSections((s) => ({ ...s, kra: rows }));
  };

  const limits = data?.limits || {};

  // Is every weightage still the automatic even split? Then adding or removing a KRA re-splits
  // the 100 for them. Once someone has set their own weightages they are never overwritten: a new
  // KRA gets whatever is left of the 100 (or 0), and removing one leaves the rest alone.
  const isEvenSplit = (rows) => {
    if (!rows.length) return true;
    const even = Math.floor(100 / rows.length);
    const remainder = 100 - even * rows.length;
    return rows.every((r, i) => Number(r.weightage) === even + (i === 0 ? remainder : 0));
  };
  const evenSplit = (rows) => {
    const even = Math.floor(100 / rows.length);
    const remainder = 100 - even * rows.length;
    return rows.map((r, i) => clampScores({ ...r, weightage: even + (i === 0 ? remainder : 0) }));
  };
  // A score can never be above its KRA's weightage - lowering the weightage lowers the score with it.
  const clampScores = (r) => {
    const max = Number(r.weightage) || 0;
    const clamp = (v) => (typeof v === "number" ? Math.min(v, max) : v);
    return { ...r, selfScore: clamp(r.selfScore), managerScore: clamp(r.managerScore) };
  };

  const addKra = () => {
    const wasEven = isEvenSplit(kra);
    const rows = [
      ...kra,
      {
        rowId: `kra-${Math.random().toString(36).slice(2, 10)}`,
        title: "",
        whatIDid: "",
        weightage: 0,
        selfScore: null,
        selfRemarks: "",
        managerScore: null,
        managerRemarks: "",
      },
    ];
    if (wasEven) return setKra(evenSplit(rows));
    const left = Math.max(0, 100 - kraWeightTotal);
    setKra(rows.map((r, i) => (i === rows.length - 1 ? { ...r, weightage: left } : r)));
  };

  const removeKra = (rowId) => {
    const row = kra.find((r) => r.rowId === rowId);
    const hasContent = row && ((row.title || "").trim() || (row.whatIDid || "").trim());
    if (hasContent && !window.confirm(`Remove the KRA "${row.title || "untitled"}" and what you wrote for it?`)) return;
    const wasEven = isEvenSplit(kra);
    const rows = kra.filter((r) => r.rowId !== rowId);
    if (!rows.length) return setKra(rows);
    setKra(wasEven ? evenSplit(rows) : rows);
  };

  const updateKra = (rowId, patch) =>
    setKra(kra.map((r) => (r.rowId === rowId ? ("weightage" in patch ? clampScores({ ...r, ...patch }) : { ...r, ...patch }) : r)));

  const updatePoint = (formId, pointId, patch) => {
    touch();
    setSections((s) => ({
      ...s,
      [formId]: (s[formId] || []).map((r) => (r.pointId === pointId ? { ...r, ...patch } : r)),
    }));
  };

  const sectionScore = (rows) => {
    const scored = (rows || []).filter((r) => typeof r[scoreKey] === "number");
    if (!scored.length) return null;
    return Math.round(scored.reduce((sum, r) => sum + r[scoreKey], 0) * 100) / 100;
  };

  const submit = async () => {
    setSubmitError("");
    setSubmitProblems([]);
    const question = isManagerReview
      ? "Submit your review? HR will see it straight away, and you won't be able to change it."
      : "Submit your appraisal? You won't be able to change it after this - only HR can send it back to you.";
    if (!window.confirm(question)) return;
    setSubmitting(true);
    try {
      const updated = await api.submitAppraisal(token, { sections, extraInitiatives, managerOverallRemarks });
      dirtyRef.current = false;
      setData(updated);
      setSections(updated.sections || {});
    } catch (e) {
      setSubmitError(e.message);
      setSubmitProblems(e.details || []);
    } finally {
      setSubmitting(false);
    }
  };

  if (error) {
    return (
      <div style={{ maxWidth: 560, margin: "80px auto", padding: "0 24px" }}>
        <div style={{ ...card, borderColor: "var(--rust)" }}>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>This link didn't work</div>
          <div style={{ fontSize: 13.5, color: "var(--muted)", lineHeight: 1.6 }}>{error}</div>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div style={{ maxWidth: 560, margin: "80px auto", padding: "0 24px", color: "var(--faint)" }}>Loading your form…</div>;
  }

  const done = isManagerReview ? data.status === "reviewed" : data.status !== "pending";
  const waitingOnEmployee = isManagerReview && data.status === "pending";

  return (
    <div style={{ maxWidth: 900, margin: "0 auto", padding: "32px 24px 120px" }}>
      <div className="fade-in" style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.01em" }}>
          {isManagerReview ? "Reporting Head Review" : "Annual Appraisal"}
        </div>
        <div style={{ fontSize: 13.5, color: "var(--muted)", marginTop: 4 }}>
          {isManagerReview
            ? `Rate ${data.employeeName}'s appraisal for ${data.cycle}.`
            : `Your self appraisal for ${data.cycle}. Your details below are set by HR — you only fill the scores and what you did.`}
        </div>
      </div>

      {done && (
        <div
          style={{
            ...card,
            background: "var(--success-soft)",
            borderColor: "var(--success)",
            color: "var(--success)",
            fontSize: 14,
            fontWeight: 500,
            padding: "14px 18px",
          }}
        >
          {isManagerReview
            ? "Review submitted. Thank you — HR can see it now."
            : "Submitted. Thank you — your reporting head will review it next."}
        </div>
      )}

      {waitingOnEmployee && (
        <div style={{ ...card, background: "var(--amber-soft)", borderColor: "var(--amber)", color: "var(--amber)", fontSize: 14, padding: "14px 18px" }}>
          {data.employeeName} hasn't submitted their appraisal yet. You'll be able to rate it once they do.
        </div>
      )}

      <div style={card}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
          <ReadOnlyField labelText="Employee" value={data.employeeName} />
          <ReadOnlyField labelText="Employee code" value={data.employeeCode} />
          <ReadOnlyField labelText="Designation" value={data.designation} />
          <ReadOnlyField labelText="Department" value={data.department} />
          <ReadOnlyField labelText="Reporting head" value={data.reportingHead} />
          <ReadOnlyField labelText="Review period" value={data.cycle} />
        </div>
      </div>

      {/* ---------------------------------------------------------------- KRA */}
      <div style={card}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 6 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Key Result Areas (KRA)</div>
          <div style={{ fontSize: 13, color: "var(--faint)", fontVariantNumeric: "tabular-nums" }}>
            Score: {sectionScore(kra) ?? "—"} / 100
          </div>
        </div>
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.6, marginBottom: 16 }}>
          {isManagerReview
            ? "These are the KRAs the employee set for themselves, with what they did against each. Give your own score for each one."
            : "Add your own KRAs for this year. For each, write what you actually did against it and score yourself. The weightages must add up to 100 — they're split evenly for you, change them if some KRAs mattered more."}
        </div>

        {kra.length === 0 && (
          <div style={{ fontSize: 13, color: "var(--faint)", padding: "12px 0" }}>
            {isManagerReview ? "The employee added no KRAs." : "No KRAs added yet."}
          </div>
        )}

        {kra.map((row, i) => (
          <div
            key={row.rowId}
            style={{
              border: "1px solid var(--border-soft)",
              borderRadius: "var(--radius-md)",
              padding: 16,
              marginBottom: 12,
              background: "var(--surface-raised)",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--faint)", paddingTop: 10, width: 22 }}>{i + 1}.</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <span style={label}>KRA</span>
                <input
                  value={row.title || ""}
                  disabled={isManagerReview || locked}
                  placeholder="e.g. Recruitment & onboarding"
                  maxLength={limits.kraTitle}
                  onChange={(e) => updateKra(row.rowId, { title: e.target.value })}
                  style={input}
                />
              </div>
              <div>
                <span style={label}>Weightage</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={row.weightage ?? 0}
                  disabled={isManagerReview || locked}
                  onChange={(e) => updateKra(row.rowId, { weightage: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                  style={scoreInput}
                />
              </div>
              {!isManagerReview && !locked && (
                <button
                  onClick={() => removeKra(row.rowId)}
                  title="Remove this KRA"
                  style={{
                    marginTop: 22,
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    color: "var(--faint)",
                    fontSize: 18,
                    lineHeight: 1,
                    padding: 6,
                  }}
                >
                  ×
                </button>
              )}
            </div>

            <div style={{ marginLeft: 34, marginBottom: 10 }}>
              <span style={label}>
                What you did against this KRA{!isManagerReview && <span style={{ color: "var(--rust)", marginLeft: 3 }}>*</span>}
              </span>
              <AutoTextarea
                value={row.whatIDid}
                disabled={isManagerReview || locked}
                placeholder="The actual work, with numbers where you have them."
                maxLength={limits.whatIDid}
                onChange={(e) => updateKra(row.rowId, { whatIDid: e.target.value })}
              />
            </div>

            <div style={{ marginLeft: 34, display: "flex", alignItems: "flex-end", gap: 14, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <span style={label}>{isManagerReview ? "Your remarks" : "Your remarks (optional)"}</span>
                <AutoTextarea
                  value={row[remarksKey]}
                  disabled={locked}
                  minRows={1}
                  maxLength={limits.kraRemarks}
                  onChange={(e) => updateKra(row.rowId, { [remarksKey]: e.target.value })}
                />
              </div>
              <div>
                <span style={label}>{isManagerReview ? "Your score" : "Self score"}</span>
                <ScoreBox
                  value={row[scoreKey]}
                  max={Number(row.weightage) || 0}
                  disabled={locked}
                  onChange={(v) => updateKra(row.rowId, { [scoreKey]: v })}
                />
              </div>
            </div>

            {isManagerReview && (
              <div style={{ marginLeft: 34, marginTop: 10, fontSize: 12.5, color: "var(--faint)" }}>
                Employee scored themselves {row.selfScore ?? "—"} / {row.weightage}
                {row.selfRemarks ? ` · "${row.selfRemarks}"` : ""}
              </div>
            )}
          </div>
        ))}

        {!isManagerReview && !locked && (
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <button
              onClick={addKra}
              disabled={limits.maxKras && kra.length >= limits.maxKras}
              title={limits.maxKras && kra.length >= limits.maxKras ? `At most ${limits.maxKras} KRAs` : undefined}
              style={{
                background: "var(--accent)",
                color: "#fff",
                border: "none",
                borderRadius: "var(--radius-pill)",
                padding: "8px 18px",
                fontSize: 13.5,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              + Add a KRA
            </button>
            {kra.length > 0 && (
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: Math.abs(kraWeightTotal - 100) < 0.01 ? "var(--success)" : "var(--rust)",
                }}
              >
                Weightage total: {Math.round(kraWeightTotal * 100) / 100} / 100
                {Math.abs(kraWeightTotal - 100) < 0.01 ? " ✓" : " — must be exactly 100"}
              </span>
            )}
          </div>
        )}
      </div>

      {/* ------------------------------------------------------- Form A / B */}
      {data.forms.map((form) => {
        const rows = sections[form.id] || [];
        return (
          <div key={form.id} style={card}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>{form.title}</div>
              <div style={{ fontSize: 13, color: "var(--faint)", fontVariantNumeric: "tabular-nums" }}>
                Score: {sectionScore(rows) ?? "—"} / 100
              </div>
            </div>

            {form.points.map((point, i) => {
              const row = rows.find((r) => r.pointId === point.id) || {};
              return (
                <div
                  key={point.id}
                  style={{
                    borderTop: i === 0 ? "none" : "1px solid var(--border-soft)",
                    paddingTop: i === 0 ? 0 : 16,
                    marginBottom: 16,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14.5, fontWeight: 600, marginBottom: 4 }}>
                        {i + 1}. {point.title}
                      </div>
                      <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.6 }}>{point.description}</div>
                    </div>
                    <div>
                      <span style={label}>{isManagerReview ? "Your score" : "Self score"}</span>
                      <ScoreBox
                        value={row[scoreKey] ?? null}
                        max={point.weightage}
                        disabled={locked}
                        onChange={(v) => updatePoint(form.id, point.id, { [scoreKey]: v })}
                      />
                    </div>
                  </div>

                  <div style={{ marginTop: 10 }}>
                    <span style={label}>{isManagerReview ? "Your remarks" : "Your remarks"}</span>
                    <AutoTextarea
                      value={row[remarksKey]}
                      disabled={locked}
                      placeholder={isManagerReview ? "" : "What you did, in a line or two."}
                      maxLength={limits.pointRemarks}
                      onChange={(e) => updatePoint(form.id, point.id, { [remarksKey]: e.target.value })}
                    />
                  </div>

                  {isManagerReview && (
                    <div style={{ marginTop: 8, fontSize: 12.5, color: "var(--faint)" }}>
                      Employee scored themselves {row.selfScore ?? "—"} / {point.weightage}
                      {row.selfRemarks ? ` · "${row.selfRemarks}"` : ""}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}

      {/* ------------------------------------------------- Extra initiatives */}
      <div style={card}>
        <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>
          Anything extra you did, beyond your KRAs
        </div>
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.6, marginBottom: 12 }}>
          {isManagerReview
            ? "What the employee wrote here. Not scored."
            : "Work, ideas or help that doesn't fit any KRA above. Optional, but this is where the things nobody asked you to do get counted."}
        </div>
        {isManagerReview ? (
          <div style={{ fontSize: 13.5, lineHeight: 1.6, whiteSpace: "pre-wrap", color: data.extraInitiatives ? "var(--ink)" : "var(--faint)" }}>
            {data.extraInitiatives || "(nothing added)"}
          </div>
        ) : (
          <AutoTextarea
            value={extraInitiatives}
            disabled={locked}
            minRows={3}
            maxLength={limits.extraInitiatives}
            onChange={(e) => {
              touch();
              setExtraInitiatives(e.target.value);
            }}
          />
        )}
      </div>

      {isManagerReview && (
        <div style={card}>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>Your overall remarks</div>
          <AutoTextarea
            value={managerOverallRemarks}
            disabled={locked}
            minRows={3}
            placeholder="Overall view of this person's year."
            maxLength={limits.managerOverallRemarks}
            onChange={(e) => {
              touch();
              setManagerOverallRemarks(e.target.value);
            }}
          />
        </div>
      )}

      {!locked && (
        <div
          style={{
            position: "sticky",
            bottom: 0,
            display: "flex",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
            background: "var(--bg)",
            borderTop: "1px solid var(--border)",
            padding: "16px 0",
          }}
        >
          <button
            onClick={submit}
            disabled={submitting}
            style={{
              background: "var(--accent)",
              color: "#fff",
              border: "none",
              borderRadius: "var(--radius-pill)",
              padding: "11px 28px",
              fontSize: 14,
              fontWeight: 600,
              cursor: submitting ? "default" : "pointer",
              opacity: submitting ? 0.7 : 1,
            }}
          >
            {submitting ? "Submitting…" : isManagerReview ? "Submit review" : "Submit appraisal"}
          </button>
          <span style={{ fontSize: 12.5, color: "var(--faint)" }}>
            {saving ? "Saving…" : savedAt ? "Draft saved" : "Your answers save as you type"}
          </span>
          {submitError && (
            <div style={{ fontSize: 13, color: "var(--rust)", flexBasis: "100%" }}>
              {submitError}
              {submitProblems.length > 1 && (
                <ul style={{ margin: "6px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>
                  {submitProblems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <span style={{ fontSize: 12.5, color: "var(--faint)", flexBasis: "100%" }}>
            Once you submit, this can't be edited - check your scores first. If something needs changing
            afterwards, HR can send it back to you.
          </span>
        </div>
      )}
    </div>
  );
}
