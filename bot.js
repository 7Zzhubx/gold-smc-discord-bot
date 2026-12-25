#!/usr/bin/env node
// =========================================================================
// SMC + Fibo v2.34 — 24/7 Cloud Discord Signal Bot (5-Min Schedule + HTF Cache)
// Zero npm dependencies! Runs every 5 minutes on GitHub Actions (Public = Unlimited Free).
//
// Quota Math (Twelve Data Free Tier = 800 calls/day):
//  - M15 fetch every 5 min:   288 calls/day
//  - H1  fetch every 1 hour:   24 calls/day (cached in state.json)
//  - H4  fetch every 4 hours:   6 calls/day (cached in state.json)
//  - TOTAL:                  ~318 calls/day (only ~40% of free 800/day quota!)
//
// Exact v2.34 Risk Plan:
//  - SL = 500 จุด ($5.00) | TP = 1,000 จุด ($10.00) [R:R 1:2]
//  - When profit >= +500 จุด ($5.00): alert to move SL to BE +100 จุด ($1.00)
//  - Smart Exit Alert: warns to close at +500 จุด if M15 candle/momentum turns bad
// =========================================================================

const fs = require("fs");
const path = require("path");

const STATE_PATH = path.join(__dirname, "state.json");
const MODE = (process.env.BOT_MODE || (process.argv.includes("--test") ? "test" : "scan")).toLowerCase();
const FORCE_SEND = process.argv.includes("--force") || String(process.env.FORCE_SEND || "").toLowerCase() === "true";

// =========================================================================
// State Helpers (state.json persists across GitHub Actions runs)
// =========================================================================
function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
      return {
        sentKeys: Array.isArray(raw.sentKeys) ? raw.sentKeys.slice(-80) : [],
        activeTrade: raw.activeTrade || null,
        htfCache: raw.htfCache || null,
        lastUpdatedTH: raw.lastUpdatedTH || null,
      };
    }
  } catch (err) {
    console.warn("Could not read state.json, starting fresh:", err.message);
  }
  return { sentKeys: [], activeTrade: null, htfCache: null, lastUpdatedTH: null };
}

function saveState(st) {
  const payload = {
    sentKeys: (st.sentKeys || []).slice(-80),
    activeTrade: st.activeTrade || null,
    htfCache: st.htfCache || null,
    lastUpdatedTH: formatTHTime(Math.floor(Date.now() / 1000)),
  };
  fs.writeFileSync(STATE_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");
}

// =========================================================================
// Formatting & Market Hours Helpers
// =========================================================================
function fmt(val, symbol = "XAU/USD") {
  if (val == null || Number.isNaN(val)) return "--";
  const s = String(symbol).toUpperCase();
  if (s.includes("EUR/USD") || s.includes("GBP/USD")) return Number(val).toFixed(5);
  if (s.includes("JPY")) return Number(val).toFixed(3);
  return Number(val).toFixed(2);
}

function formatTHTime(unixSec) {
  const d = new Date(unixSec * 1000);
  return d.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function biasLabel(val) {
  return val > 0 ? "▲ BULLISH" : val < 0 ? "▼ BEARISH" : "● SIDEWAY";
}

function getFixedPointUnit(symbol) {
  const s = String(symbol || "").toUpperCase();
  if (s.includes("XAU") || s.includes("GOLD") || s.includes("PAXG")) return 0.01;
  if (s.includes("JPY")) return 0.001;
  if (s.includes("EUR/USD") || s.includes("GBP/USD") || s.includes("EURUSD") || s.includes("GBPUSD")) return 0.00001;
  return 0.01;
}

// Spot Forex/Gold market closed: Saturday 04:00 TH -> Monday 05:00 TH
function isSpotMarketClosedNow() {
  const now = new Date();
  const utcDay = now.getUTCDay(); // 0=Sun, 5=Fri, 6=Sat
  const utcHour = now.getUTCHours();
  if (utcDay === 6) return true;
  if (utcDay === 5 && utcHour >= 21) return true;
  if (utcDay === 0 && utcHour < 22) return true;
  return false;
}

// =========================================================================
// Market Data Fetchers (Twelve Data & Binance Fallback)
// =========================================================================
async function fetchTwelveData(symbol, interval, outputsize, apiKey) {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
    symbol
  )}&interval=${interval}&outputsize=${outputsize}&timezone=UTC&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.status === "error" || !Array.isArray(data.values)) {
    throw new Error(data.message || `Twelve Data HTTP ${res.status}`);
  }
  return data.values
    .map((v) => ({
      time: Math.floor(new Date(v.datetime.replace(" ", "T") + "Z").getTime() / 1000),
      open: parseFloat(v.open),
      high: parseFloat(v.high),
      low: parseFloat(v.low),
      close: parseFloat(v.close),
    }))
    .reverse();
}

