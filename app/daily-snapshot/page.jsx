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
const CARD_H = 1350;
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
  lines.push("More at https://greeknova.com\nEducational only. Not SEBI registered. Not investment advice.");
  return { t, y, futStance, futMove, pctNow, pctPrev, clientStance, sameSide, cashT, headline, caption: lines.join("\n") };
}

const Panel = ({ title, color, children, style }) => (
  <div style={{ background: "linear-gradient(180deg,#181b26,#11131a)", border: `1px solid ${C.border}`, borderRadius: 28, padding: "26px 34px", display: "flex", flexDirection: "column", ...style }}>
    <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
      <span style={{ width: 12, height: 12, borderRadius: 6, background: color }} />
      <span style={{ color, fontSize: 24, fontWeight: 800, letterSpacing: 2, textTransform: "uppercase" }}>{title}</span>
    </div>
    {children}
  </div>
);

// Semicircle gauge: needle points from SHORT (left) to LONG (right)
const Gauge = ({ longPct }) => {
  const th = (180 - Math.max(0, Math.min(100, longPct)) * 1.8) * Math.PI / 180;
  const nx = 150 + 100 * Math.cos(th), ny = 150 - 100 * Math.sin(th);
  return (
    <div style={{ width: 420, flexShrink: 0, textAlign: "center" }}>
      <svg viewBox="0 0 300 172" style={{ width: 420, height: 241, display: "block" }}>
        <defs>
          <linearGradient id="gnGauge" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#ef4444" /><stop offset="0.5" stopColor="#f59e0b" /><stop offset="1" stopColor="#22c55e" />
          </linearGradient>
        </defs>
        <path d="M 30 150 A 120 120 0 0 1 270 150" fill="none" stroke="#1f2330" strokeWidth="30" strokeLinecap="round" />
        <path d="M 30 150 A 120 120 0 0 1 270 150" fill="none" stroke="url(#gnGauge)" strokeWidth="26" strokeLinecap="round" />
        <line x1="150" y1="150" x2={nx} y2={ny} stroke="#fff" strokeWidth="7" strokeLinecap="round" />
        <circle cx="150" cy="150" r="14" fill="#fff" /><circle cx="150" cy="150" r="6" fill="#0b0d13" />
        <text x="30" y="170" textAnchor="middle" fill="#ef4444" fontSize="15" fontWeight="800">SHORT</text>
        <text x="270" y="170" textAnchor="middle" fill="#22c55e" fontSize="15" fontWeight="800">LONG</text>
      </svg>
    </div>
  );
};

const Chip = ({ up, children, size = 24 }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 10, padding: "8px 20px", borderRadius: 999, fontSize: size, fontWeight: 800, color: up ? C.up : C.down, background: up ? "rgba(34,197,94,0.14)" : "rgba(239,68,68,0.14)", border: `2px solid ${up ? "rgba(34,197,94,0.5)" : "rgba(239,68,68,0.5)"}` }}>
    <span style={{ fontSize: size * 0.8 }}>{up ? "▲" : "▼"}</span>{children}
  </span>
);

// Tug-of-war: FII vs Clients, scaled to the larger side
const Tug = ({ fii, client }) => {
  const m = Math.max(Math.abs(fii), Math.abs(client)) || 1;
  const fw = (Math.abs(fii) / m) * 100, cw = (Math.abs(client) / m) * 100;
  const fc = fii < 0 ? C.down : C.up, cc = client < 0 ? C.down : C.up;
  const bar = { height: 68, display: "flex", alignItems: "center", color: "#fff", fontWeight: 900, fontSize: 30, whiteSpace: "nowrap" };
  return (
    <div style={{ display: "flex", alignItems: "center", height: 80 }}>
      <div style={{ flex: 1, display: "flex", justifyContent: "flex-end" }}>
        <div style={{ ...bar, width: `${Math.max(fw, 40)}%`, background: `linear-gradient(270deg,${fc},${fc}66)`, borderRadius: "34px 0 0 34px", paddingLeft: 22 }}>
          {fii < 0 ? "▼" : "▲"}&nbsp;FII {lakh(fii)}
        </div>
      </div>
      <div style={{ width: 6, height: 80, background: "#fff", borderRadius: 3, margin: "0 6px" }} />
      <div style={{ flex: 1 }}>
        <div style={{ ...bar, width: `${Math.max(cw, 40)}%`, background: `linear-gradient(90deg,${cc},${cc}66)`, borderRadius: "0 34px 34px 0", justifyContent: "flex-end", paddingRight: 22 }}>
          Clients {lakh(client)}&nbsp;{client < 0 ? "▼" : "▲"}
        </div>
      </div>
    </div>
  );
};

