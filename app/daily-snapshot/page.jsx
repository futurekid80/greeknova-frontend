"use client";
import { useState, useEffect, useRef } from "react";
import Navbar from "@/components/Navbar";
import { toPng } from "html-to-image";

// Dec 2 2026: one shareable card per day (FII index futures, Client positioning, FII/DII cash).
// Plain-fact wording only -- describes positioning, never suggests a trade.
const API_BASE = "https://api.greeknova.com";

const C = {
  bg: "#0f1117", card: "#1a1d27", border: "#2a2d3a", muted: "#8b90a0", text: "#e2e8f0",
  fii: "#f59e0b", client: "#60a5fa", dii: "#34d399", up: "#22c55e", down: "#ef4444",
};

const CARD_W = 1200;
const CARD_H = 675;

function fmtDateLong(d) {
  if (!d) return "";
  return new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}
function lakh(n) {
  const a = Math.abs(n);
  if (a >= 100000) return `${(a / 100000).toFixed(2)} lakh`;
  if (a >= 1000) return `${(a / 1000).toFixed(1)}K`;
  return `${a}`;
}
function cr(n) {
  if (n === null || n === undefined) return "—";
  return `₹${Math.abs(Math.round(n)).toLocaleString("en-IN")} Cr`;
}
function buySell(n) { return n >= 0 ? "net bought" : "net sold"; }

function buildStory(summary, cash) {
  const t = summary[0];
  const y = summary[1];
  if (!t) return null;
  const futStance = t.fii_fut_idx_net < 0 ? "net SHORT" : "net LONG";
  let futMove = "";
  if (y) {
    const d = t.fii_fut_idx_net - y.fii_fut_idx_net;
    if (d !== 0) {
      futMove = t.fii_fut_idx_net < 0
        ? (d < 0 ? `added to their shorts (${lakh(d)} contracts)` : `reduced their shorts (${lakh(d)} contracts)`)
        : (d > 0 ? `added to their longs (${lakh(d)} contracts)` : `reduced their longs (${lakh(d)} contracts)`);
    }
  }
  const pctNow = t.fii_fut_idx_long_pct;
  const pctPrev = y ? y.fii_fut_idx_long_pct : null;
  const clientStance = t.client_idx_net < 0 ? "net SHORT" : "net LONG";
  const sameSide = !t.fii_client_opposite;

  const cashT = cash && cash.rows && cash.rows[0] ? cash.rows[0] : null;
  const headline = `FIIs are ${futStance} in index futures` + (cashT ? ` and ${buySell(cashT.fii_net)} ${cr(cashT.fii_net)} in cash` : "");

  const lines = [
    `GreekNova daily snapshot · ${fmtDateLong(t.date)}`,
    headline + ".",
    `FII index futures: ${futStance} ${lakh(t.fii_fut_idx_net)} contracts, ${pctNow}% of positions long` +
      (pctPrev !== null ? ` (yesterday ${pctPrev}%)` : "") + (futMove ? `; ${futMove} vs yesterday.` : "."),
    `Clients: ${clientStance} ${lakh(t.client_idx_net)} contracts, ${sameSide ? "same side as FII" : "opposite side to FII"}.`,
  ];
  if (cashT) {
    lines.push(`Cash market (${fmtDateLong(cashT.date)}): FII ${buySell(cashT.fii_net)} ${cr(cashT.fii_net)}, DII ${buySell(cashT.dii_net)} ${cr(cashT.dii_net)}.`);
    lines.push(`Last 5 sessions: FII ${buySell(cash.fii_net_5d)} ${cr(cash.fii_net_5d)}, DII ${buySell(cash.dii_net_5d)} ${cr(cash.dii_net_5d)}.`);
  }
  lines.push("Educational only. Not SEBI registered. Not investment advice. greeknova.com");
  return { t, y, futStance, futMove, pctNow, pctPrev, clientStance, sameSide, cashT, headline, caption: lines.join("\n") };
}