async function fetchBinance(symbol, interval, limit) {
  const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(
    symbol
  )}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance HTTP ${res.status}`);
  const rows = await res.json();
  return rows.map((r) => ({
    time: Math.floor(r[0] / 1000),
    open: parseFloat(r[1]),
    high: parseFloat(r[2]),
    low: parseFloat(r[3]),
    close: parseFloat(r[4]),
  }));
}

// =========================================================================
// Technical & SMC Engine (Exact v2.34 Match)
// =========================================================================
function calcEMA(candles, period) {
  const out = new Array(candles.length).fill(null);
  if (candles.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i].close;
  out[period - 1] = sum / period;
  for (let i = period; i < candles.length; i++) {
    out[i] = candles[i].close * k + out[i - 1] * (1 - k);
  }
  return out;
}

function calcATR(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const tr = new Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  out[period] = sum / period;
  for (let i = period + 1; i < candles.length; i++) {
    out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
  }
  return out;
}

function calcRSI(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function getEMATrendBias(candles, fastPeriod = 20, slowPeriod = 50) {
  if (!candles || candles.length < slowPeriod + 2) return 0;
  const fast = calcEMA(candles, fastPeriod);
  const slow = calcEMA(candles, slowPeriod);
  const idx = candles.length - 2;
  const f = fast[idx];
  const s = slow[idx];
  const c = candles[idx].close;
  if (f == null || s == null) return 0;
  if (f > s && c > s) return 1;
  if (f < s && c < s) return -1;
  return 0;
}

function detectStructuralFibo(candles, atrArr, swingStr = 3, lookback = 80, endIndex = null) {
  const lastIdx = endIndex != null ? endIndex : candles.length - 2;
  if (lastIdx < swingStr * 2 + 5) return null;

  const atr = atrArr[lastIdx] || 0;
  const minRange = atr * 3.0;
  const minIdx = Math.max(swingStr, lastIdx - lookback);

  let highIdx = -1;
  let lowIdx = -1;

  for (let i = lastIdx - swingStr; i >= minIdx; i--) {
    let isSH = true;
    for (let k = 1; k <= swingStr; k++) {
      if (candles[i].high <= candles[i + k].high || candles[i].high < candles[i - k].high) {
        isSH = false;
        break;
      }
    }
    if (isSH && (highIdx === -1 || candles[i].high > candles[highIdx].high)) highIdx = i;

    let isSL = true;
    for (let k = 1; k <= swingStr; k++) {
      if (candles[i].low >= candles[i + k].low || candles[i].low > candles[i - k].low) {
        isSL = false;
        break;
      }
    }
    if (isSL && (lowIdx === -1 || candles[i].low < candles[lowIdx].low)) lowIdx = i;

    if (highIdx !== -1 && lowIdx !== -1 && candles[highIdx].high - candles[lowIdx].low >= minRange) {
      break;
    }
  }

  if (highIdx === -1 || lowIdx === -1) return null;
  const swingHigh = candles[highIdx].high;
  const swingLow = candles[lowIdx].low;
  const range = swingHigh - swingLow;
  if (range <= 0 || (minRange > 0 && range < minRange * 0.6)) return null;

  const lv = [0.0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.7, 0.786, 0.886, 1.0];
  return {
    swingHigh,
    swingLow,
    range,
    bullLevels: lv.map((r) => ({ ratio: r, price: swingHigh - r * range })),
    bearLevels: lv.map((r) => ({ ratio: r, price: swingLow + r * range })),
  };
}

function checkPA3(candles, i, wantBull) {
  if (i < 3) return null;
  const b1 = candles[i];
  const b2 = candles[i - 1];
  const b3 = candles[i - 2];
  const r1 = Math.max(b1.high - b1.low, 1e-6);
  const r2 = Math.max(b2.high - b2.low, 1e-6);

  if (wantBull) {
    const upperWick1 = (b1.high - Math.max(b1.open, b1.close)) / r1;
    if (b1.close <= b1.open || upperWick1 > 0.5) return null;
    const body1 = (b1.close - b1.open) / r1;
    const lowerWick1 = (b1.open - b1.low) / r1;
    if (b2.close < b2.open && b1.close > b2.open && (body1 >= 0.4 || lowerWick1 >= 0.4)) return "PA_Engulf";
    const lowerWick2 = (Math.min(b2.open, b2.close) - b2.low) / r2;
    if (b3.close < b3.open && lowerWick2 >= 0.42 && b1.close > Math.max(b2.open, b2.close) && body1 >= 0.35)
      return "PA_PinStar";
    if (b3.close > b3.open && b2.close < b2.open && b2.low >= b3.low && b1.close > b2.open && body1 >= 0.35)
      return "PA_3Bar";
  } else {
    const lowerWick1 = (Math.min(b1.open, b1.close) - b1.low) / r1;
    if (b1.close >= b1.open || lowerWick1 > 0.5) return null;
    const body1 = (b1.open - b1.close) / r1;
    const upperWick1 = (b1.high - b1.open) / r1;
    if (b2.close > b2.open && b1.close < b2.open && (body1 >= 0.4 || upperWick1 >= 0.4)) return "PA_Engulf";
    const upperWick2 = (b2.high - Math.max(b2.open, b2.close)) / r2;
    if (b3.close > b3.open && upperWick2 >= 0.42 && b1.close < Math.min(b2.open, b2.close) && body1 >= 0.35)
      return "PA_PinStar";
    if (b3.close < b3.open && b2.close > b2.open && b2.high <= b3.high && b1.close < b2.open && body1 >= 0.35)
      return "PA_3Bar";
  }
  return null;
}

function isAdverseMomentum(candles, i, isBuy, rsiArr, ema20Arr) {
  if (i < 2) return false;
  const b1 = candles[i];
  const b2 = candles[i - 1];
  const r1 = Math.max(b1.high - b1.low, 1e-6);
  const rsi1 = rsiArr[i];
  const ema20_1 = ema20Arr[i];

  if (isBuy) {
    const bearBody = b1.open > b1.close ? (b1.open - b1.close) / r1 : 0;
    const upperWick = (b1.high - Math.max(b1.open, b1.close)) / r1;
    const strongBearEngulf = b1.close < b1.open && bearBody >= 0.45 && b1.close < b2.open;
    const shootingStar = b1.close < b1.open && upperWick >= 0.5;
    const momentumLost = rsi1 != null && rsi1 < 50 && ema20_1 != null && b1.close < ema20_1;
    return strongBearEngulf || shootingStar || momentumLost;
  } else {
    const bullBody = b1.close > b1.open ? (b1.close - b1.open) / r1 : 0;
    const lowerWick = (Math.min(b1.open, b1.close) - b1.low) / r1;
    const strongBullEngulf = b1.close > b1.open && bullBody >= 0.45 && b1.close > b2.open;
    const hammerReject = b1.close > b1.open && lowerWick >= 0.5;
    const momentumLost = rsi1 != null && rsi1 > 50 && ema20_1 != null && b1.close > ema20_1;
    return strongBullEngulf || hammerReject || momentumLost;
  }
}

function scanSignals(candles, emaFast, emaSlow, rsiArr, atrArr, { symbol, biasH4, biasH1 }) {
  const signals = [];
  const n = candles.length;
  if (n < 60) return signals;

  const ptUnit = getFixedPointUnit(symbol);
  const start = Math.max(55, n - 2 - 40);
  let lastSigIdx = -10;

  for (let i = start; i <= n - 2; i++) {
    if (i - lastSigIdx < 6) continue;
    const f = emaFast[i];
    const s = emaSlow[i];
    const rsi = rsiArr[i];
    const atr = atrArr[i];
    if (f == null || s == null || rsi == null || !atr) continue;

    const wantBull = f > s && candles[i].close > s;
    const wantBear = f < s && candles[i].close < s;
    if (!wantBull && !wantBear) continue;

    if (wantBull && (rsi < 40 || rsi > 68)) continue;
    if (wantBear && (rsi < 32 || rsi > 60)) continue;

    const htfAligned = wantBull ? biasH4 === 1 && biasH1 === 1 : biasH4 === -1 && biasH1 === -1;

    const fibo = detectStructuralFibo(candles, atrArr, 3, 80, i);
    if (!fibo) continue;

    const touchLow = Math.min(candles[i].low, candles[i - 1].low);
    const touchHigh = Math.max(candles[i].high, candles[i - 1].high);
    const close = candles[i].close;
    const getLv = (arr, r) => arr.find((x) => Math.abs(x.ratio - r) < 0.001).price;

    let setupTag = null;
    if (wantBull) {
      const p618 = getLv(fibo.bullLevels, 0.618);
      const p700 = getLv(fibo.bullLevels, 0.7);
      const p786 = getLv(fibo.bullLevels, 0.786);
      const p382 = getLv(fibo.bullLevels, 0.382);

      const pa = checkPA3(candles, i, true);
      if (pa && touchLow <= p618 && touchHigh >= p700 && close >= p786 && close <= p382) {
        setupTag = `FIBO+Enter618+${pa}`;
      }
      if (!setupTag && candles[i].close > candles[i].open) {
        let tapped = false;
        for (let t = i - 1; t >= Math.max(2, i - 12); t--) {
          if (candles[t].low <= p618 && candles[t].high >= p700 && candles[t].close >= p786) {
            tapped = true;
            break;
          }
        }
        if (tapped) {
          for (let k = i - 1; k >= Math.max(3, i - 7); k--) {
            if (candles[k].low > candles[k - 2].high && candles[k - 1].close > candles[k - 1].open) {
              const fTop = candles[k].low;
              const fBot = candles[k - 2].high;
              if (candles[i].low <= fTop && candles[i].close >= fBot) {
                setupTag = "MSS+FVG+Enter618";
                break;
              }
            }
          }
        }
      }
      if (setupTag) {
        signals.push({
          index: i,
          time: candles[i].time,
          dir: "BUY",
          entry: close,
          sl: close - 500 * ptUnit,
          tp1: close + 500 * ptUnit,
          beSL: close + 100 * ptUnit,
          tp: close + 1000 * ptUnit,
          rr: 2.0,
          tag: setupTag,
          htfAligned,
        });
        lastSigIdx = i;
      }
    } else {
      const p618 = getLv(fibo.bearLevels, 0.618);
      const p700 = getLv(fibo.bearLevels, 0.7);
      const p786 = getLv(fibo.bearLevels, 0.786);
      const p382 = getLv(fibo.bearLevels, 0.382);

      const pa = checkPA3(candles, i, false);
      if (pa && touchHigh >= p618 && touchLow <= p700 && close <= p786 && close >= p382) {
        setupTag = `FIBO+Enter618+${pa}`;
      }
      if (!setupTag && candles[i].close < candles[i].open) {
        let tapped = false;
        for (let t = i - 1; t >= Math.max(2, i - 12); t--) {
          if (candles[t].high >= p618 && candles[t].low <= p700 && candles[t].close <= p786) {
            tapped = true;
            break;
          }
        }
        if (tapped) {
          for (let k = i - 1; k >= Math.max(3, i - 7); k--) {
            if (candles[k].high < candles[k - 2].low && candles[k - 1].close < candles[k - 1].open) {
              const fTop = candles[k - 2].low;
              const fBot = candles[k].high;
              if (candles[i].high >= fBot && candles[i].close <= fTop) {
                setupTag = "MSS+FVG+Enter618";
                break;
              }
            }
          }
        }
      }
      if (setupTag) {
        signals.push({
          index: i,
          time: candles[i].time,
          dir: "SELL",
          entry: close,
          sl: close + 500 * ptUnit,
          tp1: close - 500 * ptUnit,
          beSL: close - 100 * ptUnit,
          tp: close - 1000 * ptUnit,
          rr: 2.0,
          tag: setupTag,
          htfAligned,
        });
        lastSigIdx = i;
      }
    }
  }
  return signals;
}

// =========================================================================
// Smart HTF Bias Loader (Caches H1 every 1h & H4 every 4h -> ~318 calls/day!)
// =========================================================================
async function resolveHTFBias(state, symbol, useTD, tdKey) {
  const nowSec = Math.floor(Date.now() / 1000);
  const h1Bucket = Math.floor(nowSec / 3600);
  const h4Bucket = Math.floor(nowSec / 14400);

  const cache = state.htfCache && state.htfCache.symbol === symbol ? { ...state.htfCache } : { symbol };
  let cacheUpdated = false;

  if (cache.h1Bucket !== h1Bucket || typeof cache.biasH1 !== "number") {
    const h1 = useTD ? await fetchTwelveData(symbol, "1h", 75, tdKey) : await fetchBinance(symbol, "1h", 90);
    cache.biasH1 = getEMATrendBias(h1, 20, 50);
    cache.h1Bucket = h1Bucket;
    cacheUpdated = true;
    console.log(`Refreshed H1 Bias -> ${biasLabel(cache.biasH1)}`);
  }

  if (cache.h4Bucket !== h4Bucket || typeof cache.biasH4 !== "number") {
    const h4 = useTD ? await fetchTwelveData(symbol, "4h", 75, tdKey) : await fetchBinance(symbol, "4h", 90);
    cache.biasH4 = getEMATrendBias(h4, 20, 50);
    cache.h4Bucket = h4Bucket;
    cacheUpdated = true;
    console.log(`Refreshed H4 Bias -> ${biasLabel(cache.biasH4)}`);
  }

  if (cacheUpdated) {
    state.htfCache = cache;
  }

  return { biasH4: cache.biasH4, biasH1: cache.biasH1, cacheUpdated };
}

// =========================================================================
// Discord Webhook Sender
// =========================================================================
async function sendDiscord(webhookUrl, payload) {
  if (!webhookUrl) throw new Error("Missing DISCORD_WEBHOOK secret");
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Discord HTTP ${res.status}: ${txt}`);
  }
}

