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

const Panel = ({ title, color, children, style, right }) => (
  <div style={{ background: "linear-gradient(180deg,#171a24,#11131a)", border: `1px solid ${C.border}`, borderRadius: 22, padding: "18px 26px", display: "flex", flexDirection: "column", ...style }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
      <span style={{ width: 8, height: 8, borderRadius: 4, background: color }} />
      <span style={{ color, fontSize: 14, fontWeight: 800, letterSpacing: 2.2, textTransform: "uppercase" }}>{title}</span>
      {right && <span style={{ marginLeft: "auto", fontSize: 14, color: C.muted }}>{right}</span>}
    </div>
    {children}
  </div>
);

// Semicircle gauge: needle points from SHORT (left) to LONG (right)
const Gauge = ({ longPct }) => {
  const th = (180 - Math.max(0, Math.min(100, longPct)) * 1.8) * Math.PI / 180;
  const nx = 150 + 98 * Math.cos(th), ny = 150 - 98 * Math.sin(th);
  return (
    <svg viewBox="0 0 300 190" style={{ width: 400, height: 253, flexShrink: 0 }}>
      <defs>
        <linearGradient id="gnGauge" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#ef4444" /><stop offset="0.5" stopColor="#f59e0b" /><stop offset="1" stopColor="#22c55e" />
        </linearGradient>
      </defs>
      <path d="M 30 150 A 120 120 0 0 1 270 150" fill="none" stroke="#1f2330" strokeWidth="26" strokeLinecap="round" />
      <path d="M 30 150 A 120 120 0 0 1 270 150" fill="none" stroke="url(#gnGauge)" strokeWidth="22" strokeLinecap="round" />
      <line x1="150" y1="150" x2={nx} y2={ny} stroke="#fff" strokeWidth="5" strokeLinecap="round" />
      <circle cx="150" cy="150" r="12" fill="#fff" /><circle cx="150" cy="150" r="5" fill="#0b0d13" />
      <text x="30" y="182" textAnchor="middle" fill="#ef4444" fontSize="15" fontWeight="800">SHORT</text>
      <text x="270" y="182" textAnchor="middle" fill="#22c55e" fontSize="15" fontWeight="800">LONG</text>
      <text x="150" y="118" textAnchor="middle" fill="#e2e8f0" fontSize="40" fontWeight="900">{longPct}%</text>
      <text x="150" y="136" textAnchor="middle" fill="#8b90a0" fontSize="12" fontWeight="700" letterSpacing="2">LONG</text>
    </svg>
  );
};

const Chip = ({ up, children }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "7px 16px", borderRadius: 999, fontSize: 18, fontWeight: 800, color: up ? C.up : C.down, background: up ? "rgba(34,197,94,0.14)" : "rgba(239,68,68,0.14)", border: `1px solid ${up ? "rgba(34,197,94,0.45)" : "rgba(239,68,68,0.45)"}` }}>
    <span style={{ fontSize: 15 }}>{up ? "▲" : "▼"}</span>{children}
  </span>
);

// Tug-of-war: FII vs Clients, scaled to the larger side
const Tug = ({ fii, client }) => {
  const m = Math.max(Math.abs(fii), Math.abs(client)) || 1;
  const fw = (Math.abs(fii) / m) * 100, cw = (Math.abs(client) / m) * 100;
  const fc = fii < 0 ? C.down : C.up, cc = client < 0 ? C.down : C.up;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 0, height: 54 }}>
        <div style={{ flex: 1, display: "flex", justifyContent: "flex-end" }}>
          <div style={{ width: `${fw}%`, height: 40, background: `linear-gradient(270deg,${fc},${fc}55)`, borderRadius: "20px 0 0 20px", display: "flex", alignItems: "center", paddingLeft: 16, color: "#fff", fontWeight: 800, fontSize: 20, whiteSpace: "nowrap" }}>
            {fii < 0 ? "▼" : "▲"} FII {lakh(fii)}
          </div>
        </div>
        <div style={{ width: 4, height: 54, background: "#fff", borderRadius: 2, margin: "0 4px" }} />
        <div style={{ flex: 1 }}>
          <div style={{ width: `${cw}%`, height: 40, background: `linear-gradient(90deg,${cc},${cc}55)`, borderRadius: "0 20px 20px 0", display: "flex", alignItems: "center", justifyContent: "flex-end", paddingRight: 16, color: "#fff", fontWeight: 800, fontSize: 20, whiteSpace: "nowrap" }}>
            Clients {lakh(client)} {client < 0 ? "▼" : "▲"}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, color: C.muted, marginTop: 6, letterSpacing: 1.5 }}>
        <span>◀ SHORT</span><span>LONG ▶</span>
      </div>
    </div>
  );
};

// 5-day mini bars
const MiniBars = ({ rows, field }) => {
  const days = rows.slice(0, 5).reverse();
  const m = Math.max(...days.map(d => Math.abs(d[field])), 1);
  const bw = 46, gap = 22, W = days.length * bw + (days.length - 1) * gap;
  return (
    <svg viewBox={`0 0 ${W} 120`} style={{ width: "100%", height: 120 }}>
      <line x1="0" x2={W} y1="48" y2="48" stroke="#2a2d3a" strokeWidth="1" />
      {days.map((d, i) => {
        const v = d[field], h = Math.max(3, (Math.abs(v) / m) * 44), x = i * (bw + gap);
        const dt = new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
        return (
          <g key={i}>
            <rect x={x} y={v >= 0 ? 48 - h : 48} width={bw} height={h} rx="5" fill={v >= 0 ? C.up : C.down} opacity={i === days.length - 1 ? 1 : 0.6} />
            <text x={x + bw / 2} y="112" textAnchor="middle" fill="#8b90a0" fontSize="13" fontWeight="600">{dt}</text>
          </g>
        );
      })}
    </svg>
  );
};