function Block({ title, color, children }) {
  return (
    <div style={{ flex: 1, background: C.card, border: `1px solid ${C.border}`, borderRadius: 14, padding: "24px 26px", display: "flex", flexDirection: "column", justifyContent: "center", gap: 14, minWidth: 0 }}>
      <div style={{ color, fontSize: 15, fontWeight: 700, letterSpacing: 1.6, textTransform: "uppercase", marginBottom: 4 }}>{title}</div>
      {children}
    </div>
  );
}
const LSBar = ({ longPct }) => (
  <div>
    <div style={{ display: "flex", height: 22, borderRadius: 11, overflow: "hidden", background: C.down }}>
      <div style={{ width: `${longPct}%`, background: C.up }} />
    </div>
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 16, color: C.muted, marginTop: 6 }}>
      <span style={{ color: C.up }}>Long {longPct}%</span>
      <span style={{ color: C.down }}>Short {(100 - longPct).toFixed(1)}%</span>
    </div>
  </div>
);
const Big = ({ children, color }) => (
  <div style={{ fontSize: 54, fontWeight: 800, color: color || C.text, lineHeight: 1.1 }}>{children}</div>
);
const Sub = ({ children }) => (
  <div style={{ fontSize: 21, color: C.muted, lineHeight: 1.4 }}>{children}</div>
);