async function sendTestAlert(webhookUrl, symbol, useTD) {
  await sendDiscord(webhookUrl, {
    username: "SMC 24/7 Cloud Bot",
    embeds: [
      {
        title: `✅ เชื่อมต่อบอท 24 ชม. (ทุก 5 นาที) สำเร็จ! · ${symbol}`,
        description: [
          "บอทคลาวด์ **SMC v2.34** พร้อมสแกนทุก **5 นาที** ตลอดทั้งวัน (แม้ปิดคอม) แล้วครับ!",
          "",
          `• **แหล่งราคา**: ${useTD ? "Twelve Data (XAU/USD แท้ · แคช H1/H4 ~318/800 ครั้ง/วัน)" : "Binance (PAXGUSDT 24/7)"}`,
          "• **แผนความเสี่ยง**: SL `-500 จุด ($5)` | TP `+1,000 จุด ($10)`",
          "• **แผนกันทุนไวทุก 5 นาที**: เมื่อบวกถึง `+500 จุด` จะเด้งเตือนเลื่อน SL กันทุน `+100 จุด` (และเตือนให้ปิดทันทีถ้าทรงกราฟเริ่มไม่ดี)",
        ].join("\n"),
        color: 0xf5c542,
        footer: { text: `SMC v2.34 Cloud Bot (5m) • เวลาไทย ${formatTHTime(Math.floor(Date.now() / 1000))}` },
      },
    ],
  });
}