const CashTile = ({ label, net, net5, rows, field }) => {
  const up = net >= 0, up5 = net5 >= 0;
  return (
    <div style={{ flex: 1, minWidth: 0, background: "#0d0f15", border: `1px solid ${C.border}`, borderRadius: 18, padding: "14px 20px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 22, fontWeight: 900, color: C.text }}>{label}</span>
        <Chip up={up}>{up ? "Net bought" : "Net sold"}</Chip>
      </div>
      <div style={{ fontSize: 42, fontWeight: 900, color: up ? C.up : C.down, lineHeight: 1.1, margin: "8px 0 4px" }}>{up ? "+" : "−"}{cr(net)}</div>
      <MiniBars rows={rows} field={field} />
      <div style={{ fontSize: 15, color: C.muted, marginTop: 4 }}>5-session net: <span style={{ color: up5 ? C.up : C.down, fontWeight: 800 }}>{up5 ? "+" : "−"}{cr(net5)}</span></div>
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
    function fit() { setScale(Math.min(1, (window.innerWidth - 32) / CARD_W, Math.max(0.4, (window.innerHeight - 190) / CARD_H))); }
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
                  width: CARD_W, height: CARD_H, boxSizing: "border-box", padding: "34px 44px 28px", position: "relative", overflow: "hidden",
                  background: "radial-gradient(900px 500px at 90% -10%, rgba(52,211,153,0.18), transparent 60%), radial-gradient(700px 500px at -10% 105%, rgba(8,145,178,0.18), transparent 60%), #07070e",
                  display: "flex", flexDirection: "column", gap: 16, fontFamily: "'Inter', sans-serif", color: C.text,
                }}>
                  {/* Brand header */}
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <Logo size={50} />
                    <div>
                      <div style={{ fontSize: 28, fontWeight: 900, letterSpacing: -0.5, lineHeight: 1 }}>GreekNova</div>
                      <div style={{ fontSize: 12, color: C.muted, marginTop: 5, letterSpacing: 2, textTransform: "uppercase" }}>NSE F&amp;O Analytics</div>
                    </div>
                    <div style={{ marginLeft: "auto", textAlign: "right" }}>
                      <div style={{ fontSize: 12, color: C.dii, letterSpacing: 2.5, textTransform: "uppercase", fontWeight: 800 }}>Daily Snapshot</div>
                      <div style={{ fontSize: 21, fontWeight: 700, marginTop: 3 }}>{fmtDateLong(story.t.date)}</div>
                    </div>
                  </div>
                  <div style={{ height: 3, borderRadius: 2, background: BRAND }} />

                  {/* FII futures hero */}
                  <Panel title="FII · Index futures" color={C.fii} right="Who is positioned where">
                    <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
                      <Gauge longPct={story.pctNow} />
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
                        <div style={{ fontSize: 46, fontWeight: 900, lineHeight: 1, color: story.t.fii_fut_idx_net < 0 ? C.down : C.up }}>
                          {story.t.fii_fut_idx_net < 0 ? "▼ NET SHORT" : "▲ NET LONG"}
                        </div>
                        <div style={{ fontSize: 22, color: C.text, fontWeight: 600 }}>{lakh(story.t.fii_fut_idx_net)} contracts</div>
                        {story.futMove && <div><Chip up={story.futMove.includes("longs") ? story.futMove.startsWith("added") : story.futMove.startsWith("reduced")}>{story.futMove.replace("their ", "")}</Chip></div>}
                        {story.pctPrev !== null && <div style={{ fontSize: 17, color: C.muted }}>Long share: yesterday <b style={{ color: C.text }}>{story.pctPrev}%</b> → today <b style={{ color: C.text }}>{story.pctNow}%</b></div>}
                      </div>
                    </div>
                  </Panel>

                  {/* Tug of war */}
                  <Panel title="FII vs Clients · Index futures" color={C.client} right={story.sameSide ? "Same side" : "Opposite sides"}>
                    <Tug fii={story.t.fii_fut_idx_net} client={story.t.client_idx_net} />
                  </Panel>

                  {/* Cash */}
                  <Panel title={`Cash market · ₹ crore${story.cashT ? " · " + fmtDateLong(story.cashT.date) : ""}`} color={C.dii} style={{ flex: 1 }}>
                    {story.cashT ? (
                      <div style={{ display: "flex", gap: 14, flex: 1 }}>
                        <CashTile label="FII" net={story.cashT.fii_net} net5={cash.fii_net_5d} rows={cash.rows} field="fii_net" />
                        <CashTile label="DII" net={story.cashT.dii_net} net5={cash.dii_net_5d} rows={cash.rows} field="dii_net" />
                      </div>
                    ) : <div style={{ fontSize: 20, color: C.muted }}>Cash figures not published yet</div>}
                  </Panel>

                  {/* Footer */}
                  <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                    <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.45, flex: 1 }}>
                      Source: NSE participant-wise OI and FII/DII cash data. For education only. GreekNova is not SEBI registered; this is not investment advice.
                    </div>
                    <div style={{ background: BRAND, borderRadius: 999, padding: "9px 22px", color: "#04120d", fontWeight: 900, fontSize: 19 }}>greeknova.com</div>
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