export default function DailySnapshot() {
  const [flow, setFlow] = useState(null);
  const [cash, setCash] = useState(null);
  const [error, setError] = useState(null);
  const [scale, setScale] = useState(1);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const cardRef = useRef(null);

  useEffect(() => {
    fetch(`${API_BASE}/participant-flow`)
      .then(r => r.json())
      .then(d => {
        if (d && d.error) { setError(d.error); return; }
        if (!d || !Array.isArray(d.summary) || !d.summary.length) { setError("No participant data yet"); return; }
        setFlow(d);
      })
      .catch(e => setError(e.message));
    fetch(`${API_BASE}/participant-flow/cash?days=20`)
      .then(r => r.json())
      .then(d => { if (d && Array.isArray(d.rows) && d.rows.length) setCash(d); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    function fit() { setScale(Math.min(1, (window.innerWidth - 32) / CARD_W)); }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const story = flow ? buildStory(flow.summary, cash) : null;

  async function download() {
    if (!cardRef.current) return;
    setBusy(true);
    try {
      const url = await toPng(cardRef.current, { pixelRatio: 2, cacheBust: true, backgroundColor: C.bg, width: CARD_W, height: CARD_H, style: { transform: "none" } });
      const a = document.createElement("a");
      a.href = url;
      a.download = `greeknova-daily-snapshot-${story?.t?.date || "today"}.png`;
      a.click();
    } catch (e) {
      alert("Could not create the image. Try the Print button and choose Save as PDF.");
    }
    setBusy(false);
  }

  async function copyText() {
    if (!story) return;
    try {
      await navigator.clipboard.writeText(story.caption);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      window.prompt("Copy this text:", story.caption);
    }
  }

  const btn = { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer" };

  return (
    <>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #gn-snapshot-print, #gn-snapshot-print * { visibility: visible !important; }
          #gn-snapshot-print { position: absolute; left: 0; top: 0; transform: none !important; }
          @page { size: 1200px 675px; margin: 0; }
        }
      `}</style>
      <Navbar />
      <div style={{ background: C.bg, minHeight: "100vh", color: C.text, fontFamily: "'Inter', sans-serif" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", padding: "20px 16px 40px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>📸 Daily Snapshot</h1>
            <span style={{ color: C.muted, fontSize: 12 }}>One card for Twitter / Telegram · positioning facts only</span>
            <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button style={btn} onClick={download} disabled={!story || busy}>{busy ? "Creating…" : "⬇ Download image"}</button>
              <button style={btn} onClick={copyText} disabled={!story}>{copied ? "✓ Copied" : "📋 Copy caption"}</button>
              <button style={btn} onClick={() => window.print()} disabled={!story}>🖨 Print</button>
            </div>
          </div>

          {error && <div style={{ color: C.down, fontSize: 14 }}>Error: {error}</div>}
          {!story && !error && <div style={{ color: C.muted, fontSize: 14 }}>Loading…</div>}

          {story && (
            <div style={{ width: CARD_W * scale, height: CARD_H * scale }}>
              <div style={{ width: CARD_W, height: CARD_H, transform: `scale(${scale})`, transformOrigin: "top left" }}>
                <div id="gn-snapshot-print" ref={cardRef} style={{
                  width: CARD_W, height: CARD_H, background: "#0b0d13", border: `2px solid ${C.fii}`, borderRadius: 18, boxSizing: "border-box", padding: "30px 40px",
                  display: "flex", flexDirection: "column", gap: 18, fontFamily: "'Inter', sans-serif", color: C.text,
                }}>
                  {/* Header */}
                  <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
                    <div style={{ fontSize: 30, fontWeight: 800 }}>GreekNova <span style={{ color: C.fii }}>Daily Snapshot</span></div>
                    <div style={{ marginLeft: "auto", fontSize: 18, color: C.muted }}>{fmtDateLong(story.t.date)}</div>
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 600, lineHeight: 1.3 }}>{story.headline}</div>

                  {/* Three blocks */}
                  <div style={{ display: "flex", gap: 16, flex: 1 }}>
                    <Block title="FII · Index futures" color={C.fii}>
                      <Big color={story.t.fii_fut_idx_net < 0 ? C.down : C.up}>{story.futStance}</Big>
                      <Sub>{lakh(story.t.fii_fut_idx_net)} contracts</Sub>
                      <LSBar longPct={story.pctNow} />
                      {story.pctPrev !== null && <Sub>Yesterday: {story.pctPrev}% long</Sub>}
                      {story.futMove && <Sub>vs yesterday: {story.futMove}</Sub>}
                    </Block>
                    <Block title="Clients · Index futures" color={C.client}>
                      <Big color={story.t.client_idx_net < 0 ? C.down : C.up}>{story.clientStance}</Big>
                      <Sub>{lakh(story.t.client_idx_net)} contracts</Sub>
                      <Sub>{story.sameSide ? "Same side as FII" : "Opposite side to FII"}</Sub>
                    </Block>
                    <Block title="Cash market · ₹ crore" color={C.dii}>
                      {story.cashT ? (
                        <>
                          <div style={{ fontSize: 26, fontWeight: 800, color: story.cashT.fii_net >= 0 ? C.up : C.down }}>
                            FII {buySell(story.cashT.fii_net)} {cr(story.cashT.fii_net)}
                          </div>
                          <div style={{ fontSize: 26, fontWeight: 800, color: story.cashT.dii_net >= 0 ? C.up : C.down }}>
                            DII {buySell(story.cashT.dii_net)} {cr(story.cashT.dii_net)}
                          </div>
                          <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
                            <Sub>Last 5 sessions</Sub>
                            <div style={{ fontSize: 21, color: cash.fii_net_5d >= 0 ? C.up : C.down }}>FII {buySell(cash.fii_net_5d)} {cr(cash.fii_net_5d)}</div>
                            <div style={{ fontSize: 21, color: cash.dii_net_5d >= 0 ? C.up : C.down }}>DII {buySell(cash.dii_net_5d)} {cr(cash.dii_net_5d)}</div>
                          </div>
                          {story.cashT.date !== story.t.date && <Sub>Cash figures as of {fmtDateLong(story.cashT.date)}</Sub>}
                        </>
                      ) : (
                        <Sub>Cash figures not published yet</Sub>
                      )}
                    </Block>
                  </div>

                  {/* Footer */}
                  <div style={{ display: "flex", alignItems: "center", gap: 12, color: C.muted, fontSize: 13 }}>
                    <span>Source: NSE participant-wise OI and provisional FII/DII cash data. Educational only · Not SEBI registered · Not investment advice.</span>
                    <span style={{ marginLeft: "auto", color: C.text, fontWeight: 700, fontSize: 15 }}>greeknova.com</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {story && (
            <div style={{ marginTop: 18, background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 18px" }}>
              <div style={{ fontSize: 12, color: C.muted, marginBottom: 6 }}>Caption (same facts, plain text)</div>
              <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.5, fontFamily: "inherit" }}>{story.caption}</pre>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