// =========================================================================
// Track Active Trade Lifecycle Every 5 Minutes (BE +500->+100 / Smart Exit / TP / SL)
// =========================================================================
async function checkActiveTrade(state, m15, rsiArr, ema20Arr, symbol, webhookUrl) {
  const tr = state.activeTrade;
  if (!tr) return false;

  const ptUnit = getFixedPointUnit(symbol);
  const lastClosedIdx = m15.length - 2;
  const closedBar = m15[lastClosedIdx];
  const liveBar = m15[m15.length - 1];
  const isBuy = tr.dir === "BUY";

  // Inspect candles AFTER entry candle (including live forming M15 candle for 5-min fast detection!)
  const barsSince = m15.filter((b) => b.time > tr.time);
  if (!barsSince.length) return false;

  const maxHigh = Math.max(...barsSince.map((b) => b.high));
  const minLow = Math.min(...barsSince.map((b) => b.low));
  const currentSL = tr.beMoved ? tr.beSL : tr.sl;
  const latestPrice = liveBar ? liveBar.close : closedBar.close;

  // 1. Check TP Hit (+1,000 pts)
  const hitTP = isBuy ? maxHigh >= tr.tp : minLow <= tr.tp;
  if (hitTP) {
    await sendDiscord(webhookUrl, {
      username: "SMC 24/7 Cloud Bot",
      embeds: [
        {
          title: `🎯 HIT TP (+1,000 จุด!) · ${symbol} (${tr.dir})`,
          description: `ออเดอร์ **${tr.dir}** จากราคา **${fmt(tr.entry, symbol)}** ชนเป้า **TP ${fmt(tr.tp, symbol)} (+1,000 จุด)** เรียบร้อยครับ!`,
          color: 0x22c55e,
          footer: { text: `SMC v2.34 Cloud Bot • เวลาไทย ${formatTHTime(Math.floor(Date.now() / 1000))}` },
        },
      ],
    });
    state.activeTrade = null;
    return true;
  }

  // 2. Check Breakeven Trigger (+500 pts -> Lock +100 pts)
  const reachedBE = isBuy ? maxHigh >= tr.tp1 : minLow <= tr.tp1;
  if (!tr.beMoved && reachedBE) {
    tr.beMoved = true;
    const badNow = closedBar.time > tr.time && isAdverseMomentum(m15, lastClosedIdx, isBuy, rsiArr, ema20Arr);
    if (badNow) tr.warnedBad = true;

    await sendDiscord(webhookUrl, {
      username: "SMC 24/7 Cloud Bot",
      embeds: [
        {
          title: `🛡️ กำไรทะลุ +500 จุดแล้ว! · ${symbol} (${tr.dir})`,
          description: [
            `ราคาวิ่งถึงเป้ากันทุน **${fmt(tr.tp1, symbol)} (+500 จุด)** แล้ว (ราคาล่าสุด: **${fmt(latestPrice, symbol)}**)`,
            `✅ **แนะนำ**: เลื่อน SL มากันทุน **+100 จุด** ที่ราคา **${fmt(tr.beSL, symbol)}**`,
            badNow
              ? "⚠️ **เตือนทรงกราฟ**: แท่ง M15 ล่าสุดเริ่มมีแรงสวนกลับ — **พิจารณาปิดเก็บกำไร +500 จุดตอนนี้ได้เลยครับ!**"
              : "📈 **ทรงกราฟยังดี**: ถือรันต่อด้วย SL กันทุน `+100 จุด` ลุ้น TP **`+1,000 จุด`** ที่ **" +
                fmt(tr.tp, symbol) +
                "**",
          ].join("\n"),
          color: badNow ? 0xf59e0b : 0x38bdf8,
          footer: { text: `SMC v2.34 Cloud Bot • เวลาไทย ${formatTHTime(Math.floor(Date.now() / 1000))}` },
        },
      ],
    });
    return true;
  }

  // 3. Check Smart Early Exit warning if already past +500 pts and momentum just turned bad
  const liveProfitPts = (isBuy ? latestPrice - tr.entry : tr.entry - latestPrice) / ptUnit;
  if (tr.beMoved && !tr.warnedBad && liveProfitPts >= 450 && closedBar.time > tr.time) {
    if (isAdverseMomentum(m15, lastClosedIdx, isBuy, rsiArr, ema20Arr)) {
      tr.warnedBad = true;
      await sendDiscord(webhookUrl, {
        username: "SMC 24/7 Cloud Bot",
        embeds: [
          {
            title: `⚠️ แนวโน้มเริ่มไม่ดี (บวกอยู่ +${Math.round(liveProfitPts)} จุด) · ${symbol}`,
            description: [
              `ออเดอร์ **${tr.dir}** จาก **${fmt(tr.entry, symbol)}** (ราคาล่าสุด **${fmt(latestPrice, symbol)}**)`,
              "แท่ง M15 ล่าสุดเกิดสัญญาณกลับตัว/แรงตก — **แนะนำปิดทำกำไรตอนนี้เลย** หรือปล่อยให้ชนกันทุน +100 จุดที่ **" +
                fmt(tr.beSL, symbol) +
                "**",
            ].join("\n"),
            color: 0xf59e0b,
            footer: { text: `SMC v2.34 Cloud Bot • เวลาไทย ${formatTHTime(Math.floor(Date.now() / 1000))}` },
          },
        ],
      });
      return true;
    }
  }

  // 4. Check SL Hit (either -500 pts or BE +100 pts)
  const hitSL = isBuy ? minLow <= currentSL : maxHigh >= currentSL;
  if (hitSL) {
    const isBEWin = Boolean(tr.beMoved);
    await sendDiscord(webhookUrl, {
      username: "SMC 24/7 Cloud Bot",
      embeds: [
        {
          title: isBEWin
            ? `✅ ชน SL กันทุน (+100 จุด) · ${symbol} (${tr.dir})`
            : `🛑 ชน SL (-500 จุด) · ${symbol} (${tr.dir})`,
          description: isBEWin
            ? `ออเดอร์ **${tr.dir}** จาก **${fmt(tr.entry, symbol)}** ชนจุดกันทุน **${fmt(currentSL, symbol)} (+100 จุด)** ปิดบวกเล็กน้อยไม่ขาดทุนครับ`
            : `ออเดอร์ **${tr.dir}** จาก **${fmt(tr.entry, symbol)}** ชน SL **${fmt(currentSL, symbol)} (-500 จุด)** รอรอบโครงสร้างใหม่ครับ`,
          color: isBEWin ? 0x14b8a6 : 0xef4444,
          footer: { text: `SMC v2.34 Cloud Bot • เวลาไทย ${formatTHTime(Math.floor(Date.now() / 1000))}` },
        },
      ],
    });
    state.activeTrade = null;
    return true;
  }

  // Expire stale tracked trade after 12 hours
  if (Math.floor(Date.now() / 1000) - tr.time > 12 * 3600) {
    state.activeTrade = null;
    return true;
  }

  return false;
}

