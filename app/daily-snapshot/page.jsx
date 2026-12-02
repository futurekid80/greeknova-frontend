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

  const sgn = (n) => (n >= 0 ? "+" : "−");
  const nums = ["1️⃣", "2️⃣", "3️⃣", "4️⃣"];
  const pts = [];
  pts.push(`FIIs net *${t.fii_fut_idx_net < 0 ? "short" : "long"} ${lakh(t.fii_fut_idx_net)}* index futures · ${pctNow}% long` + (pctPrev !== null ? ` (${pctPrev}% yday)` : ""));
  if (futMove) pts.push(`Vs yesterday: ${futMove.replace(/ \(.*\)$/, "")} by ${futMove.match(/\((.*?) contracts\)/)?.[1] || ""}`.trim());
  pts.push(`Clients net *${t.client_idx_net < 0 ? "short" : "long"} ${lakh(t.client_idx_net)}* · ${sameSide ? "same side as FIIs" : "opposite side to FIIs"}`);
  const lines = [
    `*GreekNova Daily Snapshot* · ${fmtDateLong(t.date)}`,
    "",
    "📌 *Key takeaways*",
    ...pts.map((x, i) => `${nums[i]} ${x}`),
  ];
  if (cashT) {
    lines.push("", `💰 *Cash market (${fmtDateLong(cashT.date).replace(/^\w+, /, "")})*`);
    lines.push(`• FII: net ${cashT.fii_net >= 0 ? "bought" : "sold"} ${cr(cashT.fii_net)}`);
    lines.push(`• DII: net ${cashT.dii_net >= 0 ? "bought" : "sold"} ${cr(cashT.dii_net)}`);
    lines.push(`• Last 5 days: FII ${sgn(cash.fii_net_5d)}${cr(cash.fii_net_5d)} | DII ${sgn(cash.dii_net_5d)}${cr(cash.dii_net_5d)}`);
  }
  lines.push("", "🔗 More at https://get.greeknova.com", "_Educational only. Not SEBI registered. Not investment advice._");
  return { t, y, futStance, futMove, pctNow, pctPrev, clientStance, sameSide, cashT, headline, caption: lines.join("\n") };
}

const Panel = ({ title, color, children, style, icon, right }) => (
  <div style={{ background: "linear-gradient(180deg,#181b26,#11131a)", border: `1px solid ${C.border}`, borderRadius: 26, padding: "16px 26px", display: "flex", flexDirection: "column", ...style }}>
    <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
      <span style={{ fontSize: 24 }}>{icon}</span>
      <span style={{ color, fontSize: 22, fontWeight: 800, letterSpacing: 1.5, textTransform: "uppercase", whiteSpace: "nowrap" }}>{title}</span>
      {right && <span style={{ marginLeft: "auto", whiteSpace: "nowrap" }}>{right}</span>}
    </div>
    {children}
  </div>
);

const Chip = ({ up, children, size = 22 }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 16px", borderRadius: 999, fontSize: size, fontWeight: 800, color: up ? C.up : C.down, background: up ? "rgba(34,197,94,0.14)" : "rgba(239,68,68,0.14)", border: `2px solid ${up ? "rgba(34,197,94,0.5)" : "rgba(239,68,68,0.5)"}` }}>
    <span style={{ fontSize: size * 0.8 }}>{up ? "▲" : "▼"}</span>{children}
  </span>
);

