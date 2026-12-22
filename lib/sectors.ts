// Sector of every F&O stock, exactly as NSE classifies it (Industry column of NSE Indices' own list, 22 Dec 2026).
// Used by every page. Backend copy: services/sector_map.py; keep the two in step. Do not place stocks by judgement.
export const SECTOR_MAP: Record<string, string[]> = {
  "Auto": ["ATHERENERG", "BAJAJ-AUTO", "BHARATFORG", "BOSCHLTD", "EICHERMOT", "FORCEMOT", "HEROMOTOCO", "HYUNDAI", "M&M", "MARUTI", "MOTHERSON", "SONACOMS", "TIINDIA", "TMPV", "TVSMOTOR", "UNOMINDA"],
  "Capital Goods": ["ABB", "APARINDS", "APLAPOLLO", "ASHOKLEY", "ASTRAL", "BDL", "BEL", "BHEL", "CGPOWER", "COCHINSHIP", "CUMMINSIND", "DATAPATTNS", "ENRIN", "GVT&D", "HAL", "INOXWIND", "KAYNES", "KEI", "MAZDOCK", "POLYCAB", "POWERINDIA", "PREMIERENE", "SIEMENS", "SUPREMEIND", "SUZLON", "SYRMA", "WAAREEENER"],
  "Chemicals": ["COROMANDEL", "NAVINFLUOR", "PIDILITIND", "PIIND", "SOLARINDS", "SRF", "UPL"],
  "Construction": ["LT", "NBCC", "RVNL"],
  "Construction Materials": ["AMBUJACEM", "GRASIM", "SHREECEM", "ULTRACEMCO"],
  "Consumer Durables": ["AMBER", "ASIANPAINT", "BLUESTARCO", "CROMPTON", "DIXON", "HAVELLS", "KALYANKJIL", "PGEL", "TITAN", "VOLTAS"],
  "Consumer Services": ["DMART", "ETERNAL", "INDHOTEL", "JUBLFOOD", "NAUKRI", "NYKAA", "SWIGGY", "TRENT", "VMM"],
  "FMCG": ["BRITANNIA", "COLPAL", "DABUR", "GODFRYPHLP", "GODREJCP", "HINDUNILVR", "ITC", "MARICO", "NESTLEIND", "PATANJALI", "RADICO", "TATACONSUM", "UNITDSPR", "VBL"],
  "Financial Services": ["360ONE", "ABCAPITAL", "ANANDRATHI", "ANGELONE", "AUBANK", "AXISBANK", "BAJAJFINSV", "BAJAJHLDNG", "BAJFINANCE", "BANDHANBNK", "BANKBARODA", "BANKINDIA", "BSE", "CAMS", "CANBK", "CDSL", "CHOLAFIN", "CUB", "FEDERALBNK", "HDFCAMC", "HDFCBANK", "HDFCLIFE", "ICICIBANK", "ICICIGI", "ICICILIFE", "IDFCFIRSTB", "IEX", "INDIANB", "INDUSINDBK", "IREDA", "IRFC", "JIOFIN", "KARURVYSYA", "KFINTECH", "KOTAKBANK", "LICHSGFIN", "LICI", "LTF", "MAHABANK", "MANAPPURAM", "MCX", "MFSL", "MOTILALOFS", "MUTHOOTFIN", "NAM-INDIA", "PAYTM", "PFC", "PNB", "PNBHOUSING", "POLICYBZR", "RBLBANK", "RECLTD", "SBICARD", "SBILIFE", "SBIN", "SHRIRAMFIN", "UJJIVANSFB", "UNIONBANK", "YESBANK"],
  "Healthcare": ["ACUTAAS", "ALKEM", "APOLLOHOSP", "AUROPHARMA", "BIOCON", "CIPLA", "DIVISLAB", "DRREDDY", "FORTIS", "GLENMARK", "LAURUSLABS", "LUPIN", "MANKIND", "MAXHEALTH", "SUNPHARMA", "TORNTPHARM", "ZYDUSLIFE"],
  "IT": ["COFORGE", "HCLTECH", "INFY", "KPITTECH", "LTM", "MPHASIS", "OFSS", "PERSISTENT", "SAGILITY", "TATAELXSI", "TCS", "TECHM", "WIPRO"],
  "Metals & Mining": ["ADANIENT", "HINDALCO", "HINDZINC", "JINDALSTEL", "JSWSTEEL", "NATIONALUM", "NMDC", "SAIL", "TATASTEEL", "VEDL"],
  "Oil, Gas & Fuels": ["BPCL", "COALINDIA", "GAIL", "HINDPETRO", "IOC", "OIL", "ONGC", "PETRONET", "RELIANCE"],
  "Power": ["ADANIENSOL", "ADANIGREEN", "ADANIPOWER", "JSWENERGY", "NHPC", "NTPC", "POWERGRID", "TATAPOWER"],
  "Realty": ["DLF", "GODREJPROP", "LODHA", "OBEROIRLTY", "PHOENIXLTD", "PRESTIGE"],
  "Services": ["ADANIPORTS", "CONCOR", "DELHIVERY", "GMRAIRPORT", "INDIGO"],
  "Telecom": ["BHARTIARTL", "IDEA", "INDUSTOWER"],
  "Textiles": ["PAGEIND"],
}

export const SECTOR_NAMES: string[] = Object.keys(SECTOR_MAP)

export const SYMBOL_SECTOR: Record<string, string> = Object.fromEntries(
  Object.entries(SECTOR_MAP).flatMap(([sector, syms]) => syms.map(s => [s, sector]))
)

export function sectorOf(symbol: string): string | null {
  return SYMBOL_SECTOR[symbol] || null
}
