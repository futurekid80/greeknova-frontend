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

const CARD_W = 1080;
const CARD_H = 1080;
const BRAND = "linear-gradient(135deg,#34d399,#0891b2)";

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

const Panel = ({ title, color, children, style }) => (
  <div style={{ background: "linear-gradient(180deg,#171a24,#12141c)", border: `1px solid ${C.border}`, borderRadius: 22, padding: "22px 28px", ...style }}>
    <div style={{ color, fontSize: 16, fontWeight: 800, letterSpacing: 2, textTransform: "uppercase", marginBottom: 12 }}>{title}</div>
    {children}
  </div>
);
const LSBar = ({ longPct }) => (
  <div style={{ flex: 1, minWidth: 0 }}>
    <div style={{ display: "flex", height: 26, borderRadius: 13, overflow: "hidden", background: C.down }}>
      <div style={{ width: `${longPct}%`, background: C.up }} />
    </div>
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 19, fontWeight: 700, marginTop: 8 }}>
      <span style={{ color: C.up }}>Long {longPct}%</span>
      <span style={{ color: C.down }}>Short {(100 - longPct).toFixed(1)}%</span>
    </div>
  </div>
);
const CashTile = ({ label, net, net5 }) => (
  <div style={{ flex: 1, background: "#0f1219", border: `1px solid ${C.border}`, borderRadius: 16, padding: "16px 20px" }}>
    <div style={{ fontSize: 18, color: C.muted, fontWeight: 700, letterSpacing: 1 }}>{label}</div>
    <div style={{ fontSize: 17, color: net >= 0 ? C.up : C.down, fontWeight: 700, marginTop: 4 }}>{net >= 0 ? "Net bought" : "Net sold"}</div>
    <div style={{ fontSize: 38, fontWeight: 800, color: net >= 0 ? C.up : C.down, lineHeight: 1.15 }}>{cr(net)}</div>
    <div style={{ fontSize: 16, color: C.muted, marginTop: 8 }}>5 sessions: <span style={{ color: net5 >= 0 ? C.up : C.down, fontWeight: 700 }}>{net5 >= 0 ? "+" : "−"}{cr(net5)}</span></div>
  </div>
);
const Logo = ({ size = 56 }) => (
  <div style={{ width: size, height: size, borderRadius: size * 0.26, background: BRAND, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 900, fontSize: size * 0.42, letterSpacing: -1, boxShadow: "0 6px 24px rgba(52,211,153,0.35)" }}>GN</div>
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
          @page { size: 1080px 1080px; margin: 0; }
        }
      `}</style>
      <Navbar />
      <div style={{ background: C.bg, minHeight: "100vh", color: C.text, fontFamily: "'Inter', sans-serif" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", padding: "20px 16px 40px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>📸 Daily Snapshot</h1>
            <span style={{ color: C.muted, fontSize: 12 }}>Square card for WhatsApp / Telegram / X · positioning facts only</span>
            <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button style={btn} onClick={download} disabled={!story || busy}>{busy ? "Creating…" : "⬇ Download image"}</button>
              <button style={btn} onClick={copyText} disabled={!story}>{copied ? "✓ Copied" : "📋 Copy caption"}</button>
              <button style={btn} onClick={() => window.print()} disabled={!story}>🖨 Print</button>
            </div>
          </div>

          {error && <div style={{ color: C.down, fontSize: 14 }}>Error: {error}</div>}
          {!story && !error && <div style={{ color: C.muted, fontSize: 14 }}>Loading…</div>}

          {story && (
            <div style={{ width: CARD_W * scale, height: CARD_H * scale, margin: "0 auto" }}>
              <div style={{ width: CARD_W, height: CARD_H, transform: `scale(${scale})`, transformOrigin: "top left" }}>
                <div id="gn-snapshot-print" ref={cardRef} style={{
                  width: CARD_W, height: CARD_H, boxSizing: "border-box", padding: "40px 48px 32px", position: "relative", overflow: "hidden",
                  background: "radial-gradient(900px 500px at 85% -10%, rgba(52,211,153,0.16), transparent 60%), radial-gradient(700px 500px at -10% 105%, rgba(8,145,178,0.16), transparent 60%), #07070e",
                  display: "flex", flexDirection: "column", gap: 20, fontFamily: "'Inter', sans-serif", color: C.text,
                }}>
                  {/* Brand header */}
                  <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                    <Logo />
                    <div>
                      <div style={{ fontSize: 32, fontWeight: 900, letterSpacing: -0.5, lineHeight: 1 }}>GreekNova</div>
                      <div style={{ fontSize: 15, color: C.muted, marginTop: 5, letterSpacing: 1.5, textTransform: "uppercase" }}>NSE F&amp;O Analytics</div>
                    </div>
                    <div style={{ marginLeft: "auto", textAlign: "right" }}>
                      <div style={{ fontSize: 15, color: C.muted, letterSpacing: 2, textTransform: "uppercase" }}>Daily Snapshot</div>
                      <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{fmtDateLong(story.t.date)}</div>
                    </div>
                  </div>
                  <div style={{ height: 3, borderRadius: 2, background: BRAND }} />

                  {/* Headline */}
                  <div style={{ fontSize: 38, fontWeight: 800, lineHeight: 1.2, letterSpacing: -0.5 }}>
                    FIIs are <span style={{ color: story.t.fii_fut_idx_net < 0 ? C.down : C.up }}>{story.futStance.replace("net ", "net ")}</span> in index futures
                    {story.cashT && <> and <span style={{ color: story.cashT.fii_net >= 0 ? C.up : C.down }}>{buySell(story.cashT.fii_net)} {cr(story.cashT.fii_net)}</span> in cash</>}
                  </div>

                  {/* FII futures */}
                  <Panel title="FII · Index futures" color={C.fii}>
                    <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
                      <div style={{ flexShrink: 0 }}>
                        <div style={{ fontSize: 50, fontWeight: 900, color: story.t.fii_fut_idx_net < 0 ? C.down : C.up, lineHeight: 1 }}>{story.futStance.toUpperCase()}</div>
                        <div style={{ fontSize: 22, color: C.muted, marginTop: 8 }}>{lakh(story.t.fii_fut_idx_net)} contracts</div>
                      </div>
                      <LSBar longPct={story.pctNow} />
                    </div>
                    <div style={{ fontSize: 19, color: C.muted, marginTop: 12 }}>
                      {story.futMove ? `vs yesterday: ${story.futMove}` : "Unchanged vs yesterday"}{story.pctPrev !== null ? ` · yesterday ${story.pctPrev}% long` : ""}
                    </div>
                  </Panel>

                  {/* Clients */}
                  <Panel title="Clients · Index futures" color={C.client}>
                    <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
                      <div style={{ fontSize: 40, fontWeight: 900, color: story.t.client_idx_net < 0 ? C.down : C.up, lineHeight: 1 }}>{story.clientStance.toUpperCase()}</div>
                      <div style={{ fontSize: 22, color: C.muted }}>{lakh(story.t.client_idx_net)} contracts</div>
                      <div style={{ marginLeft: "auto", fontSize: 18, fontWeight: 700, padding: "8px 16px", borderRadius: 999, border: `1px solid ${story.sameSide ? C.up : C.fii}`, color: story.sameSide ? C.up : C.fii }}>
                        {story.sameSide ? "Same side as FII" : "Opposite side to FII"}
                      </div>
                    </div>
                  </Panel>

                  {/* Cash */}
                  <Panel title={`Cash market · ₹ crore${story.cashT ? " · " + fmtDateLong(story.cashT.date) : ""}`} color={C.dii} style={{ flex: 1, display: "flex", flexDirection: "column" }}>
                    {story.cashT ? (
                      <div style={{ display: "flex", gap: 16, flex: 1 }}>
                        <CashTile label="FII" net={story.cashT.fii_net} net5={cash.fii_net_5d} />
                        <CashTile label="DII" net={story.cashT.dii_net} net5={cash.dii_net_5d} />
                      </div>
                    ) : <div style={{ fontSize: 20, color: C.muted }}>Cash figures not published yet</div>}
                  </Panel>

                  {/* Footer */}
                  <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                    <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.45, flex: 1 }}>
                      Source: NSE participant-wise OI and FII/DII cash data. For education only. GreekNova is not SEBI registered and this is not investment advice.
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, background: BRAND, borderRadius: 999, padding: "10px 22px", color: "#04120d", fontWeight: 900, fontSize: 20 }}>
                      greeknova.com
                    </div>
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