// KPI tile: icon + label + big value + sub line
const Kpi = ({ icon, label, value, sub, color, accent }) => (
  <div style={{ flex: 1, minWidth: 0, position: "relative", overflow: "hidden", background: "linear-gradient(180deg,#181b26,#11131a)", border: `1px solid ${C.border}`, borderRadius: 26, padding: "20px 22px 18px" }}>
    <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 6, background: accent }} />
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
      <span style={{ width: 40, height: 40, borderRadius: 12, background: "rgba(255,255,255,0.07)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>{icon}</span>
      <span style={{ fontSize: 17, color: C.muted, fontWeight: 800, letterSpacing: 0.8, textTransform: "uppercase", whiteSpace: "nowrap" }}>{label}</span>
    </div>
    <div style={{ fontSize: 48, fontWeight: 900, color, lineHeight: 1.1, marginTop: 14, whiteSpace: "nowrap" }}>{value}</div>
    <div style={{ fontSize: 21, color: C.muted, fontWeight: 600, marginTop: 6, whiteSpace: "nowrap" }}>{sub}</div>
  </div>
);

// Key-takeaway bullet with coloured icon bubble
const Bullet = ({ color, icon, children }) => (
  <div style={{ display: "flex", alignItems: "flex-start", gap: 16 }}>
    <span style={{ flexShrink: 0, width: 44, height: 44, borderRadius: 22, background: `${color}26`, border: `2px solid ${color}`, color, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 24, fontWeight: 900 }}>{icon}</span>
    <div style={{ fontSize: 27, lineHeight: 1.3, color: "#cbd2e1", paddingTop: 2 }}>{children}</div>
  </div>
);

// Tug-of-war: FII vs Clients, scaled to the larger side
const Tug = ({ fii, client }) => {
  const m = Math.max(Math.abs(fii), Math.abs(client)) || 1;
  const fw = (Math.abs(fii) / m) * 100, cw = (Math.abs(client) / m) * 100;
  const fc = fii < 0 ? C.down : C.up, cc = client < 0 ? C.down : C.up;
  const bar = { height: 52, display: "flex", alignItems: "center", color: "#fff", fontWeight: 900, fontSize: 26, whiteSpace: "nowrap" };
  return (
    <div style={{ display: "flex", alignItems: "center", height: 60 }}>
      <div style={{ flex: 1, display: "flex", justifyContent: "flex-end" }}>
        <div style={{ ...bar, width: `${Math.max(fw, 45)}%`, background: `linear-gradient(270deg,${fc},${fc}66)`, borderRadius: "26px 0 0 26px", paddingLeft: 20 }}>
          {fii < 0 ? "▼" : "▲"}&nbsp;FII {lakh(fii)}
        </div>
      </div>
      <div style={{ width: 6, height: 60, background: "#fff", borderRadius: 3, margin: "0 6px" }} />
      <div style={{ flex: 1 }}>
        <div style={{ ...bar, width: `${Math.max(cw, 45)}%`, background: `linear-gradient(90deg,${cc},${cc}66)`, borderRadius: "0 26px 26px 0", justifyContent: "flex-end", paddingRight: 20 }}>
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
    <svg viewBox={`0 0 ${W} 84`} style={{ width: "100%", height: "auto", display: "block" }}>
      <line x1="0" x2={W} y1="34" y2="34" stroke="#3a3e50" strokeWidth="1.5" />
      {days.map((d, i) => {
        const v = d[field], h = Math.max(4, (Math.abs(v) / m) * 32), x = i * (bw + gap);
        const dt = new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
        return (
          <g key={i}>
            <rect x={x} y={v >= 0 ? 34 - h : 34} width={bw} height={h} rx="6" fill={v >= 0 ? C.up : C.down} opacity={i === days.length - 1 ? 1 : 0.55} />
            <text x={x + bw / 2} y="80" textAnchor="middle" fill="#9aa0b4" fontSize="14" fontWeight="700">{dt.split(" ")[0]}</text>
          </g>
        );
      })}
    </svg>
  );
};

const CashTile = ({ label, net, net5, rows, field }) => {
  const up = net >= 0, up5 = net5 >= 0;
  return (
    <div style={{ flex: 1, minWidth: 0, background: "#0d0f15", border: `1px solid ${C.border}`, borderRadius: 20, padding: "14px 20px", display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{ fontSize: 28, fontWeight: 900 }}>{label}</span>
        <Chip up={up} size={20}>{up ? "Bought" : "Sold"}</Chip>
      </div>
      <div style={{ fontSize: 44, fontWeight: 900, color: up ? C.up : C.down, whiteSpace: "nowrap", lineHeight: 1.1 }}>{up ? "+" : "−"}{cr(net)}</div>
      <div style={{ marginTop: "auto" }}><MiniBars rows={rows} field={field} /></div>
      <div style={{ fontSize: 22, color: C.muted }}>Last 5 days: <span style={{ color: up5 ? C.up : C.down, fontWeight: 800 }}>{up5 ? "+" : "−"}{cr(net5)}</span></div>
    </div>
  );
};

const Logo = ({ size = 56 }) => (
  <div style={{ width: size, height: size, borderRadius: size * 0.26, background: BRAND, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 900, fontSize: size * 0.42, letterSpacing: -1, boxShadow: "0 6px 24px rgba(52,211,153,0.35)" }}>GN</div>
);

function moveWord(story) {
  const { t, y } = story;
  if (!y) return null;
  const d = t.fii_fut_idx_net - y.fii_fut_idx_net;
  if (d === 0) return null;
  const short = t.fii_fut_idx_net < 0;
  return { text: short ? (d < 0 ? "added to their shorts" : "trimmed their shorts") : (d > 0 ? "added to their longs" : "trimmed their longs"), amt: lakh(d), bad: short ? d < 0 : d < 0 };
}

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
    function fit() { setScale(Math.min(0.7, (window.innerWidth - 32) / CARD_W)); }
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

          {story && (() => {
            const t = story.t, mv = moveWord(story), ct = story.cashT;
            const fShort = t.fii_fut_idx_net < 0, cShort = t.client_idx_net < 0;
            const dPct = story.pctPrev !== null ? +(story.pctNow - story.pctPrev).toFixed(1) : null;
            return (
            <div style={{ width: CARD_W * scale, height: CARD_H * scale, margin: "0 auto" }}>
              <div style={{ width: CARD_W, height: CARD_H, transform: `scale(${scale})`, transformOrigin: "top left" }}>
                <div id="gn-snapshot-print" ref={cardRef} style={{
                  width: CARD_W, height: CARD_H, boxSizing: "border-box", padding: "34px 46px 26px", position: "relative", overflow: "hidden",
                  background: "radial-gradient(900px 500px at 90% -5%, rgba(52,211,153,0.2), transparent 60%), radial-gradient(800px 600px at -10% 105%, rgba(8,145,178,0.2), transparent 60%), #07070e",
                  display: "flex", flexDirection: "column", gap: 14, fontFamily: "'Inter', sans-serif", color: C.text,
                }}>
                  {/* Brand header */}
                  <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                    <Logo size={56} />
                    <div>
                      <div style={{ fontSize: 36, fontWeight: 900, letterSpacing: -1, lineHeight: 1 }}>GreekNova</div>
                      <div style={{ fontSize: 16, color: C.muted, marginTop: 7, letterSpacing: 2.5, textTransform: "uppercase" }}>NSE F&amp;O Analytics</div>
                    </div>
                    <div style={{ marginLeft: "auto", textAlign: "right" }}>
                      <div style={{ fontSize: 17, color: C.dii, letterSpacing: 3, textTransform: "uppercase", fontWeight: 800 }}>Daily Snapshot</div>
                      <div style={{ fontSize: 28, fontWeight: 800, marginTop: 5 }}>{fmtDateLong(t.date)}</div>
                    </div>
                  </div>
                  <div style={{ height: 4, borderRadius: 2, background: BRAND }} />

                  {/* KPI tiles */}
                  <div style={{ display: "flex", gap: 14 }}>
                    <Kpi icon="🏦" label="FII futures" accent={C.fii} color={fShort ? C.down : C.up}
                      value={`${fShort ? "▼" : "▲"} ${fShort ? "SHORT" : "LONG"}`} sub={`${lakh(t.fii_fut_idx_net)} contracts`} />
                    <Kpi icon="👥" label="Clients" accent={C.client} color={cShort ? C.down : C.up}
                      value={`${cShort ? "▼" : "▲"} ${cShort ? "SHORT" : "LONG"}`} sub={`${lakh(t.client_idx_net)} contracts`} />
                    <Kpi icon="⚖️" label="FII long %" accent={C.dii} color={C.text}
                      value={`${story.pctNow}%`} sub={dPct !== null ? `${dPct < 0 ? "▼" : "▲"} ${Math.abs(dPct)} pts vs yday` : "of positions"} />
                  </div>

                  {/* Tug of war */}
                  <Panel icon="🪢" title="FII vs Clients" color={C.client} right={<span style={{ fontSize: 18, fontWeight: 800, padding: "6px 16px", borderRadius: 999, border: `2px solid ${story.sameSide ? C.up : C.fii}`, color: story.sameSide ? C.up : C.fii }}>{story.sameSide ? "Same side" : "⇄ Opposite sides"}</span>}>
                    <Tug fii={t.fii_fut_idx_net} client={t.client_idx_net} />
                  </Panel>

                  {/* Key takeaways */}
                  <Panel icon="📌" title="Key takeaways" color={C.fii} style={{ gap: 0 }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <Bullet color={fShort ? C.down : C.up} icon="1">
                        FIIs net <b style={{ color: "#fff" }}>{fShort ? "short" : "long"} {lakh(t.fii_fut_idx_net)}</b> · <b style={{ color: "#fff" }}>{story.pctNow}%</b> long{story.pctPrev !== null ? ` (${story.pctPrev}% yday)` : ""}
                      </Bullet>
                      {mv && <Bullet color={mv.bad ? C.down : C.up} icon="2">
                        Vs yesterday: <b style={{ color: "#fff" }}>{mv.text} by {mv.amt}</b>.
                      </Bullet>}
                      <Bullet color={story.sameSide ? C.up : C.fii} icon={mv ? "3" : "2"}>
                        Clients are <b style={{ color: "#fff" }}>net {cShort ? "short" : "long"} {lakh(t.client_idx_net)}</b>, {story.sameSide ? "on the same side as FIIs" : "the opposite side to FIIs"}.
                      </Bullet>
                      
                    </div>
                  </Panel>

                  {/* Cash */}
                  <Panel icon="💰" title={`Cash market${ct ? " · " + fmtDateLong(ct.date).replace(/^\w+, /, "") : ""}`} color={C.dii} style={{ flex: 1 }}>
                    {ct ? (
                      <div style={{ display: "flex", gap: 16, flex: 1 }}>
                        <CashTile label="FII" net={ct.fii_net} net5={cash.fii_net_5d} rows={cash.rows} field="fii_net" />
                        <CashTile label="DII" net={ct.dii_net} net5={cash.dii_net_5d} rows={cash.rows} field="dii_net" />
                      </div>
                    ) : <div style={{ fontSize: 26, color: C.muted }}>Cash figures not published yet</div>}
                  </Panel>

                  {/* CTA + disclaimer */}
                  <div style={{ display: "flex", alignItems: "center", gap: 18, background: "linear-gradient(90deg,rgba(52,211,153,0.16),rgba(8,145,178,0.16))", border: "2px solid rgba(52,211,153,0.45)", borderRadius: 22, padding: "10px 24px" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 20, color: C.muted, fontWeight: 600 }}>Daily FII &amp; positioning data, explained simply</div>
                      <div style={{ fontSize: 26, fontWeight: 800, marginTop: 2 }}>Explore GreekNova</div>
                    </div>
                    <div style={{ background: BRAND, borderRadius: 999, padding: "12px 28px", color: "#04120d", fontWeight: 900, fontSize: 30, letterSpacing: -0.5 }}>get.greeknova.com</div>
                  </div>
                  <div style={{ fontSize: 15, color: C.muted, lineHeight: 1.35, textAlign: "center" }}>
                    Source: NSE data. For education only. GreekNova is not SEBI registered; this is not investment advice.
                  </div>
                </div>
              </div>
            </div>
            );
          })()}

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
