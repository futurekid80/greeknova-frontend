// Dec 9 2026: Nifty 50 members and their weight (%) in the index, used by the heatmap's "Nifty 50" view
// (tile size = weight; the Pulling down / Lifting strip = weight x price move).
// Weights drift a little every day and the index is rebalanced twice a year, so refresh this list from NSE's
// Nifty 50 factsheet / constituents file about once a month. The strip says "approx" for that reason.
// Source for this copy: weights as of 4 Dec 2026 (cross-check against NSE before relying on it).
export const NIFTY50_AS_OF = '4 Dec 2026'
export const NIFTY50_WEIGHTS: Record<string, number> = {
  HDFCBANK: 11.09, ICICIBANK: 9.99, RELIANCE: 7.65, BHARTIARTL: 5.40, LT: 4.06, SBIN: 3.98, INFY: 3.46,
  AXISBANK: 3.31, KOTAKBANK: 3.11, 'M&M': 2.59, BAJFINANCE: 2.52, ITC: 2.48, ETERNAL: 2.29, TCS: 2.19,
  SUNPHARMA: 1.72, TITAN: 1.61, HINDUNILVR: 1.57, MARUTI: 1.49, BSE: 1.37, NTPC: 1.32, ULTRACEMCO: 1.25,
  HCLTECH: 1.25, BEL: 1.22, ADANIPORTS: 1.20, TATASTEEL: 1.14, HINDALCO: 1.11, SHRIRAMFIN: 1.09,
  JSWSTEEL: 1.06, INDIGO: 1.06, POWERGRID: 1.05, GRASIM: 1.01, TECHM: 1.00, 'BAJAJ-AUTO': 0.95,
  ASIANPAINT: 0.95, EICHERMOT: 0.92, TRENT: 0.91, BAJAJFINSV: 0.91, NESTLEIND: 0.78, COALINDIA: 0.77,
  APOLLOHOSP: 0.77, ADANIENT: 0.74, ONGC: 0.72, SBILIFE: 0.70, DRREDDY: 0.69, CIPLA: 0.68, MAXHEALTH: 0.65,
  JIOFIN: 0.63, TATACONSUM: 0.60, HDFCLIFE: 0.53, TMPV: 0.45,
}