// =========================================================================
// Main Entrypoint
// =========================================================================
async function main() {
  const webhookUrl = (process.env.DISCORD_WEBHOOK || "").trim();
  const tdKey = (process.env.TWELVEDATA_KEY || "").trim();
  const useTD = Boolean(tdKey);
  const symbol = (process.env.SYMBOL || (useTD ? "XAU/USD" : "PAXGUSDT")).trim();
  const mssOnly = String(process.env.MSS_ONLY || "false").toLowerCase() === "true";

  if (!webhookUrl) {
    console.error("ERROR: DISCORD_WEBHOOK is not set in GitHub Secrets / Environment.");
    process.exit(1);
  }

  if (MODE === "test") {
    console.log(`Sending test Discord alert for ${symbol}...`);
    await sendTestAlert(webhookUrl, symbol, useTD);
    console.log("Test alert sent successfully!");
    return;
  }

  // Skip weekends for Spot Gold/Forex to save Twelve Data quota
  if (useTD && !FORCE_SEND && isSpotMarketClosedNow()) {
    console.log("Spot Gold market is closed (weekend). Skipping scan to save API quota.");
    return;
  }

  console.log(`Scanning ${symbol} (5-min cycle · HTF cached) via ${useTD ? "Twelve Data" : "Binance 24/7"}...`);

  const state = loadState();
  let changed = false;

  // 1. Fetch M15 (1 call per 5-min run = 288/day) + cached H1/H4 (+24/+6 = ~318/day total!)
  const m15 = useTD
    ? await fetchTwelveData(symbol, "15min", 120, tdKey)
    : await fetchBinance(symbol, "15m", 140);

  if (!m15 || m15.length < 60) {
    console.log("Not enough M15 candles returned.");
    return;
  }

  const { biasH4, biasH1, cacheUpdated } = await resolveHTFBias(state, symbol, useTD, tdKey);
  if (cacheUpdated) changed = true;

  const ema20 = calcEMA(m15, 20);
  const ema50 = calcEMA(m15, 50);
  const rsi = calcRSI(m15, 14);
  const atr = calcATR(m15, 14);

  // 2. Check active tracked trade first (BE +500->+100 / Smart Exit / TP / SL)
  const tradeUpdated = await checkActiveTrade(state, m15, rsi, ema20, symbol, webhookUrl);
  if (tradeUpdated) changed = true;

  // 3. Scan for new M15 signals
  const signals = scanSignals(m15, ema20, ema50, rsi, atr, { symbol, biasH4, biasH1 });
  const latestSig = signals.length ? signals[signals.length - 1] : null;
  const lastClosedIdx = m15.length - 2;

  console.log(
    `Latest M15 close: ${fmt(m15[lastClosedIdx].close, symbol)} | H4: ${biasLabel(biasH4)} | H1: ${biasLabel(
      biasH1
    )} | Signals found: ${signals.length}`
  );

  if (latestSig) {
    const sigKey = `${symbol}|${latestSig.dir}|${latestSig.time}`;
    const isFresh = latestSig.index >= lastClosedIdx - 1;
    const passMSS = !mssOnly || latestSig.tag.includes("MSS");
    const alreadySent = state.sentKeys.includes(sigKey);

    if ((isFresh || FORCE_SEND) && passMSS && (!alreadySent || FORCE_SEND)) {
      const isBuy = latestSig.dir === "BUY";
      await sendDiscord(webhookUrl, {
        username: "SMC 24/7 Cloud Bot",
        embeds: [
          {
            title: `${isBuy ? "🟢 ▲ BUY SIGNAL" : "🔴 ▼ SELL SIGNAL"} · ${symbol} (M15) ${
              latestSig.htfAligned ? "⭐ A+ ตามเทรนด์ใหญ่" : "⚡ เทรดสั้น M15"
            }`,
            color: isBuy ? 0x26a69a : 0xef5350,
            fields: [
              { name: "Setup", value: `\`${latestSig.tag}\``, inline: false },
              { name: "Entry", value: `**${fmt(latestSig.entry, symbol)}**`, inline: true },
              { name: "SL (-500 จุด)", value: `**${fmt(latestSig.sl, symbol)}**`, inline: true },
              { name: "TP (+1,000 จุด)", value: `**${fmt(latestSig.tp, symbol)}**`, inline: true },
              {
                name: "🛡️ แผนกันทุน (+500 จุด)",
                value: `ถึง **${fmt(latestSig.tp1, symbol)}** → เลื่อน SL กันทุน **+100 จุด** ที่ **${fmt(
                  latestSig.beSL,
                  symbol
                )}** *(หรือปิดทำกำไรเลยถ้าทรงไม่ดี)*`,
                inline: false,
              },
              { name: "R:R", value: "1 : 2.0", inline: true },
              { name: "Trend H4 / H1", value: `H4: ${biasLabel(biasH4)} | H1: ${biasLabel(biasH1)}`, inline: true },
            ],
            footer: { text: `SMC v2.34 24/7 Cloud Bot (5m) • เวลาไทย ${formatTHTime(latestSig.time)}` },
          },
        ],
      });

      if (!alreadySent) state.sentKeys.push(sigKey);
      state.activeTrade = {
        dir: latestSig.dir,
        time: latestSig.time,
        entry: latestSig.entry,
        sl: latestSig.sl,
        tp1: latestSig.tp1,
        beSL: latestSig.beSL,
        tp: latestSig.tp,
        beMoved: false,
        warnedBad: false,
      };
      changed = true;
      console.log(`SENT DISCORD ALERT: ${sigKey}`);
    } else {
      console.log(
        `No new alert sent (latest=${sigKey}, isFresh=${isFresh}, alreadySent=${alreadySent}, passMSS=${passMSS}).`
      );
    }
  }

  if (changed) {
    saveState(state);
    console.log("Updated state.json.");
  }
}

main().catch((err) => {
  console.error("BOT ERROR:", err.message);
  process.exit(1);
});