// 5-day mini bars
const MiniBars = ({ rows, field }) => {
  const days = rows.slice(0, 5).reverse();
  const m = Math.max(...days.map(d => Math.abs(d[field])), 1);
  const bw = 48, gap = 20, W = days.length * bw + (days.length - 1) * gap;
  return (
    <svg viewBox={`0 0 ${W} 110`} style={{ width: "100%", height: "auto", display: "block" }}>
      <line x1="0" x2={W} y1="45" y2="45" stroke="#3a3e50" strokeWidth="1.5" />
      {days.map((d, i) => {
        const v = d[field], h = Math.max(4, (Math.abs(v) / m) * 42), x = i * (bw + gap);
        const dt = new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
        return (
          <g key={i}>
            <rect x={x} y={v >= 0 ? 45 - h : 45} width={bw} height={h} rx="6" fill={v >= 0 ? C.up : C.down} opacity={i === days.length - 1 ? 1 : 0.55} />
            <text x={x + bw / 2} y="104" textAnchor="middle" fill="#9aa0b4" fontSize="14" fontWeight="700">{dt.split(" ")[0]}</text>
          </g>
        );
      })}
    </svg>
  );
};

const CashTile = ({ label, net, net5, rows, field }) => {
  const up = net >= 0, up5 = net5 >= 0;
  return (
    <div style={{ flex: 1, minWidth: 0, background: "#0d0f15", border: `1px solid ${C.border}`, borderRadius: 22, padding: "20px 24px", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{ fontSize: 34, fontWeight: 900 }}>{label}</span>
        <Chip up={up} size={22}>{up ? "Bought" : "Sold"}</Chip>
      </div>
      <div style={{ fontSize: 56, fontWeight: 900, color: up ? C.up : C.down, lineHeight: 1.05 }}>{up ? "+" : "−"}{cr(net)}</div>
      <div style={{ marginTop: "auto" }}><MiniBars rows={rows} field={field} /></div>
      <div style={{ fontSize: 24, color: C.muted }}>5 days: <span style={{ color: up5 ? C.up : C.down, fontWeight: 800 }}>{up5 ? "+" : "−"}{cr(net5)}</span></div>
    </div>
  );
};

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
          @page { size: 1080px 1350px; margin: 0; }
        }
      `}</style>
      <Navbar />
      <div style={{ background: C.bg, minHeight: "100vh", color: C.text, fontFamily: "'Inter', sans-serif" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", padding: "20px 16px 40px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>📸 Daily Snapshot</h1>
            <span style={{ color: C.muted, fontSize: 12 }}>Portrait card for WhatsApp / Telegram / X · positioning facts only</span>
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
                  width: CARD_W, height: CARD_H, boxSizing: "border-box", padding: "44px 48px 34px", position: "relative", overflow: "hidden",
                  background: "radial-gradient(900px 500px at 90% -5%, rgba(52,211,153,0.2), transparent 60%), radial-gradient(800px 600px at -10% 105%, rgba(8,145,178,0.2), transparent 60%), #07070e",
                  display: "flex", flexDirection: "column", gap: 22, fontFamily: "'Inter', sans-serif", color: C.text,
                }}>
                  {/* Brand header */}
                  <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
                    <Logo size={72} />
                    <div>
                      <div style={{ fontSize: 44, fontWeight: 900, letterSpacing: -1, lineHeight: 1 }}>GreekNova</div>
                      <div style={{ fontSize: 18, color: C.muted, marginTop: 8, letterSpacing: 2.5, textTransform: "uppercase" }}>NSE F&amp;O Analytics</div>
                    </div>
                    <div style={{ marginLeft: "auto", textAlign: "right" }}>
                      <div style={{ fontSize: 18, color: C.dii, letterSpacing: 3, textTransform: "uppercase", fontWeight: 800 }}>Daily Snapshot</div>
                      <div style={{ fontSize: 30, fontWeight: 800, marginTop: 6 }}>{fmtDateLong(story.t.date)}</div>
                    </div>
                  </div>
                  <div style={{ height: 4, borderRadius: 2, background: BRAND }} />

                  {/* Headline */}
                  <div style={{ fontSize: 46, fontWeight: 900, lineHeight: 1.18, letterSpacing: -1 }}>
                    FIIs are <span style={{ color: story.t.fii_fut_idx_net < 0 ? C.down : C.up }}>{story.t.fii_fut_idx_net < 0 ? "net SHORT" : "net LONG"}</span> in index futures
                    {story.cashT && <> and <span style={{ color: story.cashT.fii_net >= 0 ? C.up : C.down }}>{story.cashT.fii_net >= 0 ? "net bought" : "net sold"}</span> in cash</>}
                  </div>

                  {/* FII futures hero */}
                  <Panel title="FII · Index futures" color={C.fii}>
                    <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
                      <Gauge longPct={story.pctNow} />
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
                        <div style={{ fontSize: 60, fontWeight: 900, lineHeight: 1, color: story.t.fii_fut_idx_net < 0 ? C.down : C.up }}>
                          {story.t.fii_fut_idx_net < 0 ? "▼ SHORT" : "▲ LONG"}
                        </div>
                        <div style={{ fontSize: 32, fontWeight: 700 }}>{lakh(story.t.fii_fut_idx_net)} contracts</div>
                        <div style={{ fontSize: 30, color: C.muted, fontWeight: 600 }}><b style={{ color: C.text }}>{story.pctNow}%</b> long{story.pctPrev !== null ? <> · was {story.pctPrev}%</> : null}</div>
                        {story.futMove && <div><Chip up={story.futMove.includes("longs") ? story.futMove.startsWith("added") : story.futMove.startsWith("reduced")}>{story.futMove.includes("longs") ? (story.futMove.startsWith("added") ? "Added longs" : "Cut longs") : (story.futMove.startsWith("added") ? "Added shorts" : "Cut shorts")} {lakh(story.t.fii_fut_idx_net - story.y.fii_fut_idx_net)}</Chip></div>}
                      </div>
                    </div>
                  </Panel>

                  {/* Tug of war */}
                  <Panel title={`FII vs Clients · ${story.sameSide ? "same side" : "opposite sides"}`} color={C.client}>
                    <Tug fii={story.t.fii_fut_idx_net} client={story.t.client_idx_net} />
                  </Panel>

                  {/* Cash */}
                  <Panel title={`Cash market · ${story.cashT ? fmtDateLong(story.cashT.date).replace(/^\w+, /, "") : ""}`} color={C.dii} style={{ flex: 1 }}>
                    {story.cashT ? (
                      <div style={{ display: "flex", gap: 18, flex: 1 }}>
                        <CashTile label="FII" net={story.cashT.fii_net} net5={cash.fii_net_5d} rows={cash.rows} field="fii_net" />
                        <CashTile label="DII" net={story.cashT.dii_net} net5={cash.dii_net_5d} rows={cash.rows} field="dii_net" />
                      </div>
                    ) : <div style={{ fontSize: 28, color: C.muted }}>Cash figures not published yet</div>}
                  </Panel>

                  {/* Footer */}
                  <div style={{ display: "flex", alignItems: "center", gap: 20, background: "linear-gradient(90deg,rgba(52,211,153,0.16),rgba(8,145,178,0.16))", border: "2px solid rgba(52,211,153,0.45)", borderRadius: 24, padding: "16px 28px" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 22, color: C.muted, fontWeight: 600 }}>Daily FII &amp; positioning data, explained simply</div>
                      <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>Visit us for more</div>
                    </div>
                    <div style={{ background: BRAND, borderRadius: 999, padding: "14px 34px", color: "#04120d", fontWeight: 900, fontSize: 34, letterSpacing: -0.5 }}>greeknova.com</div>
                  </div>
                  <div style={{ fontSize: 17, color: C.muted, lineHeight: 1.4, textAlign: "center" }}>
                    Source: NSE data. For education only. GreekNova is not SEBI registered; this is not investment advice.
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
