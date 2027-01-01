#!/usr/bin/env node
// =========================================================================
// SMC + Fibo v2.53 — 24/7 Cloud Bot (Mode 1A No Counter-H4 + Strict A+/Limit + Fast 3m + Sniper + SL Memory!)
// Zero npm dependencies! Runs every 5 minutes via cron-job.org -> GitHub Actions (Public = Unlimited Free).
//
// Full SMC Entry Engine (M15 + H4/H1 HTF Trend Grade):
//  - Detects real Swing Structure: CHoCH (Change of Character / MSS) & BOS
//  - Detects Liquidity Sweep / Inducement (IDM) stop-hunt wicks!
//  - Detects unmitigated Order Blocks (OB) & Fair Value Gaps (FVG)
//  - Detects Custom Fibonacci Enter Zone (61.8% - 70.0%) + 3-Pattern PA
//  - Pre-Alert Pending Limit notifications (150-650 pts BEFORE zone) + Auto Cancel Alert if expired/missed!
//  - Anti-Chase Guard (warns NOT to chase if live price already ran >200 pts past Entry!)
//  - Mode B Lock: locked until open trade reaches TP1 (+500), then unlocks new zones >= 400 pts away (max 2)
//  - Rollover Spread Guard: pauses NEW entries 03:45-06:00 TH (wide gold spreads), still tracks active trades
//  - Daily 23:30 TH Summary & Win/Loss Rate + Auto USD High-Impact News Filter (±30 min)
//
// Quota Math (Twelve Data Free Tier = 800 calls/day):
//  - M15 fetch every 5 min:   288 calls/day
//  - H1  fetch every 1 hour:   24 calls/day (cached in state.json)
//  - H4  fetch every 4 hours:   6 calls/day (cached in state.json)
//  - TOTAL:                  ~318 calls/day (~40% of free 800/day quota!)
//
// Exact Risk Plan:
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
      // Backward-compatible migration from single activeTrade -> activeTrades[]
      let activeTrades = Array.isArray(raw.activeTrades) ? raw.activeTrades : [];
      if (!activeTrades.length && raw.activeTrade) {
        activeTrades = [raw.activeTrade];
      }
      const stats = raw.stats && typeof raw.stats === "object"
        ? {
            tp: Number(raw.stats.tp) || 0,
            be: Number(raw.stats.be) || 0,
            sl: Number(raw.stats.sl) || 0,
            netPts: Number(raw.stats.netPts) || 0,
          }
        : { tp: 0, be: 0, sl: 0, netPts: 0 };
      const dailyStats = raw.dailyStats && typeof raw.dailyStats === "object"
        ? {
            dateTH: raw.dailyStats.dateTH || null,
            signals: Number(raw.dailyStats.signals) || 0,
            tp: Number(raw.dailyStats.tp) || 0,
            be: Number(raw.dailyStats.be) || 0,
            sl: Number(raw.dailyStats.sl) || 0,
            netPts: Number(raw.dailyStats.netPts) || 0,
            reportSent: Boolean(raw.dailyStats.reportSent),
          }
        : null;
      const sentKeys = Array.isArray(raw.sentKeys) ? raw.sentKeys.slice(-80) : [];
      const cancelledSeqs = Array.isArray(raw.cancelledSeqs) ? raw.cancelledSeqs.slice(-40) : [];
      let repaired = false;
      activeTrades = activeTrades.slice(-2).map((tr) => {
        if (!tr || typeof tr !== "object") return tr;
        let repairedTime = Number(tr.time);
        if (!Number.isFinite(repairedTime) || repairedTime <= 0) {
          repaired = true;
          for (let k = sentKeys.length - 1; k >= 0; k--) {
            const parts = String(sentKeys[k]).split("|");
            if (parts.length >= 3 && parts[1] === tr.dir && Number.isFinite(Number(parts[2]))) {
              repairedTime = Number(parts[2]);
              break;
            }
          }
          if (!Number.isFinite(repairedTime) || repairedTime <= 0) {
            repairedTime = Number(tr.createdBarTime) || Number(tr.createdAt) || Math.floor(Date.now() / 1000);
          }
          console.warn(`Self-healed missing trade.time for [ไม้ #${tr.seq || "?"}] -> ${repairedTime}`);
        }
        const cleaned = {
          id: tr.id || `HEALED|${tr.dir}|${repairedTime}`,
          seq: Number(tr.seq) || 0,
          source: tr.source || "SIGNAL",
          tag: tr.tag || "SMC",
          dir: tr.dir,
          time: repairedTime,
          entry: Number(tr.entry),
          sl: Number(tr.sl),
          tp1: Number(tr.tp1),
          beSL: Number(tr.beSL),
          tp: Number(tr.tp),
          beMoved: Boolean(tr.beMoved),
          warnedBad: Boolean(tr.warnedBad),
        };
        if (tr.beMovedTime && Number.isFinite(Number(tr.beMovedTime))) cleaned.beMovedTime = Number(tr.beMovedTime);
        if (tr.filledAtSec && Number.isFinite(Number(tr.filledAtSec))) cleaned.filledAtSec = Number(tr.filledAtSec);
        if (tr.justFilled) cleaned.justFilled = true;
        if (tr.gradeKey) cleaned.gradeKey = tr.gradeKey;
        if (tr.setupType) cleaned.setupType = tr.setupType;
        if (typeof tr.htfAligned === "boolean") cleaned.htfAligned = tr.htfAligned;
        if (tr.session) cleaned.session = tr.session;
        if (tr.openedAt && Number.isFinite(Number(tr.openedAt))) cleaned.openedAt = Number(tr.openedAt);
        return cleaned;
      });
      const sniperStats =
        raw.sniperStats && typeof raw.sniperStats === "object"
          ? {
              tp1: Number(raw.sniperStats.tp1) || 0,
              tp2: Number(raw.sniperStats.tp2) || 0,
              tp3: Number(raw.sniperStats.tp3) || 0,
              sl: Number(raw.sniperStats.sl) || 0,
              netPts: Number(raw.sniperStats.netPts) || 0,
            }
          : { tp1: 0, tp2: 0, tp3: 0, sl: 0, netPts: 0 };
      const slMemory = normalizeSLMemory(raw.slMemory);
      return {
        sentKeys,
        sentPreKeys: Array.isArray(raw.sentPreKeys) ? raw.sentPreKeys.slice(-60) : [],
        cancelledSeqs,
        activeTrades, // v2.49 Mode B: max 2 (1 risk-free TP1+ runner + 1 new trade >=400 pts away)
        pendingLimits: Array.isArray(raw.pendingLimits) ? raw.pendingLimits.slice(-1) : [],
        tradeSeq: Number(raw.tradeSeq) || (stats.tp + stats.be + stats.sl),
        lastClosed: raw.lastClosed || null,
        stats,
        dailyStats,
        sniperTrade: raw.sniperTrade || null,
        sniperSeq: Number(raw.sniperSeq) || (sniperStats.tp1 + sniperStats.tp2 + sniperStats.tp3 + sniperStats.sl),
        sniperSentKeys: Array.isArray(raw.sniperSentKeys) ? raw.sniperSentKeys.slice(-40) : [],
        sniperLastClosed: raw.sniperLastClosed || null,
        sniperStats,
        slMemory,
        htfCache: raw.htfCache || null,
        newsCache: raw.newsCache || null,
        statsMessageId: raw.statsMessageId || null,
        statsBoardHash: raw.statsBoardHash || null,
        lastUpdatedTH: raw.lastUpdatedTH || null,
        _repaired: repaired,
      };
    }
  } catch (err) {
    console.warn("Could not read state.json, starting fresh:", err.message);
  }
  return {
    sentKeys: [],
    sentPreKeys: [],
    cancelledSeqs: [],
    activeTrades: [],
    pendingLimits: [],
    tradeSeq: 0,
    lastClosed: null,
    stats: { tp: 0, be: 0, sl: 0, netPts: 0 },
    dailyStats: null,
    sniperTrade: null,
    sniperSeq: 0,
    sniperSentKeys: [],
    sniperLastClosed: null,
    sniperStats: { tp1: 0, tp2: 0, tp3: 0, sl: 0, netPts: 0 },
    slMemory: normalizeSLMemory(null),
    htfCache: null,
    newsCache: null,
    statsMessageId: null,
    statsBoardHash: null,
    lastUpdatedTH: null,
    _repaired: false,
  };
}

function saveState(st) {
  const payload = {
    sentKeys: (st.sentKeys || []).slice(-80),
    sentPreKeys: (st.sentPreKeys || []).slice(-60),
    cancelledSeqs: (st.cancelledSeqs || []).slice(-40),
    activeTrades: (st.activeTrades || []).slice(-2),
    pendingLimits: (st.pendingLimits || []).slice(-1),
    tradeSeq: Number(st.tradeSeq) || 0,
    lastClosed: st.lastClosed || null,
    stats: st.stats || { tp: 0, be: 0, sl: 0, netPts: 0 },
    dailyStats: st.dailyStats || null,
    sniperTrade: st.sniperTrade || null,
    sniperSeq: Number(st.sniperSeq) || 0,
    sniperSentKeys: (st.sniperSentKeys || []).slice(-40),
    sniperLastClosed: st.sniperLastClosed || null,
    sniperStats: st.sniperStats || { tp1: 0, tp2: 0, tp3: 0, sl: 0, netPts: 0 },
    slMemory: normalizeSLMemory(st.slMemory),
    htfCache: st.htfCache || null,
    newsCache: st.newsCache || null,
    statsMessageId: st.statsMessageId || null,
    statsBoardHash: st.statsBoardHash || null,
    lastUpdatedTH: formatTHTime(Math.floor(Date.now() / 1000)),
  };
  fs.writeFileSync(STATE_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");
}

// =========================================================================
// NEW v2.49: 🧠 SL Post-Mortem Analyzer & Smart Advisory Memory (Zero Auto-Ban!)
// =========================================================================
function normalizeSLMemory(raw) {
  const m = raw && typeof raw === "object" ? raw : {};
  return {
    byGrade: m.byGrade && typeof m.byGrade === "object" ? { ...m.byGrade } : {},
    bySetup: m.bySetup && typeof m.bySetup === "object" ? { ...m.bySetup } : {},
    bySession: m.bySession && typeof m.bySession === "object" ? { ...m.bySession } : {},
    byReason: m.byReason && typeof m.byReason === "object" ? { ...m.byReason } : {},
    recentSLs: Array.isArray(m.recentSLs) ? m.recentSLs.slice(-15) : [],
  };
}

function getTHSession(unixSec = Math.floor(Date.now() / 1000)) {
  const { hour } = getTHNowParts(unixSec * 1000);
  if (hour >= 6 && hour < 14) return "ASIA";
  if (hour >= 14 && hour < 19) return "LONDON";
  return "NY";
}

function sessionLabelTH(sess) {
  if (sess === "ASIA") return "เอเชีย (06–14 น.)";
  if (sess === "LONDON") return "ลอนดอน (14–19 น.)";
  return "นิวยอร์ก (19–04 น.)";
}

function gradeLabelTH(g) {
  if (g === "S+") return "🔥 S+";
  if (g === "A+") return "⭐ A+";
  if (g === "SMC_M15") return "🔥 SMC M15";
  if (g === "SHORT_M15") return "⚡ สั้น M15";
  if (g === "PRE_LIMIT") return "⏳ Limit";
  return g || "ทั่วไป";
}

function setupLabelTH(st) {
  const map = {
    BOS_OB_FVG: "CHoCH/BOS + OB/FVG",
    SWEEP_PA: "Sweep + แท่งกลับตัว",
    OB_PA: "OB + แท่งกลับตัว",
    FVG_FIBO: "FVG + Fibo618",
    FIBO_PA: "Fibo618 + PA",
    PRE_LIMIT: "Pre-Alert Limit",
  };
  return map[st] || st || "SMC";
}

function reasonLabelTH(code) {
  const map = {
    COUNTER_TREND: "สวนเทรนด์ใหญ่ H4/H1",
    FAST_REVERSAL: "โดนรถไฟชน/แรงสวนแรงจัด (<30 นาที)",
    STOP_HUNT: "โดนไส้กวาดหลอก (Stop Hunt)",
    LOW_CONFLUENCE: "องค์ประกอบ SMC น้อย (ไม่มี OB/FVG)",
    NORMAL_SL: "ตลาดเปลี่ยนโครงสร้างปกติ",
  };
  return map[code] || code;
}

function classifySetupType(tag, source) {
  const t = String(tag || "");
  if (source === "LIMIT" || t.startsWith("PreLimit")) return "PRE_LIMIT";
  if ((t.includes("BOS") || t.includes("CHoCH")) && (t.includes("OB") || t.includes("FVG"))) return "BOS_OB_FVG";
  if (t.includes("Sweep")) return "SWEEP_PA";
  if (t.includes("OB")) return "OB_PA";
  if (t.includes("FVG")) return "FVG_FIBO";
  if (t.includes("FIBO618")) return "FIBO_PA";
  return "SMC_OTHER";
}

function classifyGradeKey(htfAligned, score, isLimit = false, hasZone = true) {
  if (isLimit) return htfAligned && score >= 3 ? "S+" : "PRE_LIMIT";
  if (htfAligned && score >= 3) return "S+";
  if (htfAligned && score >= 2 && hasZone) return "A+";
  if (score >= 3) return "SMC_M15";
  return "SHORT_M15";
}

function analyzeSLCause(tr, hitBar, nowSec, ptUnit) {
  const reasons = [];
  const isBuy = tr.dir === "BUY";
  const openSec = tr.openedAt || tr.filledAtSec || tr.time || nowSec;
  const durationMin = Math.max(1, Math.round((nowSec - openSec) / 60));
  const setupType = tr.setupType || classifySetupType(tr.tag, tr.source);

  if (tr.htfAligned === false) {
    reasons.push({ code: "COUNTER_TREND", text: "⚠️ **สวนเทรนด์ใหญ่ H4/H1** (ความเสี่ยงโดนตบกลับตามเทรนด์หลักสูง)" });
  }
  if (hitBar) {
    const oppBodyPts = Math.round(((isBuy ? hitBar.open - hitBar.close : hitBar.close - hitBar.open)) / ptUnit);
    const wickedOnly = isBuy ? hitBar.low <= tr.sl && hitBar.close > tr.sl : hitBar.high >= tr.sl && hitBar.close < tr.sl;
    if (wickedOnly) {
      reasons.push({ code: "STOP_HUNT", text: "💎 **โดนไส้กวาดหลอก (Stop Hunt)** — ไส้แทงทะลุ SL แล้วปิดกลับเข้าโซนเดิม" });
    }
    if (durationMin <= 30 || oppBodyPts >= 450) {
      reasons.push({
        code: "FAST_REVERSAL",
        text: `⚡ **โดนแรงสวนแรงจัด** (ชน SL ไวใน ~${durationMin} นาที${oppBodyPts >= 450 ? ` · แท่งสวนยาว ${oppBodyPts} จุด` : ""})`,
      });
    }
  } else if (durationMin <= 30) {
    reasons.push({ code: "FAST_REVERSAL", text: `⚡ **โดนแรงสวนแรงจัด** (ชน SL ไวใน ~${durationMin} นาที)` });
  }
  if (setupType === "FIBO_PA" || (setupType === "SWEEP_PA" && !String(tr.tag || "").includes("OB") && !String(tr.tag || "").includes("FVG"))) {
    reasons.push({ code: "LOW_CONFLUENCE", text: "🧩 **องค์ประกอบ SMC น้อย** (ไม่มีโซน OB/FVG หนุนหลัง)" });
  }
  if (!reasons.length) {
    reasons.push({ code: "NORMAL_SL", text: "📉 **ตลาดเปลี่ยนโครงสร้างปกติ** (SL ตามแผนบริหารความเสี่ยง)" });
  }
  return { reasons, primaryCode: reasons[0].code, durationMin, setupType };
}

function recordTradeMemory(state, tr, isWin, slAnalysis = null, nowSec = Math.floor(Date.now() / 1000)) {
  if (!state.slMemory) state.slMemory = normalizeSLMemory(null);
  const mem = state.slMemory;
  const setupType = tr.setupType || classifySetupType(tr.tag, tr.source);
  const gradeKey = tr.gradeKey || (tr.source === "LIMIT" ? "PRE_LIMIT" : "SMC_M15");
  const session = tr.session || getTHSession(tr.openedAt || tr.time || nowSec);

  const bump = (bucket, key) => {
    if (!bucket[key]) bucket[key] = { w: 0, l: 0 };
    if (isWin) bucket[key].w += 1;
    else bucket[key].l += 1;
  };
  bump(mem.byGrade, gradeKey);
  bump(mem.bySetup, setupType);
  bump(mem.bySession, session);

  if (!isWin && slAnalysis) {
    for (const r of slAnalysis.reasons) {
      mem.byReason[r.code] = (mem.byReason[r.code] || 0) + 1;
    }
    mem.recentSLs.push({
      dir: tr.dir,
      setupType,
      gradeKey,
      session,
      reason: slAnalysis.primaryCode,
      time: nowSec,
    });
    mem.recentSLs = mem.recentSLs.slice(-15);
  }
}

function buildMemoryAdvisoryField(state, { dir, setupType, gradeKey, session, nowSec }) {
  const mem = state.slMemory;
  if (!mem) return null;
  const warnings = [];
  const positives = [];

  // 1. Recent 3-hour SL streak warning (same direction or same setup)
  const cutoff = nowSec - 3 * 3600;
  const recentSameDir = (mem.recentSLs || []).filter((x) => x.time >= cutoff && x.dir === dir);
  if (recentSameDir.length >= 2) {
    warnings.push(
      `🚨 **ฝั่ง ${dir} เพิ่งโดน SL ติดกัน ${recentSameDir.length} ไม้ใน 3 ชม. ล่าสุด** *(ระวังตลาดกำลังสวนทาง — ลด Lot หรือรอตลาดนิ่งก่อนได้)*`
    );
  }

  // 2. Historical Setup Win Rate check (>= 4 closed samples)
  const stRec = mem.bySetup && mem.bySetup[setupType];
  if (stRec && stRec.w + stRec.l >= 4) {
    const tot = stRec.w + stRec.l;
    const wr = Math.round((stRec.w / tot) * 100);
    if (wr < 50) {
      warnings.push(`📉 รูปแบบ **${setupLabelTH(setupType)}** ชนะแค่ **${stRec.w}/${tot} ไม้ (${wr}%)** — แนะนำลด Lot หรือข้ามได้`);
    } else if (wr >= 70) {
      positives.push(`💪 รูปแบบ **${setupLabelTH(setupType)}** สถิติดี: ชนะ **${stRec.w}/${tot} ไม้ (${wr}%)**`);
    }
  }

  // 3. Historical Grade Win Rate check (>= 4 closed samples)
  const grRec = mem.byGrade && mem.byGrade[gradeKey];
  if (grRec && grRec.w + grRec.l >= 4) {
    const tot = grRec.w + grRec.l;
    const wr = Math.round((grRec.w / tot) * 100);
    if (wr < 50) {
      warnings.push(`⚠️ เกรด **${gradeLabelTH(gradeKey)}** ชนะแค่ **${grRec.w}/${tot} ไม้ (${wr}%)**`);
    } else if (wr >= 70 && !positives.length) {
      positives.push(`⭐ เกรด **${gradeLabelTH(gradeKey)}** สถิติดี: ชนะ **${grRec.w}/${tot} ไม้ (${wr}%)**`);
    }
  }

  // 4. Historical Session Win Rate check (>= 5 closed samples)
  const ssRec = mem.bySession && mem.bySession[session];
  if (ssRec && ssRec.w + ssRec.l >= 5) {
    const tot = ssRec.w + ssRec.l;
    const wr = Math.round((ssRec.w / tot) * 100);
    if (wr < 45) {
      warnings.push(`🕒 ช่วงเวลา **${sessionLabelTH(session)}** ชนะ **${ssRec.w}/${tot} ไม้ (${wr}%)** — ตลาดช่วงนี้หลอกบ่อย`);
    }
  }

  if (warnings.length) {
    return {
      name: "🧠 คำเตือนจากสมุดความจำ SL (ตัดสินใจเองได้ ไม่ได้แบน)",
      value: warnings.join("\n"),
      inline: false,
    };
  }
  if (positives.length) {
    return {
      name: "🧠 เช็กสถิติความจำ",
      value: positives.join("\n"),
      inline: false,
    };
  }
  return null;
}

function formatMemoryBoardSummary(slMemory) {
  const mem = slMemory || normalizeSLMemory(null);
  const gradeEntries = Object.entries(mem.byGrade || {})
    .filter(([, v]) => (v.w || 0) + (v.l || 0) > 0)
    .sort((a, b) => b[1].w + b[1].l - (a[1].w + a[1].l));
  const reasonEntries = Object.entries(mem.byReason || {})
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1]);

  if (!gradeEntries.length && !reasonEntries.length) {
    return "📝 เริ่มเก็บสถิติแยกเกรด & วิเคราะห์สาเหตุ SL ตั้งแต่ไม้ถัดไป *(แบบสายกลาง: แปะป้ายเตือน ไม่แบนซิกอัตโนมัติ)*";
  }

  const lines = [];
  if (gradeEntries.length) {
    const parts = gradeEntries.slice(0, 4).map(([k, v]) => {
      const tot = v.w + v.l;
      const wr = Math.round((v.w / tot) * 100);
      return `${gradeLabelTH(k)} \`${wr}%\` (${v.w}W/${v.l}L)`;
    });
    lines.push(`📊 **แยกเกรด**: ${parts.join(" | ")}`);
  }
  if (reasonEntries.length) {
    const topR = reasonEntries.slice(0, 2).map(([k, c]) => `${reasonLabelTH(k)} (\`${c}\`)`).join(" · ");
    lines.push(`🔍 **สาเหตุ SL บ่อยสุด**: ${topR}`);
  }
  return lines.join("\n");
}

function getTHNowParts(nowMs = Date.now()) {
  const th = new Date(nowMs + 7 * 3600 * 1000);
  const yyyy = th.getUTCFullYear();
  const mm = String(th.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(th.getUTCDate()).padStart(2, "0");
  const dateTH = `${yyyy}-${mm}-${dd}`;
  const dateDisplayTH = new Date(nowMs).toLocaleDateString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  return {
    dateTH,
    dateDisplayTH,
    hour: th.getUTCHours(),
    minute: th.getUTCMinutes(),
    dayOfWeek: th.getUTCDay(), // 0=Sun .. 6=Sat (in Thailand time!)
  };
}

function ensureDailyStats(state) {
  const th = getTHNowParts();
  if (!state.dailyStats || state.dailyStats.dateTH !== th.dateTH) {
    state.dailyStats = {
      dateTH: th.dateTH,
      signals: 0,
      tp: 0,
      be: 0,
      sl: 0,
      netPts: 0,
      reportSent: false,
    };
    return { th, reset: true };
  }
  return { th, reset: false };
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

// Daily Rollover / Market Reset Window: 03:45 - 06:00 Thailand time (wide gold spreads 100-300+ pts!)
function isRolloverWindowTH(nowMs = Date.now()) {
  const th = getTHNowParts(nowMs);
  const mins = th.hour * 60 + th.minute;
  return mins >= 3 * 60 + 45 && mins < 6 * 60;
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
// Technical & Full SMC Engine (MSS + Order Block + Fair Value Gap + Fibo)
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

// Detect Real Unmitigated Order Blocks (OB) & Fair Value Gaps (FVG) up to bar `endIdx`
function detectActiveSMCZonesAt(candles, atrArr, endIdx, lookback = 75) {
  const obs = [];
  const fvgs = [];
  const startIdx = Math.max(3, endIdx - lookback);

  // 1. Fair Value Gaps (FVG): 3-candle imbalance >= 0.35x ATR, unmitigated before endIdx
  for (let i = startIdx; i <= endIdx - 1; i++) {
    const atr = atrArr[i] || atrArr[endIdx] || 0;
    if (atr <= 0) continue;

    // Bullish FVG: low[i] > high[i-2]
    const bullGap = candles[i].low - candles[i - 2].high;
    if (bullGap >= 0.35 * atr && candles[i - 1].close > candles[i - 1].open) {
      const top = candles[i].low;
      const bottom = candles[i - 2].high;
      let alive = true;
      for (let k = i + 1; k < endIdx; k++) {
        if (candles[k].close < bottom) {
          alive = false;
          break;
        }
      }
      if (alive) fvgs.push({ isBullish: true, index: i, top, bottom });
    }

    // Bearish FVG: high[i] < low[i-2]
    const bearGap = candles[i - 2].low - candles[i].high;
    if (bearGap >= 0.35 * atr && candles[i - 1].close < candles[i - 1].open) {
      const top = candles[i - 2].low;
      const bottom = candles[i].high;
      let alive = true;
      for (let k = i + 1; k < endIdx; k++) {
        if (candles[k].close > top) {
          alive = false;
          break;
        }
      }
      if (alive) fvgs.push({ isBullish: false, index: i, top, bottom });
    }
  }

  // 2. Order Blocks (OB): last opposite candle before strong >= 1.1x ATR displacement, unmitigated before endIdx
  for (let i = startIdx; i <= endIdx - 1; i++) {
    const atr = atrArr[i] || atrArr[endIdx] || 0;
    if (atr <= 0) continue;
    const ob = candles[i - 1];
    const imp = candles[i];

    // Bullish OB
    if (ob.close < ob.open && imp.close - imp.open >= 1.1 * atr && imp.close > ob.high) {
      const top = ob.high;
      const bottom = ob.low;
      let alive = true;
      for (let k = i + 1; k < endIdx; k++) {
        if (candles[k].close < bottom) {
          alive = false;
          break;
        }
      }
      if (alive) obs.push({ isBullish: true, index: i - 1, top, bottom });
    }

    // Bearish OB
    if (ob.close > ob.open && imp.open - imp.close >= 1.1 * atr && imp.close < ob.low) {
      const top = ob.high;
      const bottom = ob.low;
      let alive = true;
      for (let k = i + 1; k < endIdx; k++) {
        if (candles[k].close > top) {
          alive = false;
          break;
        }
      }
      if (alive) obs.push({ isBullish: false, index: i - 1, top, bottom });
    }
  }

  return { obs, fvgs };
}

// Detect Real Market Structure Events: CHoCH (Change of Character / Reversal MSS) & BOS (Break of Structure)
function detectMarketStructure(candles, swingLen = 3, lookback = 110) {
  const events = [];
  const n = candles.length;
  if (n < swingLen * 2 + 10) return events;

  const start = Math.max(swingLen, n - 2 - lookback);
  let lastSH = null;
  let lastSL = null;
  let trend = 0;

  for (let i = start; i <= n - 2; i++) {
    const pIdx = i - swingLen;
    if (pIdx >= swingLen) {
      let isPH = true;
      let isPL = true;
      for (let k = 1; k <= swingLen; k++) {
        if (candles[pIdx].high <= candles[pIdx - k].high || candles[pIdx].high < candles[pIdx + k].high) isPH = false;
        if (candles[pIdx].low >= candles[pIdx - k].low || candles[pIdx].low > candles[pIdx + k].low) isPL = false;
        if (!isPH && !isPL) break;
      }
      if (isPH) lastSH = { index: pIdx, price: candles[pIdx].high, broken: false };
      if (isPL) lastSL = { index: pIdx, price: candles[pIdx].low, broken: false };
    }

    if (lastSH && !lastSH.broken && candles[i].close > lastSH.price) {
      const type = trend === -1 ? "CHoCH" : "BOS";
      events.push({ type, isBullish: true, breakIndex: i, brokenPrice: lastSH.price });
      lastSH.broken = true;
      trend = 1;
    }

    if (lastSL && !lastSL.broken && candles[i].close < lastSL.price) {
      const type = trend === 1 ? "CHoCH" : "BOS";
      events.push({ type, isBullish: false, breakIndex: i, brokenPrice: lastSL.price });
      lastSL.broken = true;
      trend = -1;
    }
  }
  return events;
}

// Find latest CHoCH / BOS matching direction within last 16 bars before `endIdx`
function findRecentStructEvent(structEvents, endIdx, wantBull, maxBreakAge = 16) {
  for (let j = structEvents.length - 1; j >= 0; j--) {
    const ev = structEvents[j];
    if (ev.breakIndex > endIdx) continue;
    if (endIdx - ev.breakIndex > maxBreakAge) break;
    if (ev.isBullish === wantBull) return ev;
  }
  return null;
}

// Detect Real Liquidity Sweep / Inducement (IDM) stop-hunt wick in the recent 4-bar setup window
function detectLiquiditySweep(candles, endIdx, wantBull, lookback = 36) {
  const minScan = Math.max(2, endIdx - lookback);
  const clusterStart = Math.max(2, endIdx - 3);
  const closeNow = candles[endIdx].close;

  // Scan prior confirmed swing lows (SSL for BUY) or swing highs (BSL for SELL)
  for (let s = endIdx - 3; s >= minScan; s--) {
    if (wantBull) {
      const isSwingLow =
        candles[s].low < candles[s - 1].low &&
        candles[s].low <= candles[s - 2].low &&
        candles[s].low < candles[s + 1].low &&
        candles[s].low <= candles[s + 2].low;
      if (!isSwingLow) continue;

      const liqPrice = candles[s].low;
      // Ensure this liquidity pool stayed intact until the recent setup cluster
      let brokenEarlier = false;
      for (let m = s + 1; m < clusterStart; m++) {
        if (candles[m].low < liqPrice) {
          brokenEarlier = true;
          break;
        }
      }
      if (brokenEarlier) continue;

      // Check if a candle in the recent cluster swept BELOW liqPrice & closed back ABOVE it
      for (let b = endIdx; b >= clusterStart; b--) {
        if (candles[b].low < liqPrice && candles[b].close > liqPrice && closeNow > liqPrice) {
          return { sweptPrice: liqPrice, sweepIndex: b };
        }
      }
    } else {
      const isSwingHigh =
        candles[s].high > candles[s - 1].high &&
        candles[s].high >= candles[s - 2].high &&
        candles[s].high > candles[s + 1].high &&
        candles[s].high >= candles[s + 2].high;
      if (!isSwingHigh) continue;

      const liqPrice = candles[s].high;
      let brokenEarlier = false;
      for (let m = s + 1; m < clusterStart; m++) {
        if (candles[m].high > liqPrice) {
          brokenEarlier = true;
          break;
        }
      }
      if (brokenEarlier) continue;

      // Check if a candle in the recent cluster swept ABOVE liqPrice & closed back BELOW it
      for (let b = endIdx; b >= clusterStart; b--) {
        if (candles[b].high > liqPrice && candles[b].close < liqPrice && closeNow < liqPrice) {
          return { sweptPrice: liqPrice, sweepIndex: b };
        }
      }
    }
  }
  return null;
}

// =========================================================================
// USD High-Impact Economic Calendar Filter (ForexFactory JSON cached every 6h)
// =========================================================================
async function resolveUSDNewsState(state) {
  const nowSec = Math.floor(Date.now() / 1000);
  const sixHourBucket = Math.floor(nowSec / (6 * 3600));
  let newsCache = state.newsCache && Array.isArray(state.newsCache.events) ? state.newsCache : null;
  let cacheUpdated = false;

  if (!newsCache || newsCache.bucket !== sixHourBucket) {
    try {
      const res = await fetch("https://nfs.faireconomy.media/ff_calendar_thisweek.json", {
        headers: { "User-Agent": "SMC-Gold-Bot/2.36" },
      });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows)) {
          const usdRed = rows
            .filter((r) => String(r.country || "").toUpperCase() === "USD" && String(r.impact || "").toLowerCase() === "high")
            .map((r) => ({
              title: String(r.title || "USD High-Impact News"),
              timeSec: Math.floor(Date.parse(r.date) / 1000),
            }))
            .filter((e) => Number.isFinite(e.timeSec));

          newsCache = { bucket: sixHourBucket, events: usdRed };
          state.newsCache = newsCache;
          cacheUpdated = true;
          console.log(`Refreshed USD Red News Calendar: ${usdRed.length} high-impact events this week.`);
        }
      } else {
        console.warn(`News calendar HTTP ${res.status} — keeping cached events.`);
      }
    } catch (err) {
      console.warn(`News calendar fetch skipped (${err.message}) — keeping cached events.`);
    }
  }

  const events = newsCache && Array.isArray(newsCache.events) ? newsCache.events : [];
  let blockedEvent = null; // within ±30 min
  let upcomingWarning = null; // 31–90 min ahead

  for (const ev of events) {
    const diffMin = Math.round((ev.timeSec - nowSec) / 60);
    if (Math.abs(diffMin) <= 30) {
      blockedEvent = { ...ev, diffMin };
      break;
    }
    if (diffMin > 30 && diffMin <= 90) {
      if (!upcomingWarning || diffMin < upcomingWarning.diffMin) {
        upcomingWarning = { ...ev, diffMin };
      }
    }
  }

  return { blockedEvent, upcomingWarning, cacheUpdated, totalRedEvents: events.length };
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

// =========================================================================
// NEW v2.53 (Mode 1A): Never Counter-Trade H4 Trend!
// H4 BULLISH -> BUY only | H4 BEARISH -> SELL only | H4 SIDEWAY -> follow H1 if clear, else allow both
// =========================================================================
function isAllowedByH4Filter(isBuy, biasH4, biasH1) {
  if (biasH4 === 1) return isBuy;
  if (biasH4 === -1) return !isBuy;
  if (biasH1 === 1) return isBuy;
  if (biasH1 === -1) return !isBuy;
  return true;
}

// =========================================================================
// Full SMC Signal Scanner: MSS + Order Block (OB) + FVG + Fibo 61.8-70% + PA3
// =========================================================================
function scanSignals(candles, emaFast, emaSlow, rsiArr, atrArr, { symbol, biasH4, biasH1 }) {
  const signals = [];
  const n = candles.length;
  if (n < 60) return signals;

  const ptUnit = getFixedPointUnit(symbol);
  const structEvents = detectMarketStructure(candles, 3, 110);
  const start = Math.max(55, n - 2 - 40);
  let lastSigIdx = -10;

  for (let i = start; i <= n - 2; i++) {
    if (i - lastSigIdx < 6) continue;
    const f = emaFast[i];
    const s = emaSlow[i];
    const rsi = rsiArr[i];
    const atr = atrArr[i];
    if (f == null || s == null || rsi == null || !atr) continue;

    // Allow either EMA20/50 trend OR fresh CHoCH reversal (early SMC shift before EMA lags!)
    const recentBullCHoCH = findRecentStructEvent(structEvents, i, true, 12);
    const recentBearCHoCH = findRecentStructEvent(structEvents, i, false, 12);

    const emaBull = f > s && candles[i].close > s;
    const emaBear = f < s && candles[i].close < s;
    const chochBull = recentBullCHoCH && recentBullCHoCH.type === "CHoCH" && candles[i].close > f;
    const chochBear = recentBearCHoCH && recentBearCHoCH.type === "CHoCH" && candles[i].close < f;

    const wantBull = emaBull || (!emaBear && chochBull);
    const wantBear = emaBear || (!emaBull && chochBear);
    if (!wantBull && !wantBear) continue;

    // Mode 1A (v2.53): Strictly block counter-H4 entries!
    if (!isAllowedByH4Filter(wantBull, biasH4, biasH1)) continue;

    if (wantBull && (rsi < 38 || rsi > 68)) continue;
    if (wantBear && (rsi < 32 || rsi > 62)) continue;

    const htfAligned = wantBull ? biasH4 === 1 && biasH1 === 1 : biasH4 === -1 && biasH1 === -1;

    // Gather ALL 5 SMC Pillars at bar i:
    // 1. Order Blocks (OB) & Fair Value Gaps (FVG)
    const { obs, fvgs } = detectActiveSMCZonesAt(candles, atrArr, i, 75);
    // 2. Market Structure: CHoCH (Change of Character / MSS) or BOS (Break of Structure)
    const structEv = findRecentStructEvent(structEvents, i, wantBull, 16);
    // 3. Liquidity Sweep / Inducement (IDM) stop-hunt wick
    const sweep = detectLiquiditySweep(candles, i, wantBull, 36);
    // 4. Structural Fibonacci (Enter 61.8-70.0%)
    const fibo = detectStructuralFibo(candles, atrArr, 3, 80, i);
    // 5. 3-Pattern PA Reversal
    const pa = checkPA3(candles, i, wantBull);

    const touchLow = Math.min(candles[i].low, candles[i - 1].low);
    const touchHigh = Math.max(candles[i].high, candles[i - 1].high);
    const close = candles[i].close;
    const isBullCandle = candles[i].close > candles[i].open;
    const isBearCandle = candles[i].close < candles[i].open;

    // Check OB tap (most recent matching unmitigated OB touched by bar i or i-1 and respected on close)
    let hitOB = null;
    for (let j = obs.length - 1; j >= 0; j--) {
      const z = obs[j];
      if (z.isBullish !== wantBull) continue;
      if (wantBull) {
        if (touchLow <= z.top && touchHigh >= z.bottom && close >= z.bottom) {
          hitOB = z;
          break;
        }
      } else {
        if (touchHigh >= z.bottom && touchLow <= z.top && close <= z.top) {
          hitOB = z;
          break;
        }
      }
    }

    // Check FVG tap (most recent matching unmitigated FVG touched by bar i or i-1 and respected on close)
    let hitFVG = null;
    for (let j = fvgs.length - 1; j >= 0; j--) {
      const z = fvgs[j];
      if (z.isBullish !== wantBull) continue;
      if (wantBull) {
        if (touchLow <= z.top && touchHigh >= z.bottom && close >= z.bottom) {
          hitFVG = z;
          break;
        }
      } else {
        if (touchHigh >= z.bottom && touchLow <= z.top && close <= z.top) {
          hitFVG = z;
          break;
        }
      }
    }

    // Check Fibo Enter 61.8-70.0% tap (current or within last 12 bars)
    let inFiboNow = false;
    let tappedFiboRecent = false;
    if (fibo) {
      const getLv = (arr, r) => arr.find((x) => Math.abs(x.ratio - r) < 0.001).price;
      const lv = wantBull ? fibo.bullLevels : fibo.bearLevels;
      const p618 = getLv(lv, 0.618);
      const p700 = getLv(lv, 0.7);
      const p786 = getLv(lv, 0.786);
      const p382 = getLv(lv, 0.382);

      if (wantBull) {
        inFiboNow = touchLow <= p618 && touchHigh >= p700 && close >= p786 && close <= p382;
        for (let t = i; t >= Math.max(2, i - 12); t--) {
          if (candles[t].low <= p618 && candles[t].high >= p700 && candles[t].close >= p786) {
            tappedFiboRecent = true;
            break;
          }
        }
      } else {
        inFiboNow = touchHigh >= p618 && touchLow <= p700 && close <= p786 && close >= p382;
        for (let t = i; t >= Math.max(2, i - 12); t--) {
          if (candles[t].high >= p618 && candles[t].low <= p700 && candles[t].close <= p786) {
            tappedFiboRecent = true;
            break;
          }
        }
      }
    }

    // =========================================================================
    // Evaluate Full SMC Setups (Priority: Full SMC Confluence -> OB+PA -> Fibo+PA)
    // =========================================================================
    let setupTag = null;
    const candleRightDir = wantBull ? isBullCandle : isBearCandle;

    // 1. Full SMC: CHoCH/BOS (MSS) + (OB + FVG) or CHoCH/BOS + OB or CHoCH/BOS + FVG
    if (candleRightDir && structEv && (hitOB || hitFVG)) {
      const parts = ["SMC", structEv.type];
      if (sweep) parts.push("Sweep");
      if (hitOB) parts.push("OB");
      if (hitFVG) parts.push("FVG");
      if (inFiboNow || tappedFiboRecent) parts.push("Fibo618");
      if (pa) parts.push(pa);
      setupTag = parts.join("+");
    }
    // 2. Liquidity Sweep + Order Block / FVG Reversal (Classic SMC Stop-Hunt Entry!)
    else if (candleRightDir && sweep && (hitOB || hitFVG || pa)) {
      const parts = ["SMC", "Sweep"];
      if (hitOB) parts.push("OB");
      if (hitFVG) parts.push("FVG");
      if (inFiboNow || tappedFiboRecent) parts.push("Fibo618");
      if (pa) parts.push(pa);
      setupTag = parts.join("+");
    }
    // 3. SMC Order Block + PA Reversal (with or without FVG / Fibo 61.8-70%)
    else if (hitOB && pa) {
      const parts = ["SMC", "OB"];
      if (hitFVG) parts.push("FVG");
      if (inFiboNow || tappedFiboRecent) parts.push("Fibo618");
      parts.push(pa);
      setupTag = parts.join("+");
    }
    // 4. FVG Pullback after Fibo Enter 61.8-70% (MSS+FVG+Enter618 style)
    else if (candleRightDir && hitFVG && tappedFiboRecent) {
      const parts = ["SMC", "FVG", "Fibo618"];
      if (pa) parts.push(pa);
      setupTag = parts.join("+");
    }
    // 5. Fibo Enter 61.8-70% + PA 3 Patterns
    else if (inFiboNow && pa) {
      setupTag = `FIBO618+${pa}`;
    }

    if (setupTag) {
      const smcScore =
        (structEv ? 1 : 0) +
        (sweep ? 1 : 0) +
        (hitOB ? 1 : 0) +
        (hitFVG ? 1 : 0) +
        (inFiboNow || tappedFiboRecent ? 1 : 0);
      signals.push({
        index: i,
        time: candles[i].time,
        dir: wantBull ? "BUY" : "SELL",
        entry: close,
        sl: wantBull ? close - 500 * ptUnit : close + 500 * ptUnit,
        tp1: wantBull ? close + 500 * ptUnit : close - 500 * ptUnit,
        beSL: wantBull ? close + 100 * ptUnit : close - 100 * ptUnit,
        tp: wantBull ? close + 1000 * ptUnit : close - 1000 * ptUnit,
        rr: 2.0,
        tag: setupTag,
        htfAligned,
        smc: {
          hasStruct: Boolean(structEv),
          structType: structEv ? structEv.type : null,
          structPrice: structEv ? structEv.brokenPrice : null,
          hasSweep: Boolean(sweep),
          sweepPrice: sweep ? sweep.sweptPrice : null,
          hasOB: Boolean(hitOB),
          obRange: hitOB ? [hitOB.bottom, hitOB.top] : null,
          hasFVG: Boolean(hitFVG),
          fvgRange: hitFVG ? [hitFVG.bottom, hitFVG.top] : null,
          hasFibo: Boolean(inFiboNow || tappedFiboRecent),
          pa: pa || null,
          score: smcScore,
        },
      });
      lastSigIdx = i;
    }
  }
  return signals;
}

// =========================================================================
// NEW v2.46 (#3): Opposing-Impulse Guard for Pre-Alert Limits
// Avoids placing blind Sell/Buy Limits directly in front of a runaway M15 candle (>600 pts or >1.5x ATR against limit)!
// =========================================================================
function checkOpposingImpulse(candles, atrArr, wantBull, ptUnit) {
  const n = candles.length;
  if (n < 4) return { blocked: false, reason: "" };
  const liveBar = candles[n - 1];
  const closedBar = candles[n - 2];
  const prevBar = candles[n - 3];
  const atr = atrArr[n - 2] || 0;

  // Opposing move is positive when price is blasting AGAINST the planned limit direction
  const closedOpp = wantBull ? closedBar.open - closedBar.close : closedBar.close - closedBar.open;
  const liveOpp = wantBull ? liveBar.open - liveBar.close : liveBar.close - liveBar.open;
  const twoBarOpp = wantBull ? prevBar.open - liveBar.close : liveBar.close - prevBar.open;

  const closedPts = Math.round(closedOpp / ptUnit);
  const livePts = Math.round(liveOpp / ptUnit);
  const twoBarPts = Math.round(twoBarOpp / ptUnit);

  if (closedOpp > 0 && (closedPts >= 600 || (atr > 0 && closedOpp >= 1.5 * atr))) {
    return { blocked: true, reason: `closed M15 surged +${closedPts} pts (${(closedOpp / (atr || 1)).toFixed(1)}x ATR) against ${wantBull ? "BUY" : "SELL"}` };
  }
  if (liveOpp > 0 && (livePts >= 600 || (atr > 0 && liveOpp >= 1.5 * atr))) {
    return { blocked: true, reason: `live M15 surging +${livePts} pts (${(liveOpp / (atr || 1)).toFixed(1)}x ATR) against ${wantBull ? "BUY" : "SELL"}` };
  }
  if (twoBarOpp > 0 && twoBarPts >= 900 && liveOpp >= 0) {
    return { blocked: true, reason: `2-bar M15 surge +${twoBarPts} pts against ${wantBull ? "BUY" : "SELL"}` };
  }
  return { blocked: false, reason: "" };
}

// =========================================================================
// NEW v2.37: Pre-Alert Pending Limit Finder (Alerts 150-650 pts BEFORE Zone!)
// Eliminates delay completely — lets user place Buy Limit / Sell Limit in MT5 early!
// =========================================================================
function findPreAlertLimitPlan(candles, emaFast, emaSlow, atrArr, { symbol, biasH4, biasH1 }) {
  const n = candles.length;
  if (n < 60) return null;

  const ptUnit = getFixedPointUnit(symbol);
  const idx = n - 2; // latest closed M15 candle
  const livePrice = candles[n - 1] ? candles[n - 1].close : candles[idx].close;
  const f = emaFast[idx];
  const s = emaSlow[idx];
  const atr = atrArr[idx];
  if (f == null || s == null || !atr) return null;

  const structEvents = detectMarketStructure(candles, 3, 110);
  const recentBullCHoCH = findRecentStructEvent(structEvents, idx, true, 12);
  const recentBearCHoCH = findRecentStructEvent(structEvents, idx, false, 12);

  const emaBull = f > s && livePrice > s;
  const emaBear = f < s && livePrice < s;
  const chochBull = recentBullCHoCH && recentBullCHoCH.type === "CHoCH" && livePrice > f;
  const chochBear = recentBearCHoCH && recentBearCHoCH.type === "CHoCH" && livePrice < f;

  const wantBull = emaBull || (!emaBear && chochBull);
  const wantBear = emaBear || (!emaBull && chochBear);
  if (!wantBull && !wantBear) return null;

  // Mode 1A (v2.53): Strictly block counter-H4 Pre-Alert Limits!
  if (!isAllowedByH4Filter(wantBull, biasH4, biasH1)) {
    console.log(
      `PRE-ALERT LIMIT SKIPPED (Mode 1A H4 Filter): ${wantBull ? "BUY" : "SELL"} conflicts with H4=${biasLabel(
        biasH4
      )} / H1=${biasLabel(biasH1)}.`
    );
    return null;
  }

  // Guard #3: Skip placing blind Limit directly in front of a runaway opposing M15 surge!
  const impulseCheck = checkOpposingImpulse(candles, atrArr, wantBull, ptUnit);
  if (impulseCheck.blocked) {
    console.log(`PRE-ALERT LIMIT PAUSED (Opposing Impulse): ${impulseCheck.reason}`);
    return null;
  }

  const { obs, fvgs } = detectActiveSMCZonesAt(candles, atrArr, n - 1, 75);
  const fibo = detectStructuralFibo(candles, atrArr, 3, 80, idx);
  const structEv = findRecentStructEvent(structEvents, idx, wantBull, 16);
  const htfAligned = wantBull ? biasH4 === 1 && biasH1 === 1 : biasH4 === -1 && biasH1 === -1;

  // Compute Fibo 61.8-70.0% band
  let p618 = null;
  let p700 = null;
  if (fibo) {
    const lv = wantBull ? fibo.bullLevels : fibo.bearLevels;
    const getLv = (r) => lv.find((x) => Math.abs(x.ratio - r) < 0.001)?.price;
    p618 = getLv(0.618);
    p700 = getLv(0.7);
  }

  // Collect candidate approaching Limit zones sitting 150-650 pts ahead of pullback
  const minDistPts = 150;
  const maxDistPts = 650;
  const candidates = [];

  const checkCand = (entryPrice, kind, zoneRange, zoneIdx) => {
    if (entryPrice == null || !Number.isFinite(entryPrice)) return;
    // BUY Limit must sit BELOW livePrice; SELL Limit must sit ABOVE livePrice
    const distPts = (wantBull ? livePrice - entryPrice : entryPrice - livePrice) / ptUnit;
    if (distPts < minDistPts || distPts > maxDistPts) return;

    const inFiboBand =
      p618 != null &&
      p700 != null &&
      (wantBull
        ? entryPrice <= p618 + 80 * ptUnit && entryPrice >= p700 - 80 * ptUnit
        : entryPrice >= p618 - 80 * ptUnit && entryPrice <= p700 + 80 * ptUnit);

    // Check if an OB or FVG overlaps this level for confluence scoring
    const overlapOB = obs.find(
      (z) => z.isBullish === wantBull && entryPrice >= z.bottom - 50 * ptUnit && entryPrice <= z.top + 50 * ptUnit
    );
    const overlapFVG = fvgs.find(
      (z) => z.isBullish === wantBull && entryPrice >= z.bottom - 50 * ptUnit && entryPrice <= z.top + 50 * ptUnit
    );

    const score =
      (structEv ? 1 : 0) + (overlapOB ? 1 : 0) + (overlapFVG ? 1 : 0) + (inFiboBand ? 1 : 0);

    // v2.51 (2A): Strict 3-factor confluence (must include OB or FVG + 2 more pillars like BOS/CHoCH + Fibo618/OB+FVG)!
    if (score < 3 || (!overlapOB && !overlapFVG)) return;

    candidates.push({
      dir: wantBull ? "BUY" : "SELL",
      entry: entryPrice,
      distPts: Math.round(distPts),
      livePrice,
      kind,
      zoneRange,
      zoneTime: zoneIdx != null && candles[zoneIdx] ? candles[zoneIdx].time : candles[idx].time,
      sl: wantBull ? entryPrice - 500 * ptUnit : entryPrice + 500 * ptUnit,
      tp1: wantBull ? entryPrice + 500 * ptUnit : entryPrice - 500 * ptUnit,
      beSL: wantBull ? entryPrice + 100 * ptUnit : entryPrice - 100 * ptUnit,
      tp: wantBull ? entryPrice + 1000 * ptUnit : entryPrice - 1000 * ptUnit,
      htfAligned,
      smc: {
        hasStruct: Boolean(structEv),
        structType: structEv ? structEv.type : null,
        structPrice: structEv ? structEv.brokenPrice : null,
        hasOB: Boolean(overlapOB),
        obRange: overlapOB ? [overlapOB.bottom, overlapOB.top] : null,
        hasFVG: Boolean(overlapFVG),
        fvgRange: overlapFVG ? [overlapFVG.bottom, overlapFVG.top] : null,
        hasFibo: inFiboBand,
        score,
      },
    });
  };

  for (const z of obs) {
    if (z.isBullish !== wantBull) continue;
    checkCand(wantBull ? z.top : z.bottom, "OB", [z.bottom, z.top], z.index);
  }
  for (const z of fvgs) {
    if (z.isBullish !== wantBull) continue;
    checkCand(wantBull ? z.top : z.bottom, "FVG", [z.bottom, z.top], z.index);
  }
  if (p618 != null) {
    checkCand(p618, "Fibo618", [Math.min(p618, p700), Math.max(p618, p700)], idx);
  }

  if (!candidates.length) return null;
  // Pick highest confluence score first, then nearest approaching zone
  candidates.sort((a, b) => b.smc.score - a.smc.score || a.distPts - b.distPts);
  return candidates[0];
}

// =========================================================================
// Smart HTF Bias & H1 Sniper Zone Loader (Caches H1 every 1h & H4 every 4h -> ~318 calls/day!)
// Computes & caches H1 OB, H1 FVG, H1 Fibo (50%-78.6%), and H1 Structure with ZERO extra API calls!
// =========================================================================
function extractCompactH1Zones(h1) {
  if (!Array.isArray(h1) || h1.length < 55) return { obs: [], fvgs: [], fibo: null, structEv: null };
  const h1Atr = calcATR(h1, 14);
  const lastClosed = h1.length - 2;
  const { obs, fvgs } = detectActiveSMCZonesAt(h1, h1Atr, lastClosed, 70);
  const fiboRaw = detectStructuralFibo(h1, h1Atr, 3, 75, lastClosed);
  const structEvents = detectMarketStructure(h1, 3, 90);
  const latestStruct = structEvents.length ? structEvents[structEvents.length - 1] : null;

  let fibo = null;
  if (fiboRaw) {
    const getLv = (arr, r) => arr.find((x) => Math.abs(x.ratio - r) < 0.001)?.price;
    fibo = {
      swingHigh: fiboRaw.swingHigh,
      swingLow: fiboRaw.swingLow,
      bull: {
        p500: getLv(fiboRaw.bullLevels, 0.5),
        p618: getLv(fiboRaw.bullLevels, 0.618),
        p700: getLv(fiboRaw.bullLevels, 0.7),
        p786: getLv(fiboRaw.bullLevels, 0.786),
      },
      bear: {
        p500: getLv(fiboRaw.bearLevels, 0.5),
        p618: getLv(fiboRaw.bearLevels, 0.618),
        p700: getLv(fiboRaw.bearLevels, 0.7),
        p786: getLv(fiboRaw.bearLevels, 0.786),
      },
    };
  }

  return {
    obs: obs.slice(-6).map((z) => ({ isBullish: z.isBullish, top: z.top, bottom: z.bottom, time: h1[z.index]?.time || 0 })),
    fvgs: fvgs.slice(-6).map((z) => ({ isBullish: z.isBullish, top: z.top, bottom: z.bottom, time: h1[z.index]?.time || 0 })),
    fibo,
    structEv: latestStruct
      ? { type: latestStruct.type, isBullish: latestStruct.isBullish, brokenPrice: latestStruct.brokenPrice }
      : null,
  };
}

async function resolveHTFBias(state, symbol, useTD, tdKey) {
  const nowSec = Math.floor(Date.now() / 1000);
  const h1Bucket = Math.floor(nowSec / 3600);
  const h4Bucket = Math.floor(nowSec / 14400);

  const cache = state.htfCache && state.htfCache.symbol === symbol ? { ...state.htfCache } : { symbol };
  let cacheUpdated = false;

  if (cache.h1Bucket !== h1Bucket || typeof cache.biasH1 !== "number" || !cache.h1Zones) {
    const h1 = useTD ? await fetchTwelveData(symbol, "1h", 110, tdKey) : await fetchBinance(symbol, "1h", 110);
    cache.biasH1 = getEMATrendBias(h1, 20, 50);
    cache.h1Zones = extractCompactH1Zones(h1);
    cache.h1Bucket = h1Bucket;
    cacheUpdated = true;
    console.log(
      `Refreshed H1 Bias -> ${biasLabel(cache.biasH1)} (H1 OB: ${cache.h1Zones.obs.length}, H1 FVG: ${cache.h1Zones.fvgs.length})`
    );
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

  return { biasH4: cache.biasH4, biasH1: cache.biasH1, h1Zones: cache.h1Zones || null, cacheUpdated };
}

// =========================================================================
// NEW v2.48: 🎯 SNIPER H1/H4 Swing Signal Engine (Ultra-Selective: SL 1,000 / TP 2,000-5,000 pts!)
// Requires ALL 4 strict pillars:
//  1. 100% HTF Alignment (H4 === H1, no counter-trend ever!)
//  2. Price tapped a real unmitigated H1 Order Block OR H1 FVG AND sits inside H1 Discount/Premium Fibo (50%-78.6%)
//  3. M15 Confirmation inside the H1 zone: (M15 Liquidity Sweep OR fresh M15 CHoCH) + M15 PA3 reversal candle!
//  4. Clean Risk Plan: SL -1,000 | TP1 +2,000 (lock +500) | TP2 +3,500 (lock +2,000) | TP3 +5,000 (R:R 1:5)
// =========================================================================
function scanSniperSignal(m15, rsiArr, atrArr, { symbol, biasH4, biasH1, h1Zones }) {
  if (!m15 || m15.length < 60 || !h1Zones) return null;
  if (biasH4 === 0 || biasH4 !== biasH1) return null; // Pillar 1: Strict H4 + H1 100% aligned!

  const wantBull = biasH4 === 1;
  const ptUnit = getFixedPointUnit(symbol);
  const idx = m15.length - 2; // latest closed M15 candle
  const bar = m15[idx];
  const prev = m15[idx - 1];
  const close = bar.close;
  const rsi = rsiArr[idx];
  if (rsi == null) return null;

  // Avoid extreme chasing RSI on M15
  if (wantBull && rsi > 65) return null;
  if (!wantBull && rsi < 35) return null;

  // Pillar 2A: Tap an unmitigated H1 Order Block OR H1 FVG (within last 3 M15 bars, respected on close!)
  const recentLow = Math.min(bar.low, prev.low, m15[idx - 2].low);
  const recentHigh = Math.max(bar.high, prev.high, m15[idx - 2].high);
  const pad = 120 * ptUnit; // small 120-pt tolerance around macro H1 zone edges

  const findH1Tap = (zones) => {
    if (!Array.isArray(zones)) return null;
    for (let j = zones.length - 1; j >= 0; j--) {
      const z = zones[j];
      if (z.isBullish !== wantBull) continue;
      if (wantBull) {
        if (recentLow <= z.top + pad && recentHigh >= z.bottom - pad && close >= z.bottom - pad) return z;
      } else {
        if (recentHigh >= z.bottom - pad && recentLow <= z.top + pad && close <= z.top + pad) return z;
      }
    }
    return null;
  };

  const hitH1OB = findH1Tap(h1Zones.obs);
  const hitH1FVG = findH1Tap(h1Zones.fvgs);
  if (!hitH1OB && !hitH1FVG) return null;

  // Pillar 2B: Must sit in H1 Discount (BUY) or H1 Premium (SELL) Fibo 50%–78.6% band!
  let inH1DiscountOrPremium = false;
  let inH1SweetSpot618 = false;
  if (h1Zones.fibo) {
    const lv = wantBull ? h1Zones.fibo.bull : h1Zones.fibo.bear;
    if (lv && lv.p500 != null && lv.p786 != null) {
      if (wantBull) {
        inH1DiscountOrPremium = recentLow <= lv.p500 && close >= lv.p786;
        inH1SweetSpot618 = lv.p618 != null && lv.p700 != null && recentLow <= lv.p618 + pad && recentHigh >= lv.p700 - pad;
      } else {
        inH1DiscountOrPremium = recentHigh >= lv.p500 && close <= lv.p786;
        inH1SweetSpot618 = lv.p618 != null && lv.p700 != null && recentHigh >= lv.p618 - pad && recentLow <= lv.p700 + pad;
      }
    }
  }
  if (!inH1DiscountOrPremium) return null;

  // Pillar 3: M15 Reversal Confirmation inside the H1 zone (PA3 + [Sweep OR fresh CHoCH])!
  const pa = checkPA3(m15, idx, wantBull);
  if (!pa) return null;

  const m15StructEvents = detectMarketStructure(m15, 3, 90);
  const m15CHoCH = findRecentStructEvent(m15StructEvents, idx, wantBull, 8);
  const hasM15CHoCH = Boolean(m15CHoCH && m15CHoCH.type === "CHoCH");
  const m15Sweep = detectLiquiditySweep(m15, idx, wantBull, 36);
  if (!hasM15CHoCH && !m15Sweep) return null;

  // All 4 Sniper Pillars PASSED! Build SL 1,000 / TP1 2,000 / TP2 3,500 / TP3 5,000 plan!
  const parts = ["SNIPER_H1"];
  if (hitH1OB) parts.push("H1_OB");
  if (hitH1FVG) parts.push("H1_FVG");
  parts.push(inH1SweetSpot618 ? "H1_Fibo618" : "H1_DiscPrem");
  if (m15Sweep) parts.push("M15_Sweep");
  if (hasM15CHoCH) parts.push("M15_CHoCH");
  parts.push(pa);

  return {
    time: bar.time,
    dir: wantBull ? "BUY" : "SELL",
    entry: close,
    sl: wantBull ? close - 1000 * ptUnit : close + 1000 * ptUnit,
    tp1: wantBull ? close + 2000 * ptUnit : close - 2000 * ptUnit,
    slAtTp1: wantBull ? close + 500 * ptUnit : close - 500 * ptUnit,
    tp2: wantBull ? close + 3500 * ptUnit : close - 3500 * ptUnit,
    slAtTp2: wantBull ? close + 2000 * ptUnit : close - 2000 * ptUnit,
    tp3: wantBull ? close + 5000 * ptUnit : close - 5000 * ptUnit,
    tag: parts.join("+"),
    details: {
      h1OB: hitH1OB ? [hitH1OB.bottom, hitH1OB.top] : null,
      h1FVG: hitH1FVG ? [hitH1FVG.bottom, hitH1FVG.top] : null,
      inSweetSpot618: inH1SweetSpot618,
      sweepPrice: m15Sweep ? m15Sweep.sweptPrice : null,
      chochPrice: hasM15CHoCH ? m15CHoCH.brokenPrice : null,
      pa,
    },
  };
}

// =========================================================================
// Discord Webhook Sender & Rich SMC Embed Formatter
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

function formatSMCConfluence(smc, symbol) {
  if (!smc) return "Fibo 61.8–70%";
  const lines = [];
  if (smc.hasSweep)
    lines.push(`💎 **กวาดสภาพคล่อง (Liquidity Sweep)** (ไส้กวาด ${fmt(smc.sweepPrice, symbol)})`);
  if (smc.hasStruct) {
    lines.push(
      smc.structType === "CHoCH"
        ? `✅ **CHoCH / MSS กลับโครงสร้าง** (ทะลุ ${fmt(smc.structPrice, symbol)})`
        : `✅ **BOS เบรกโครงสร้างไปต่อ** (ทะลุ ${fmt(smc.structPrice, symbol)})`
    );
  }
  if (smc.hasOB && smc.obRange)
    lines.push(`✅ **Order Block (OB)** (${fmt(smc.obRange[0], symbol)} – ${fmt(smc.obRange[1], symbol)})`);
  if (smc.hasFVG && smc.fvgRange)
    lines.push(`✅ **Fair Value Gap (FVG)** (${fmt(smc.fvgRange[0], symbol)} – ${fmt(smc.fvgRange[1], symbol)})`);
  if (smc.hasFibo) lines.push("✅ **Fibo โซน Enter 61.8%–70.0%**");
  if (smc.pa) lines.push(`✅ **แท่งกลับตัว** \`${smc.pa}\``);
  return lines.join("\n");
}

async function sendTestAlert(webhookUrl, symbol, useTD) {
  await sendDiscord(webhookUrl, {
    username: "SMC 24/7 Cloud Bot",
    embeds: [
      {
        title: `✅ อัปเกรด Full SMC v2.43 (ยกเลิก Limit อัตโนมัติ + พักช่วง Rollover!) · ${symbol}`,
        description: [
          "อัปเกรดระบบครบ **ข้อ 1, 2 และ 4** เรียบร้อยแล้วครับ *(สถิติสะสมเดิมอยู่ครบไม่ได้รีเซ็ต)*:",
          "",
          "• **🔔 ข้อ 1 (แจ้งยกเลิก Limit ใน Discord)**: ถ้าแผน Limit หมดอายุเกิน 4 ชม. / ราคาวิ่งเลยเป้าไปก่อน / หรือมีไม้ใหม่เปิดแทน บอทจะเด้งบอกให้ **ลบ Limit ใน MT5 ทิ้งทันที** จะได้ไม่ค้างลืม!",
          "• **🌙 ข้อ 2 (พักช่วง Rollover `03:45–06:00 น.`)**: งดส่งไม้ใหม่ช่วงตลาดเปลี่ยนวันตอนตี 4–6 โมงเช้าที่สเปรดทองถ่างหนัก *(แต่ยังตาม TP1/TP2/SL ของไม้เก่าที่ถืออยู่ให้เหมือนเดิม)*",
          "• **⚙️ ข้อ 4 (หลังบ้าน GitHub นิ่งขึ้น)**: ปรับตาราง GitHub เป็นตัวสำรองทุก 30 นาทีไม่ให้รันซ้ำกับ `cron-job.org` + เพิ่มระบบกันสมุดจด `state.json` ชนกัน",
          "• **🔓 โหมด B เหมือนเดิม**: ล็อกห้ามซ้อนก่อนถึง TP1 → พอผ่าน TP1 (+500 จุด) ปลดล็อกหาไม้ใหม่โซนอื่น (ห่าง >= 400 จุด) สูงสุด 2 ไม้!",
        ].join("\n"),
        color: 0xf5c542,
        footer: { text: `SMC v2.43 Mode B + Limit Cancel + Rollover Guard • เวลาไทย ${formatTHTime(Math.floor(Date.now() / 1000))}` },
      },
    ],
  });
}

async function maybeSendDailySummary(state, symbol, webhookUrl, statsWebhookUrl = "") {
  const { th } = ensureDailyStats(state);
  const d = state.dailyStats;

  // Send once per weekday (Mon-Fri Thailand time) starting at 23:30 TH
  const isWeekdayTH = th.dayOfWeek >= 1 && th.dayOfWeek <= 5;
  if (!isWeekdayTH || d.reportSent) return false;
  if (th.hour < 23 || (th.hour === 23 && th.minute < 30)) return false;

  const tp1Today = d.be; // Reached +500 pts (TP1) and closed at BE +100 pts
  const tp2Today = d.tp; // Reached +1,000 pts (TP2)
  const winsToday = tp1Today + tp2Today;
  const closedToday = winsToday + d.sl;
  const winRate = closedToday > 0 ? Math.round((winsToday / closedToday) * 100) : 0;
  const lossRate = closedToday > 0 ? 100 - winRate : 0;
  const tp2Rate = closedToday > 0 ? Math.round((tp2Today / closedToday) * 100) : 0;
  const sign = d.netPts >= 0 ? "+" : "";
  const usdMove = (d.netPts / 100).toFixed(2);
  const runningNow = Array.isArray(state.activeTrades) ? state.activeTrades.length : 0;

  const color = d.netPts > 0 ? 0x22c55e : d.netPts < 0 ? 0xef4444 : 0x38bdf8;
  const resultHeadline =
    closedToday === 0
      ? "วันนี้ยังไม่มีออเดอร์ปิดผลครับ"
      : `รวมสุทธิวันนี้: **${sign}${d.netPts.toLocaleString()} จุด** (\`${sign}$${usdMove}\` · ~${sign}$${usdMove} ต่อ 0.01 lot)`;

  const targetWebhook = statsWebhookUrl || webhookUrl;
  await sendDiscord(targetWebhook, {
    username: "SMC 24/7 Cloud Bot",
    embeds: [
      {
        title: `📊 สรุปยอดเทรดประจำวัน · ${symbol} (${th.dateDisplayTH})`,
        description: resultHeadline,
        color,
        fields: [
          { name: "🎯 TP1 (+500/กันทุน)", value: `**${tp1Today} ไม้**`, inline: true },
          { name: "🏆 TP2 (+1,000 จุด)", value: `**${tp2Today} ไม้**`, inline: true },
          { name: "🛑 แพ้ SL (-500 จุด)", value: `**${d.sl} ไม้**`, inline: true },
          {
            name: "📈 Win Rate วันนี้ (ชนะ vs แพ้)",
            value:
              closedToday > 0
                ? `✅ **ชนะ ${winsToday} ไม้ (${winRate}%)** | ❌ **แพ้ ${d.sl} ไม้ (${lossRate}%)**\n*(ถึง TP2 เต็ม 1,000 จุด: ${tp2Today} ไม้ / ${tp2Rate}%)*`
                : "ยังไม่มีไม้ปิดผล",
            inline: false,
          },
          {
            name: "📌 กิจกรรมวันนี้",
            value: `ซิกเข้าทั้งหมด: **${d.signals} ไม้** | ปิดผลแล้ว: **${closedToday} ไม้** | กำลังวิ่งอยู่: **${runningNow} ไม้**`,
            inline: false,
          },
          {
            name: "🏅 สถิติสะสมทั้งหมด",
            value: formatScoreboard(state.stats),
            inline: false,
          },
        ],
        footer: { text: `SMC v2.45 Daily Report (23:30 น.) • เวลาไทย ${formatTHTime(Math.floor(Date.now() / 1000))}` },
      },
    ],
  });

  d.reportSent = true;
  console.log(`SENT DAILY SUMMARY (${th.dateTH}): TP1=${tp1Today}, TP2=${tp2Today}, SL=${d.sl}, Net=${sign}${d.netPts}pts, Win=${winRate}%/Loss=${lossRate}%`);
  return true;
}

// =========================================================================
// Dedicated Live Win Rate Board Channel (Mode A: Single Auto-Updating Card!)
// Uses Discord Webhook POST ?wait=true -> PATCH /messages/{id} (Zero Spam!)
// =========================================================================
function buildWinRateBar(winRate, hasTrades) {
  if (!hasTrades) return "⬜⬜⬜⬜⬜⬜⬜⬜⬜⬜";
  const green = Math.max(0, Math.min(10, Math.round(winRate / 10)));
  return "🟩".repeat(green) + "🟥".repeat(10 - green);
}

async function upsertLiveStatsBoard(state, symbol, statsWebhookUrl, opts = {}) {
  if (!statsWebhookUrl) return false;
  const { livePrice = null, biasH4 = 0, biasH1 = 0, forceRecreate = false, forceUpdate = false } = opts;
  const ptUnit = getFixedPointUnit(symbol);
  const nowSec = Math.floor(Date.now() / 1000);
  const { th } = ensureDailyStats(state);

  const s = state.stats || { tp: 0, be: 0, sl: 0, netPts: 0 };
  const tp1All = Number(s.be) || 0;
  const tp2All = Number(s.tp) || 0;
  const slAll = Number(s.sl) || 0;
  const winsAll = tp1All + tp2All;
  const totalAll = winsAll + slAll;
  const winRateAll = totalAll > 0 ? Math.round((winsAll / totalAll) * 100) : 0;
  const lossRateAll = totalAll > 0 ? 100 - winRateAll : 0;
  const tp2RateAll = totalAll > 0 ? Math.round((tp2All / totalAll) * 100) : 0;
  const signAll = s.netPts >= 0 ? "+" : "";
  const usdAll = (s.netPts / 100).toFixed(2);

  const d = state.dailyStats;
  const tp1Day = Number(d.be) || 0;
  const tp2Day = Number(d.tp) || 0;
  const slDay = Number(d.sl) || 0;
  const winsDay = tp1Day + tp2Day;
  const closedDay = winsDay + slDay;
  const winRateDay = closedDay > 0 ? Math.round((winsDay / closedDay) * 100) : 0;
  const lossRateDay = closedDay > 0 ? 100 - winRateDay : 0;
  const signDay = d.netPts >= 0 ? "+" : "";
  const usdDay = (d.netPts / 100).toFixed(2);

  const active = Array.isArray(state.activeTrades) ? state.activeTrades : [];
  const pending = Array.isArray(state.pendingLimits) ? state.pendingLimits : [];
  const snTr = state.sniperTrade || null;
  const snSt = state.sniperStats || { tp1: 0, tp2: 0, tp3: 0, sl: 0, netPts: 0 };
  const memSummary = formatMemoryBoardSummary(state.slMemory);

  // Structural hash (ignores pure price ticks so we don't spam git commits when nothing structural changed)
  const structuralHash = JSON.stringify({
    s: [tp1All, tp2All, slAll, s.netPts],
    d: [d.dateTH, d.signals, tp1Day, tp2Day, slDay, d.netPts],
    a: active.map((t) => [t.seq, t.dir, t.entry, Boolean(t.beMoved)]),
    p: pending.map((p) => [p.seq, p.dir, p.entry]),
    sn: snTr ? [snTr.seq, snTr.dir, snTr.entry, snTr.stage || 0] : null,
    sns: [snSt.tp1, snSt.tp2, snSt.tp3, snSt.sl, snSt.netPts],
    mem: memSummary,
    b: [biasH4, biasH1],
  });

  const structuralChanged = structuralHash !== state.statsBoardHash;
  const shouldPushToDiscord =
    forceRecreate || forceUpdate || !state.statsMessageId || structuralChanged || active.length > 0 || Boolean(snTr);
  if (!shouldPushToDiscord) return false;

  const activeLines = [];
  if (snTr) {
    const isBuySn = snTr.dir === "BUY";
    let floatTxt = "";
    if (livePrice != null && Number.isFinite(livePrice)) {
      const pts = Math.round(((isBuySn ? livePrice - snTr.entry : snTr.entry - livePrice)) / ptUnit);
      floatTxt = ` | ตอนนี้ **${pts >= 0 ? "+" : ""}${pts} จุด**`;
    }
    const stgTxt =
      snTr.stage >= 2
        ? `🔥 ผ่าน TP2 แล้ว (ล็อกกำไร +2,000 ที่ \`${fmt(snTr.slAtTp2, symbol)}\` · ลุ้น TP3 +5,000)`
        : snTr.stage === 1
        ? `🔓 ผ่าน TP1 แล้ว (ล็อกกำไร +500 ที่ \`${fmt(snTr.slAtTp1, symbol)}\` · ลุ้น TP2 +3,500)`
        : `🎯 ลุ้น TP1 \`${fmt(snTr.tp1, symbol)}\` (+2,000 จุด | SL \`${fmt(snTr.sl, symbol)}\`)`;
    activeLines.push(`• **👑 [SNIPER #${snTr.seq || "?"}] ${snTr.dir} @ \`${fmt(snTr.entry, symbol)}\`**${floatTxt}\n  └ ${stgTxt}`);
  }
  for (const tr of active) {
    const isBuy = tr.dir === "BUY";
    let floatTxt = "";
    if (livePrice != null && Number.isFinite(livePrice)) {
      const pts = Math.round(((isBuy ? livePrice - tr.entry : tr.entry - livePrice)) / ptUnit);
      floatTxt = ` | ตอนนี้ **${pts >= 0 ? "+" : ""}${pts} จุด**`;
    }
    const statusTxt = tr.beMoved ? `🔓 ผ่าน TP1 แล้ว (กันทุน \`${fmt(tr.beSL, symbol)}\`)` : `🔒 ลุ้น TP1 \`${fmt(tr.tp1, symbol)}\``;
    activeLines.push(`• **[ไม้ #${tr.seq || "?"}] ${tr.dir} @ \`${fmt(tr.entry, symbol)}\`**${floatTxt}\n  └ ${statusTxt}`);
  }
  for (const pl of pending) {
    activeLines.push(
      `• **⏳ [แผน #${pl.seq || "?"}] รอเกี่ยว ${pl.dir} LIMIT @ \`${fmt(pl.entry, symbol)}\`** *(SL \`${fmt(pl.sl, symbol)}\` | TP2 \`${fmt(pl.tp, symbol)}\`)*`
    );
  }
  if (!activeLines.length) {
    activeLines.push("💤 ยังไม่มีออเดอร์เปิดอยู่ — กำลังรอจังหวะ SMC คมๆ *(Gate: ปลดล็อกพร้อมเข้า)*");
  }

  const snWins = (snSt.tp1 || 0) + (snSt.tp2 || 0) + (snSt.tp3 || 0);
  const snTotal = snWins + (snSt.sl || 0);
  const snWR = snTotal > 0 ? Math.round((snWins / snTotal) * 100) : 0;
  const snLR = snTotal > 0 ? 100 - snWR : 0;
  const snSign = (snSt.netPts || 0) >= 0 ? "+" : "";
  const sniperFieldVal =
    snTotal > 0
      ? [
          `🏆 TP3 (+5,000) \`${snSt.tp3}\` | 🔥 TP2 (+3,500) \`${snSt.tp2}\` | 🎯 TP1 (+2,000) \`${snSt.tp1}\` | 🛑 SL (-1,000) \`${snSt.sl}\``,
          `✅ **ชนะ ${snWins} ไม้ (${snWR}%)** | ❌ **แพ้ ${snSt.sl} ไม้ (${snLR}%)** | รวม **${snSign}${snSt.netPts.toLocaleString()} จุด**`,
        ].join("\n")
      : "🎯 กำลังคัดจังหวะโหด H1/H4 อยู่ *(SL 1,000 / TP 2,000–5,000 จุด · สัปดาห์ละ ~1–3 ไม้)*";

  const color = s.netPts > 0 ? 0x22c55e : s.netPts < 0 ? 0xef4444 : 0xf5c542;
  const payload = {
    username: "SMC Win Rate Board",
    embeds: [
      {
        title: `📊 บอร์ดสถิติ & Win Rate สด · ${symbol} (M15 + Sniper H1/H4)`,
        description: [
          `${buildWinRateBar(winRateAll, totalAll > 0)}  **ชนะ ${winRateAll}%** | **แพ้ ${lossRateAll}%**`,
          `💰 **กำไรสะสม M15 สุทธิ**: **${signAll}${s.netPts.toLocaleString()} จุด** (\`${signAll}$${usdAll}\` · ~${signAll}$${usdAll} ต่อ 0.01 lot)`,
        ].join("\n"),
        color,
        fields: [
          {
            name: `🏅 สถิติสะสม M15 ทั้งหมด (${totalAll} ไม้ปิดผล)`,
            value: [
              `🏆 **TP2 (+1,000 จุด)**: \`${tp2All} ไม้\` (${tp2RateAll}%) | 🎯 **TP1 (+500/กันทุน)**: \`${tp1All} ไม้\` | 🛑 **SL (-500 จุด)**: \`${slAll} ไม้\``,
              `✅ **รวมชนะทั้งหมด**: **${winsAll} ไม้ (${winRateAll}%)** | ❌ **แพ้**: **${slAll} ไม้ (${lossRateAll}%)**`,
            ].join("\n"),
            inline: false,
          },
          {
            name: `👑 สถิติ Sniper ถือยาว H1/H4 (${snTotal} ไม้ปิดผล)`,
            value: sniperFieldVal,
            inline: false,
          },
          {
            name: `📅 ผลงาน M15 วันนี้ (${th.dateDisplayTH})`,
            value:
              closedDay > 0
                ? [
                    `✅ **ชนะ ${winsDay} ไม้ (${winRateDay}%)** | ❌ **แพ้ ${slDay} ไม้ (${lossRateDay}%)** | รวม **${signDay}${d.netPts.toLocaleString()} จุด** (\`${signDay}$${usdDay}\`)`,
                    `🏆 TP2 \`${tp2Day}\` | 🎯 TP1 \`${tp1Day}\` | 🛑 SL \`${slDay}\` | ซิกเข้าวันนี้ \`${d.signals} ไม้\``,
                  ].join("\n")
                : `ยังไม่มีไม้ปิดผลวันนี้ *(ซิกเข้าวันนี้: \`${d.signals} ไม้\`)*`,
            inline: false,
          },
          {
            name: "🧠 สมุดความจำ SL & สถิติแยกเกรด",
            value: memSummary,
            inline: false,
          },
          {
            name: "⚡ สถานะออเดอร์ & แผนตอนนี้",
            value: activeLines.join("\n"),
            inline: false,
          },
          { name: "📈 เทรนด์ใหญ่", value: `H4: ${biasLabel(biasH4)} | H1: ${biasLabel(biasH1)}`, inline: true },
          { name: "💵 ราคาทองล่าสุด", value: livePrice != null ? `**${fmt(livePrice, symbol)}**` : "--", inline: true },
        ],
        footer: {
          text: `SMC v2.49 Live Win Rate Board (M15 + Sniper + SL Memory) • ล่าสุด ${formatTHTime(nowSec)} น.`,
        },
      },
    ],
  };

  const baseUrl = statsWebhookUrl.split("?")[0].replace(/\/+$/, "");

  try {
    // At 23:30 daily rollover (forceRecreate), delete old board so fresh board sits right at bottom!
    if (forceRecreate && state.statsMessageId) {
      await fetch(`${baseUrl}/messages/${state.statsMessageId}`, { method: "DELETE" }).catch(() => {});
      state.statsMessageId = null;
    }

    if (state.statsMessageId) {
      const res = await fetch(`${baseUrl}/messages/${state.statsMessageId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        console.log(`UPDATED LIVE WIN RATE BOARD (PATCH msg ${state.statsMessageId}).`);
        if (structuralChanged) {
          state.statsBoardHash = structuralHash;
          return true;
        }
        return false;
      }
      if (res.status === 404) {
        console.warn(`Live stats board message ${state.statsMessageId} was deleted — recreating fresh board...`);
        state.statsMessageId = null;
      } else {
        const txt = await res.text().catch(() => "");
        console.warn(`Live stats board PATCH HTTP ${res.status}: ${txt}`);
        return false;
      }
    }

    // Create initial (or recreated) Live Board message with ?wait=true to capture message.id!
    const postRes = await fetch(`${baseUrl}?wait=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!postRes.ok) {
      const txt = await postRes.text().catch(() => "");
      console.warn(`Live stats board POST HTTP ${postRes.status}: ${txt}`);
      return false;
    }
    const created = await postRes.json();
    if (created && created.id) {
      state.statsMessageId = String(created.id);
      state.statsBoardHash = structuralHash;
      console.log(`CREATED LIVE WIN RATE BOARD (msg ${state.statsMessageId}).`);
      return true;
    }
  } catch (err) {
    console.warn(`Live stats board sync skipped (${err.message}).`);
  }
  return false;
}

function formatScoreboard(stats) {
  const s = stats || { tp: 0, be: 0, sl: 0, netPts: 0 };
  const tp1 = Number(s.be) || 0; // Reached +500 pts (TP1) -> closed at BE +100
  const tp2 = Number(s.tp) || 0; // Reached +1,000 pts (TP2)
  const sl = Number(s.sl) || 0;
  const wins = tp1 + tp2;
  const total = wins + sl;
  const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
  const lossRate = total > 0 ? 100 - winRate : 0;
  const sign = s.netPts >= 0 ? "+" : "";
  return [
    `📊 **สถิติสะสม**: 🎯 TP1 (+500) \`${tp1}\` | 🏆 TP2 (+1,000) \`${tp2}\` | 🛑 SL \`${sl}\``,
    `✅ **ชนะ ${wins} ไม้ (${winRate}%)** | ❌ **แพ้ ${sl} ไม้ (${lossRate}%)** | รวม **${sign}${s.netPts.toLocaleString()} จุด**`,
  ].join("\n");
}

// =========================================================================
// Helper: Mode B Check — Can we open a new trade/limit at `candidateEntry`?
// Locked while ANY open trade is still at risk (!beMoved), or max 2 trades reached,
// or candidateEntry is within 400 pts of an existing open trade!
// =========================================================================
function canOpenNewEntryAt(state, candidateEntry, ptUnit) {
  const active = Array.isArray(state.activeTrades) ? state.activeTrades : [];
  if (active.length >= 2) return { ok: false, reason: "max_2_active" };
  const hasAtRiskTrade = active.some((t) => !t.beMoved);
  if (hasAtRiskTrade) return { ok: false, reason: "at_risk_trade_open" };
  if (candidateEntry != null) {
    const tooClose = active.some((t) => Math.abs(candidateEntry - t.entry) / ptUnit < 400);
    if (tooClose) return { ok: false, reason: "within_400pts_of_active" };
  }
  return { ok: true, reason: "unlocked" };
}

// =========================================================================
// Helper: Notify Discord to Delete a Cancelled / Expired Pending Limit in MT5 (Deduplicated by seq)
// =========================================================================
async function sendLimitCancelledAlert(state, webhookUrl, pl, symbol, reasonText, livePrice, nowSec) {
  const cancelKey = pl.seq ? `SEQ_${pl.seq}` : `${pl.dir}|${Math.round(pl.entry * 100)}|${pl.createdAt || 0}`;
  if (!Array.isArray(state.cancelledSeqs)) state.cancelledSeqs = [];
  if (state.cancelledSeqs.includes(cancelKey)) {
    console.log(`SKIPPED DUPLICATE CANCEL ALERT (${cancelKey})`);
    return;
  }
  state.cancelledSeqs.push(cancelKey);
  const isBuy = pl.dir === "BUY";
  const seqTag = pl.seq ? `[แผน #${pl.seq}] ` : "";
  await sendDiscord(webhookUrl, {
    username: "SMC 24/7 Cloud Bot",
    embeds: [
      {
        title: `❌ ${seqTag}ยกเลิกแผน ${isBuy ? "BUY LIMIT" : "SELL LIMIT"} แล้ว! · ${symbol}`,
        description: [
          reasonText,
          `🗑️ **ทำตอนนี้**: ถ้าคุณตั้ง **${isBuy ? "Buy Limit" : "Sell Limit"}** ที่ราคา **\`${fmt(
            pl.entry,
            symbol
          )}\`** ค้างไว้ใน MT5 ให้ **กดลบทิ้งได้เลยครับ** *(ราคาล่าสุด \`${fmt(livePrice, symbol)}\`)*`,
        ].join("\n"),
        color: 0x64748b,
        footer: { text: `SMC v2.44 Auto Limit Cancel • เวลาไทย ${formatTHTime(nowSec)}` },
      },
    ],
  });
}

// =========================================================================
// Track Pending Limit (Mode B: allowed when all active trades are risk-free TP1+ & >=400 pts away)
// =========================================================================
async function checkPendingLimits(state, m15, symbol, webhookUrl) {
  if (!Array.isArray(state.pendingLimits) || !state.pendingLimits.length) return false;

  const ptUnit = getFixedPointUnit(symbol);
  const nowSec = Math.floor(Date.now() / 1000);
  const liveBar = m15[m15.length - 1];
  const livePrice = liveBar ? liveBar.close : m15[m15.length - 2].close;

  // If any active trade is still at risk (!beMoved) or max 2 active reached, cancel pending limits & notify user!
  const gate = canOpenNewEntryAt(state, null, ptUnit);
  if (!gate.ok) {
    for (const pl of state.pendingLimits) {
      await sendLimitCancelledAlert(
        state,
        webhookUrl,
        pl,
        symbol,
        `มีออเดอร์หลักกำลังวิ่งอยู่ในระบบแล้ว (${gate.reason === "max_2_active" ? "ครบสูงสุด 2 ไม้" : "ไม้เดิมยังไม่ถึง TP1"}) — ยกเลิกแผน Limit เพื่อไม่ให้เปิดซ้อน`,
        livePrice,
        nowSec
      );
      console.log(`CANCELLED LIMIT (gate ${gate.reason}) [แผน #${pl.seq || "?"}]: ${pl.dir} @ ${fmt(pl.entry, symbol)}`);
    }
    state.pendingLimits = [];
    return true;
  }

  const remaining = [];
  let changed = false;

  for (const pl of state.pendingLimits) {
    const isBuy = pl.dir === "BUY";

    // Drop if too close (<400 pts) to an existing risk-free trade
    if (!canOpenNewEntryAt(state, pl.entry, ptUnit).ok) {
      await sendLimitCancelledAlert(
        state,
        webhookUrl,
        pl,
        symbol,
        `จุดเข้า \`${fmt(pl.entry, symbol)}\` อยู่ใกล้ไม้ที่เปิดอยู่เดิมน้อยกว่า 400 จุด — ยกเลิกเพื่อกันเปิดซ้อนโซนเดิม`,
        livePrice,
        nowSec
      );
      console.log(`CANCELLED LIMIT (<400pts) [แผน #${pl.seq || "?"}]: ${pl.dir} @ ${fmt(pl.entry, symbol)}`);
      changed = true;
      continue;
    }

    // Expire unfilled pending limit after 2 hours (or if price already ran past TP2 without filling!)
    const expiredByTime = nowSec - (pl.createdAt || pl.time || 0) > 2 * 3600;
    const missedTP = isBuy ? livePrice >= pl.tp : livePrice <= pl.tp;
    if (expiredByTime || missedTP) {
      const reasonText = missedTP
        ? `ราคาวิ่งเลยเป้า **TP2 \`${fmt(pl.tp, symbol)}\`** ไปแล้วโดยไม่ได้ย้อนกลับมาเกี่ยวจุดเข้า \`${fmt(pl.entry, symbol)}\``
        : `ผ่านไปเกิน **2 ชม.** แล้วราคายังไม่มาแตะจุดเข้า \`${fmt(pl.entry, symbol)}\` (โซนเดิมเริ่มหมดความสดแล้ว)`;
      await sendLimitCancelledAlert(state, webhookUrl, pl, symbol, reasonText, livePrice, nowSec);
      console.log(
        `EXPIRED UNFILLED LIMIT (${missedTP ? "missedTP" : "2h"} -> Discord notified) [แผน #${pl.seq || "?"}]: ${pl.dir} @ ${fmt(
          pl.entry,
          symbol
        )}`
      );
      changed = true;
      continue;
    }

    const createdBar = pl.createdBarTime || pl.time || 0;
    const newerBars = m15.filter((b) => b.time > createdBar);
    let filledBar = null;

    for (const bar of newerBars) {
      const touched = isBuy ? bar.low <= pl.entry : bar.high >= pl.entry;
      if (touched) {
        filledBar = bar;
        break;
      }
    }

    if (!filledBar && liveBar && liveBar.time === createdBar) {
      const liveTouched = isBuy ? livePrice <= pl.entry : livePrice >= pl.entry;
      if (liveTouched) filledBar = liveBar;
    }

    if (filledBar) {
      changed = true;
      ensureDailyStats(state);
      state.dailyStats.signals += 1;
      const seq = pl.seq || ++state.tradeSeq;
      const newTrade = {
        id: `LIM|${pl.dir}|${filledBar.time}|${Math.round(pl.entry * 100)}`,
        seq,
        source: "LIMIT",
        tag: pl.tag || "SMC+PreLimit",
        gradeKey: pl.gradeKey || "PRE_LIMIT",
        setupType: pl.setupType || "PRE_LIMIT",
        htfAligned: typeof pl.htfAligned === "boolean" ? pl.htfAligned : undefined,
        session: getTHSession(nowSec),
        openedAt: nowSec,
        dir: pl.dir,
        time: filledBar.time,
        filledAtSec: nowSec,
        justFilled: true,
        entry: pl.entry,
        sl: pl.sl,
        tp1: pl.tp1,
        beSL: pl.beSL,
        tp: pl.tp,
        beMoved: false,
        warnedBad: false,
      };
      state.activeTrades.push(newTrade);
      state.activeTrades = state.activeTrades.slice(-2);
      state.pendingLimits = [];

      await sendDiscord(webhookUrl, {
        username: "SMC 24/7 Cloud Bot",
        embeds: [
          {
            title: `✅ [ไม้ #${seq}] ออเดอร์ ${isBuy ? "BUY LIMIT" : "SELL LIMIT"} ติดแล้ว! · ${symbol}`,
            description: [
              `ราคาวิ่งมาแตะจุด Limit **${fmt(pl.entry, symbol)}** เรียบร้อยครับ *(ราคาล่าสุด ${fmt(livePrice, symbol)})*`,
              `• **SL (-500 จุด)**: \`${fmt(pl.sl, symbol)}\` | **TP1 (+500 จุด)**: \`${fmt(pl.tp1, symbol)}\` | **TP2 (+1,000 จุด)**: \`${fmt(pl.tp, symbol)}\``,
              `• **แผนกันทุน**: ถึง TP1 \`${fmt(pl.tp1, symbol)}\` → ปิดเก็บหรือเลื่อน SL กันทุน \`+100 จุด\` ที่ \`${fmt(pl.beSL, symbol)}\``,
              `*(บอทกำลังตาม **ไม้ #${seq}** ให้อยู่ — ล็อกไม่ส่งไม้ใหม่จนกว่าไม้นี้จะผ่าน TP1 +500 จุดหรือปิดจบ)*`,
            ].join("\n"),
            color: isBuy ? 0x26a69a : 0xef5350,
            footer: { text: `SMC v2.43 Limit Fill • เวลาไทย ${formatTHTime(nowSec)}` },
          },
        ],
      });
      console.log(`LIMIT FILLED -> ACTIVE [ไม้ #${seq}]: ${newTrade.id}`);
      return true;
    } else {
      remaining.push(pl);
    }
  }

  state.pendingLimits = remaining.slice(-1);
  return changed;
}

// =========================================================================
// Track Active Trade Chronologically Bar-by-Bar (Clean [ไม้ #N] Updates!)
// =========================================================================
async function checkActiveTrades(state, m15, rsiArr, ema20Arr, symbol, webhookUrl) {
  if (!Array.isArray(state.activeTrades) || !state.activeTrades.length) return false;

  const ptUnit = getFixedPointUnit(symbol);
  const nowSec = Math.floor(Date.now() / 1000);
  const lastClosedIdx = m15.length - 2;
  const closedBar = m15[lastClosedIdx];
  const liveBar = m15[m15.length - 1];
  const latestPrice = liveBar ? liveBar.close : closedBar.close;

  if (!state.stats) state.stats = { tp: 0, be: 0, sl: 0, netPts: 0 };
  ensureDailyStats(state);

  const stillOpen = [];
  let changed = false;

  for (const tr of state.activeTrades) {
    // 0. Expire stale holiday/weekend trades (>18h old) FIRST so weekend gaps never trigger bogus TP/SL!
    if (nowSec - tr.time > 18 * 3600) {
      console.log(`EXPIRED STALE TRADE (>18h): ${tr.dir} @ ${fmt(tr.entry, symbol)} (opened ${formatTHTime(tr.time)})`);
      changed = true;
      continue;
    }

    // If a LIMIT order JUST filled in this exact run, clear flag and evaluate ONLY current livePrice
    // (never pre-fill wicks on filledBar, yet catch instant SL/TP1/TP2 without waiting another 3-min cycle!)
    const justFilledNow = Boolean(tr.justFilled);
    if (justFilledNow) {
      delete tr.justFilled;
      changed = true;
    }

    const isBuy = tr.dir === "BUY";
    let outcome = null; // "TP" | "SL" | "BE_SL"
    let hitPrice = latestPrice;
    let hitBar = null;
    let beTriggeredNow = false;

    if (tr.beMoved) {
      // Already past TP1 (+500 pts): NEVER re-check pre-TP1 bars against beSL!
      // Only check bars strictly AFTER beMovedTime (plus livePrice if still inside beMovedTime bar).
      let postBeBars = [];
      if (tr.beMovedTime) {
        postBeBars = m15.filter((b) => b.time > tr.beMovedTime);
        if (!postBeBars.length && liveBar && liveBar.time === tr.beMovedTime) {
          postBeBars.push({ time: liveBar.time, open: latestPrice, high: latestPrice, low: latestPrice, close: latestPrice });
        }
      } else {
        // Legacy fallback if older state.json didn't store beMovedTime:
        // locate the first bar after entry that hit TP1, then only evaluate bars strictly after it.
        const barsSince = m15.filter((b) => b.time > tr.time);
        const tp1BarIdx = barsSince.findIndex((b) => (isBuy ? b.high >= tr.tp1 : b.low <= tr.tp1));
        if (tp1BarIdx >= 0) {
          tr.beMovedTime = barsSince[tp1BarIdx].time;
          changed = true;
          postBeBars = barsSince.slice(tp1BarIdx + 1);
        } else if (liveBar) {
          postBeBars = [{ time: liveBar.time, open: latestPrice, high: latestPrice, low: latestPrice, close: latestPrice }];
        }
      }

      for (const bar of postBeBars) {
        const barHitTP = isBuy ? bar.high >= tr.tp : bar.low <= tr.tp;
        const barHitBE_SL = isBuy ? bar.low <= tr.beSL : bar.high >= tr.beSL;
        if (barHitTP) {
          outcome = "TP";
          hitPrice = tr.tp;
          break;
        }
        if (barHitBE_SL) {
          outcome = "BE_SL";
          hitPrice = tr.beSL;
          break;
        }
      }
    } else {
      // Not yet past TP1 (+500 pts): simulate chronologically starting with simBeMoved = false!
      let evalBars = [];
      if (justFilledNow) {
        // Check strictly livePrice right now (guaranteed AFTER fill, zero pre-fill wick false triggers!)
        evalBars = [{ time: liveBar ? liveBar.time : tr.time, open: latestPrice, high: latestPrice, low: latestPrice, close: latestPrice }];
      } else {
        const barsSince = m15.filter((b) => b.time > tr.time);
        evalBars = [...barsSince];
        if (!evalBars.length && liveBar && liveBar.time === tr.time) {
          evalBars.push({ time: liveBar.time, open: latestPrice, high: latestPrice, low: latestPrice, close: latestPrice });
        }
      }

      if (!evalBars.length) {
        stillOpen.push(tr);
        continue;
      }

      let simBeMoved = false;
      for (const bar of evalBars) {
        const activeSL = simBeMoved ? tr.beSL : tr.sl;
        const barHitSL = isBuy ? bar.low <= activeSL : bar.high >= activeSL;
        const barHitTP = isBuy ? bar.high >= tr.tp : bar.low <= tr.tp;
        const barHitBE = isBuy ? bar.high >= tr.tp1 : bar.low <= tr.tp1;

        if (!simBeMoved && barHitSL) {
          outcome = "SL";
          hitPrice = activeSL;
          hitBar = bar;
          break;
        }
        if (barHitTP) {
          outcome = "TP";
          hitPrice = tr.tp;
          break;
        }
        if (!simBeMoved && barHitBE) {
          simBeMoved = true;
          tr.beMoved = true;
          tr.beMovedTime = bar.time;
          beTriggeredNow = true;
          changed = true;
          continue;
        }
        if (simBeMoved && barHitSL) {
          outcome = "BE_SL";
          hitPrice = tr.beSL;
          break;
        }
      }
    }

    const seqTag = tr.seq ? `[ไม้ #${tr.seq}] ` : "";
    const tradeLabel = `${tr.dir} @ ${fmt(tr.entry, symbol)}`;

    // 1. Trade Closed: HIT TP2 (+1,000 pts)
    if (outcome === "TP") {
      state.stats.tp += 1;
      state.stats.netPts += 1000;
      state.dailyStats.tp += 1;
      state.dailyStats.netPts += 1000;
      state.lastClosed = { dir: tr.dir, entry: tr.entry, closedAt: nowSec, outcome: "TP2" };
      recordTradeMemory(state, tr, true, null, nowSec);
      changed = true;
      await sendDiscord(webhookUrl, {
        username: "SMC 24/7 Cloud Bot",
        embeds: [
          {
            title: `🏆 ${seqTag}ปิดกำไร HIT TP2! (+1,000 จุด) · ${symbol}`,
            description: [
              `ออเดอร์ **${tradeLabel}** ชนเป้าเต็ม **TP2 \`${fmt(tr.tp, symbol)}\` (+1,000 จุด / +$10)** เรียบร้อยแล้วครับ! 🎉`,
              "",
              formatScoreboard(state.stats),
              "*(ปิดไม้เรียบร้อย — พร้อมหาจังหวะไม้ต่อไปแล้วครับ)*",
            ].join("\n"),
            color: 0x22c55e,
            footer: { text: `SMC v2.49 Trade Closed (TP2) • เวลาไทย ${formatTHTime(nowSec)}` },
          },
        ],
      });
      console.log(`TRADE CLOSED [TP2 +1000]: ${seqTag}${tradeLabel}`);
      continue;
    }

    // 2. Trade Closed: Reached TP1 (+500 pts) -> Closed at BE SL (+100 pts)
    if (outcome === "BE_SL") {
      state.stats.be += 1;
      state.stats.netPts += 100;
      state.dailyStats.be += 1;
      state.dailyStats.netPts += 100;
      state.lastClosed = { dir: tr.dir, entry: tr.entry, closedAt: nowSec, outcome: "TP1_BE" };
      recordTradeMemory(state, tr, true, null, nowSec);
      changed = true;
      await sendDiscord(webhookUrl, {
        username: "SMC 24/7 Cloud Bot",
        embeds: [
          {
            title: `🎯 ${seqTag}ปิดจบ TP1! (เคยเกิน +500 จุด → ชนกันทุน +100 จุด) · ${symbol}`,
            description: [
              `ออเดอร์ **${tradeLabel}** วิ่งถึงเป้า **TP1 (+500 จุด)** แล้ว ย้อนมาปิดที่จุดกันทุน **\`${fmt(tr.beSL, symbol)}\` (+100 จุด)** ชนะปลอดภัยไม่ขาดทุนครับ!`,
              "",
              formatScoreboard(state.stats),
              "*(ปิดไม้เรียบร้อย — พร้อมหาจังหวะไม้ต่อไปแล้วครับ)*",
            ].join("\n"),
            color: 0x14b8a6,
            footer: { text: `SMC v2.49 Trade Closed (TP1/BE) • เวลาไทย ${formatTHTime(nowSec)}` },
          },
        ],
      });
      console.log(`TRADE CLOSED [TP1/BE +100]: ${seqTag}${tradeLabel}`);
      continue;
    }

    // 3. Trade Closed: HIT SL (-500 pts) + Automatic Post-Mortem Analysis & Memory Recording!
    if (outcome === "SL") {
      state.stats.sl += 1;
      state.stats.netPts -= 500;
      state.dailyStats.sl += 1;
      state.dailyStats.netPts -= 500;
      state.lastClosed = { dir: tr.dir, entry: tr.entry, closedAt: nowSec, outcome: "SL" };
      const slAnalysis = analyzeSLCause(tr, hitBar, nowSec, ptUnit);
      recordTradeMemory(state, tr, false, slAnalysis, nowSec);
      const causeLines = slAnalysis.reasons.map((r) => `• ${r.text}`).join("\n");
      changed = true;
      await sendDiscord(webhookUrl, {
        username: "SMC 24/7 Cloud Bot",
        embeds: [
          {
            title: `🛑 ${seqTag}ปิดขาดทุน SL (-500 จุด) · ${symbol}`,
            description: [
              `ออเดอร์ **${tradeLabel}** ชน Stop Loss **\`${fmt(hitPrice, symbol)}\` (-500 จุด / -$5)**`,
              "",
              `🔍 **วิเคราะห์สาเหตุ SL (บันทึกเข้าสมุดความจำแล้ว)**:`,
              causeLines,
              "",
              formatScoreboard(state.stats),
              "*(ปิดไม้เรียบร้อย — รอบหน้าถ้ารูปแบบนี้เกิดซ้ำ บอทจะแปะป้ายเตือนให้ก่อนเข้าครับ)*",
            ].join("\n"),
            color: 0xef4444,
            footer: { text: `SMC v2.49 SL Post-Mortem (${slAnalysis.primaryCode}) • เวลาไทย ${formatTHTime(nowSec)}` },
          },
        ],
      });
      console.log(`TRADE CLOSED [SL -500 | ${slAnalysis.primaryCode}]: ${seqTag}${tradeLabel}`);
      continue;
    }

    // 4. Still Open: Just crossed +500 pts (HIT TP1!) -> Alert Move SL to Breakeven (+100 pts) & aim for TP2
    if (beTriggeredNow) {
      const badNow = closedBar.time > tr.time && isAdverseMomentum(m15, lastClosedIdx, isBuy, rsiArr, ema20Arr);
      if (badNow) tr.warnedBad = true;
      await sendDiscord(webhookUrl, {
        username: "SMC 24/7 Cloud Bot",
        embeds: [
          {
            title: `🎯 ${seqTag}HIT TP1 (+500 จุด) แล้ว! เลื่อนกันทุน +100 จุด · ${symbol}`,
            description: [
              `ออเดอร์ **${tradeLabel}** วิ่งถึงเป้า **TP1 \`${fmt(tr.tp1, symbol)}\` (+500 จุด)** แล้ว *(ราคาล่าสุด \`${fmt(latestPrice, symbol)}\`)*`,
              `✅ **ทำตอนนี้**: ปิดเก็บ TP1 เลย หรือเลื่อน SL กันทุน **+100 จุด** ที่ **\`${fmt(tr.beSL, symbol)}\`**`,
              badNow
                ? "⚠️ **เตือนทรงกราฟ**: แท่ง M15 ล่าสุดเริ่มมีแรงสวนกลับ — **แนะนำปิดเก็บกำไร TP1 (+500 จุด) ตอนนี้ได้เลยครับ!**"
                : `📈 **ทรงกราฟยังดี**: ถือรันต่อด้วย SL กันทุน \`${fmt(tr.beSL, symbol)}\` ลุ้น **TP2 (+1,000 จุด)** ที่ **\`${fmt(tr.tp, symbol)}\`**`,
              `🔓 **โหมด B ปลดล็อกแล้ว**: ไม้นี้ปลอดความเสี่ยงแล้ว — บอทสามารถหาไม้ใหม่ในโซนอื่น *(ห่าง >= 400 จุด)* ให้ต่อได้เลยครับ`,
            ].join("\n"),
            color: badNow ? 0xf59e0b : 0x38bdf8,
            footer: { text: `SMC v2.43 TP1 Hit (+500) • เวลาไทย ${formatTHTime(nowSec)}` },
          },
        ],
      });
      stillOpen.push(tr);
      continue;
    }

    // 5. Still Open & already past +500 pts: Warn if momentum just turned adverse
    const liveProfitPts = (isBuy ? latestPrice - tr.entry : tr.entry - latestPrice) / ptUnit;
    if (tr.beMoved && !tr.warnedBad && liveProfitPts >= 450 && closedBar.time > tr.time) {
      if (isAdverseMomentum(m15, lastClosedIdx, isBuy, rsiArr, ema20Arr)) {
        tr.warnedBad = true;
        changed = true;
        await sendDiscord(webhookUrl, {
          username: "SMC 24/7 Cloud Bot",
          embeds: [
            {
              title: `⚠️ ${seqTag}แนวโน้มเริ่มไม่ดี (บวกอยู่ +${Math.round(liveProfitPts)} จุด) · ${symbol}`,
              description: [
                `ออเดอร์ **${tradeLabel}** *(ราคาล่าสุด \`${fmt(latestPrice, symbol)}\`)*`,
                `แท่ง M15 ล่าสุดเกิดแรงสวนกลับ — **แนะนำปิดทำกำไรตอนนี้เลย** หรือปล่อยให้ชนกันทุน +100 จุดที่ **\`${fmt(tr.beSL, symbol)}\`**`,
              ].join("\n"),
              color: 0xf59e0b,
              footer: { text: `SMC v2.43 Smart Exit Warning • เวลาไทย ${formatTHTime(nowSec)}` },
            },
          ],
        });
      }
    }

    stillOpen.push(tr);
  }

  state.activeTrades = stillOpen.slice(-2);
  return changed;
}

// =========================================================================
// NEW v2.48: Track Active 🎯 SNIPER H1/H4 Swing Trade (Multi-Stage Trailing Lock!)
// Stage 0 -> SL -1,000 | TP1 +2,000 (lock +500) | TP2 +3,500 (lock +2,000) | TP3 +5,000!
// =========================================================================
function formatSniperScoreboard(snSt) {
  const s = snSt || { tp1: 0, tp2: 0, tp3: 0, sl: 0, netPts: 0 };
  const wins = (s.tp1 || 0) + (s.tp2 || 0) + (s.tp3 || 0);
  const total = wins + (s.sl || 0);
  const wr = total > 0 ? Math.round((wins / total) * 100) : 0;
  const lr = total > 0 ? 100 - wr : 0;
  const sign = (s.netPts || 0) >= 0 ? "+" : "";
  return `👑 **สถิติ Sniper H1/H4**: 🏆 TP3 \`${s.tp3 || 0}\` | 🔥 TP2 \`${s.tp2 || 0}\` | 🎯 TP1 \`${s.tp1 || 0}\` | 🛑 SL \`${
    s.sl || 0
  }\` · ✅ **ชนะ ${wins} (${wr}%)** | ❌ **แพ้ ${s.sl || 0} (${lr}%)** | รวม **${sign}${(s.netPts || 0).toLocaleString()} จุด**`;
}

async function checkActiveSniperTrade(state, m15, symbol, webhookUrl) {
  const tr = state.sniperTrade;
  if (!tr) return false;
  if (!state.sniperStats) state.sniperStats = { tp1: 0, tp2: 0, tp3: 0, sl: 0, netPts: 0 };

  const nowSec = Math.floor(Date.now() / 1000);
  const liveBar = m15[m15.length - 1];
  const latestPrice = liveBar ? liveBar.close : m15[m15.length - 2].close;

  // Multi-day swing hold: expire stale sniper trade only after 5 days (120 hours)
  if (nowSec - (tr.time || 0) > 120 * 3600) {
    console.log(`EXPIRED STALE SNIPER (>120h): [SNIPER #${tr.seq}] ${tr.dir} @ ${fmt(tr.entry, symbol)}`);
    state.sniperTrade = null;
    return true;
  }

  const isBuy = tr.dir === "BUY";
  const curStage = Number(tr.stage) || 0;
  const startTime = curStage > 0 && tr.stageBarTime ? tr.stageBarTime : tr.time;
  const barsAfter = m15.filter((b) => b.time > startTime);
  const evalBars = [...barsAfter];
  if (!evalBars.length && liveBar && liveBar.time === startTime) {
    evalBars.push({ time: liveBar.time, open: latestPrice, high: latestPrice, low: latestPrice, close: latestPrice });
  }
  if (!evalBars.length) return false;

  const hitSL = (b, lv) => (isBuy ? b.low <= lv : b.high >= lv);
  const hitTP = (b, lv) => (isBuy ? b.high >= lv : b.low <= lv);

  let simStage = curStage;
  let promotedTo = 0; // 1 = hit TP1 (+2,000), 2 = hit TP2 (+3,500)
  let outcome = null; // "SL" | "TP1_LOCK" | "TP2_LOCK" | "TP3"
  let changed = false;

  for (const bar of evalBars) {
    if (simStage === 0) {
      if (hitSL(bar, tr.sl)) {
        outcome = "SL";
        break;
      }
      if (hitTP(bar, tr.tp3)) {
        outcome = "TP3";
        break;
      }
      if (hitTP(bar, tr.tp2)) {
        simStage = 2;
        tr.stage = 2;
        tr.stageBarTime = bar.time;
        promotedTo = 2;
        changed = true;
        continue;
      }
      if (hitTP(bar, tr.tp1)) {
        simStage = 1;
        tr.stage = 1;
        tr.stageBarTime = bar.time;
        promotedTo = 1;
        changed = true;
        continue;
      }
    } else if (simStage === 1) {
      if (hitTP(bar, tr.tp3)) {
        outcome = "TP3";
        break;
      }
      if (hitTP(bar, tr.tp2)) {
        simStage = 2;
        tr.stage = 2;
        tr.stageBarTime = bar.time;
        promotedTo = 2;
        changed = true;
        continue;
      }
      if (hitSL(bar, tr.slAtTp1)) {
        outcome = "TP1_LOCK";
        break;
      }
    } else if (simStage === 2) {
      if (hitTP(bar, tr.tp3)) {
        outcome = "TP3";
        break;
      }
      if (hitSL(bar, tr.slAtTp2)) {
        outcome = "TP2_LOCK";
        break;
      }
    }
  }

  const label = `${tr.dir} @ ${fmt(tr.entry, symbol)}`;

  if (outcome === "TP3") {
    state.sniperStats.tp3 += 1;
    state.sniperStats.netPts += 5000;
    state.sniperLastClosed = { dir: tr.dir, closedAt: nowSec, outcome: "TP3" };
    state.sniperTrade = null;
    await sendDiscord(webhookUrl, {
      username: "SMC Sniper H1/H4",
      embeds: [
        {
          title: `🏆👑 [SNIPER #${tr.seq}] ชนเป้าใหญ่ HIT TP3! (+5,000 จุด / R:R 1:5) · ${symbol}`,
          description: [
            `ออเดอร์ถือยาว **${label}** วิ่งทะลุเป้าสูงสุด **TP3 \`${fmt(tr.tp3, symbol)}\` (+5,000 จุด / +$50 ต่อ 0.01 lot)** เรียบร้อยแล้วครับ! 🔥🎉`,
            "",
            formatSniperScoreboard(state.sniperStats),
          ].join("\n"),
          color: 0xf5c542,
          footer: { text: `SMC v2.48 Sniper Closed (TP3 +5,000) • เวลาไทย ${formatTHTime(nowSec)}` },
        },
      ],
    });
    console.log(`SNIPER CLOSED [TP3 +5000]: [SNIPER #${tr.seq}] ${label}`);
    return true;
  }

  if (outcome === "TP2_LOCK") {
    state.sniperStats.tp2 += 1;
    state.sniperStats.netPts += 2000;
    state.sniperLastClosed = { dir: tr.dir, closedAt: nowSec, outcome: "TP2_LOCK" };
    state.sniperTrade = null;
    await sendDiscord(webhookUrl, {
      username: "SMC Sniper H1/H4",
      embeds: [
        {
          title: `🔥👑 [SNIPER #${tr.seq}] ปิดจบ TP2! (เคยเกิน +3,500 → ปิดล็อกกำไร +2,000 จุด) · ${symbol}`,
          description: [
            `ออเดอร์ถือยาว **${label}** ผ่าน **TP2 (+3,500 จุด)** แล้ว ย้อนมาปิดที่จุดล็อกกำไร **\`${fmt(tr.slAtTp2, symbol)}\` (+2,000 จุด)** กำไรก้อนใหญ่ปลอดภัยครับ!`,
            "",
            formatSniperScoreboard(state.sniperStats),
          ].join("\n"),
          color: 0x22c55e,
          footer: { text: `SMC v2.48 Sniper Closed (TP2 Lock +2,000) • เวลาไทย ${formatTHTime(nowSec)}` },
        },
      ],
    });
    console.log(`SNIPER CLOSED [TP2 Lock +2000]: [SNIPER #${tr.seq}] ${label}`);
    return true;
  }

  if (outcome === "TP1_LOCK") {
    state.sniperStats.tp1 += 1;
    state.sniperStats.netPts += 500;
    state.sniperLastClosed = { dir: tr.dir, closedAt: nowSec, outcome: "TP1_LOCK" };
    state.sniperTrade = null;
    await sendDiscord(webhookUrl, {
      username: "SMC Sniper H1/H4",
      embeds: [
        {
          title: `🎯👑 [SNIPER #${tr.seq}] ปิดจบ TP1! (เคยเกิน +2,000 → ปิดล็อกกำไร +500 จุด) · ${symbol}`,
          description: [
            `ออเดอร์ถือยาว **${label}** ผ่าน **TP1 (+2,000 จุด)** แล้ว ย้อนมาปิดจุดล็อกกำไร **\`${fmt(tr.slAtTp1, symbol)}\` (+500 จุด)** *(ถ้าแบ่งปิด 50% ที่ TP1 ได้เฉลี่ย +1,250 จุดครับ)*`,
            "",
            formatSniperScoreboard(state.sniperStats),
          ].join("\n"),
          color: 0x14b8a6,
          footer: { text: `SMC v2.48 Sniper Closed (TP1 Lock +500) • เวลาไทย ${formatTHTime(nowSec)}` },
        },
      ],
    });
    console.log(`SNIPER CLOSED [TP1 Lock +500]: [SNIPER #${tr.seq}] ${label}`);
    return true;
  }

  if (outcome === "SL") {
    state.sniperStats.sl += 1;
    state.sniperStats.netPts -= 1000;
    state.sniperLastClosed = { dir: tr.dir, closedAt: nowSec, outcome: "SL" };
    state.sniperTrade = null;
    await sendDiscord(webhookUrl, {
      username: "SMC Sniper H1/H4",
      embeds: [
        {
          title: `🛑👑 [SNIPER #${tr.seq}] ปิดขาดทุน SL (-1,000 จุด) · ${symbol}`,
          description: [
            `ออเดอร์ถือยาว **${label}** ชน Stop Loss **\`${fmt(tr.sl, symbol)}\` (-1,000 จุด / -$10)**`,
            "",
            formatSniperScoreboard(state.sniperStats),
          ].join("\n"),
          color: 0xef4444,
          footer: { text: `SMC v2.48 Sniper Closed (SL -1,000) • เวลาไทย ${formatTHTime(nowSec)}` },
        },
      ],
    });
    console.log(`SNIPER CLOSED [SL -1000]: [SNIPER #${tr.seq}] ${label}`);
    return true;
  }

  // Still open: notify stage promotion!
  if (promotedTo === 2) {
    await sendDiscord(webhookUrl, {
      username: "SMC Sniper H1/H4",
      embeds: [
        {
          title: `🔥👑 [SNIPER #${tr.seq}] HIT TP2 (+3,500 จุด) แล้ว! เลื่อน SL ล็อก +2,000 จุด · ${symbol}`,
          description: [
            `ออเดอร์ถือยาว **${label}** วิ่งผ่าน **TP2 \`${fmt(tr.tp2, symbol)}\` (+3,500 จุด)** แล้ว! *(ราคาล่าสุด \`${fmt(latestPrice, symbol)}\`)*`,
            `✅ **ทำตอนนี้**: แบ่งปิดเก็บกำไรเพิ่ม แล้วเลื่อน SL ล็อกกำไร **+2,000 จุด** ที่ **\`${fmt(tr.slAtTp2, symbol)}\`** ถือลุ้นเป้าใหญ่ **TP3 (+5,000 จุด)** ที่ **\`${fmt(tr.tp3, symbol)}\`**!`,
          ].join("\n"),
          color: 0xf59e0b,
          footer: { text: `SMC v2.48 Sniper TP2 Hit (+3,500) • เวลาไทย ${formatTHTime(nowSec)}` },
        },
      ],
    });
    console.log(`SNIPER HIT TP2 (+3500): [SNIPER #${tr.seq}] ${label}`);
  } else if (promotedTo === 1) {
    await sendDiscord(webhookUrl, {
      username: "SMC Sniper H1/H4",
      embeds: [
        {
          title: `🎯👑 [SNIPER #${tr.seq}] HIT TP1 (+2,000 จุด) แล้ว! เลื่อน SL ล็อก +500 จุด · ${symbol}`,
          description: [
            `ออเดอร์ถือยาว **${label}** วิ่งผ่าน **TP1 \`${fmt(tr.tp1, symbol)}\` (+2,000 จุด)** แล้ว! *(ราคาล่าสุด \`${fmt(latestPrice, symbol)}\`)*`,
            `✅ **ทำตอนนี้**: แบ่งปิดทำกำไร 50% + เลื่อน SL ล็อกกำไร **+500 จุด** ที่ **\`${fmt(tr.slAtTp1, symbol)}\`** *(การันตีบวกแล้ว ไม่มีทางกลับไป SL!)* แล้วถือลุ้น **TP2 (+3,500)** / **TP3 (+5,000)**!`,
          ].join("\n"),
          color: 0xf5c542,
          footer: { text: `SMC v2.48 Sniper TP1 Hit (+2,000) • เวลาไทย ${formatTHTime(nowSec)}` },
        },
      ],
    });
    console.log(`SNIPER HIT TP1 (+2000): [SNIPER #${tr.seq}] ${label}`);
  }

  return changed;
}

async function handleSniperScan(state, m15, rsi, atr, { symbol, biasH4, biasH1, h1Zones, livePrice, newsInfo, webhookUrl }) {
  if (state.sniperTrade) return false; // Strictly 1 Sniper swing trade at a time!

  // v2.52 (#2): Skip thin post-rollover hour (06:00–06:59 TH) for Sniper H1/H4 entries — starts at 07:00 TH!
  const thNow = getTHNowParts();
  if (thNow.hour === 6 && !FORCE_SEND) {
    console.log("SNIPER PAUSED (06:00–06:59 TH post-rollover thin liquidity — resumes at 07:00 TH).");
    return false;
  }

  // Stricter ±60 min USD Red News blackout for Sniper swing entries!
  if (newsInfo.blockedEvent || (newsInfo.upcomingWarning && newsInfo.upcomingWarning.diffMin <= 60)) {
    return false;
  }

  const sniperSig = scanSniperSignal(m15, rsi, atr, { symbol, biasH4, biasH1, h1Zones });
  if (!sniperSig) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  const ptUnit = getFixedPointUnit(symbol);
  const snKey = `SNIPER|${symbol}|${sniperSig.dir}|${sniperSig.time}`;
  if (state.sniperSentKeys.includes(snKey)) return false;

  // 6-hour same-direction cooldown after a Sniper SL
  if (
    state.sniperLastClosed &&
    state.sniperLastClosed.outcome === "SL" &&
    state.sniperLastClosed.dir === sniperSig.dir &&
    nowSec - state.sniperLastClosed.closedAt < 6 * 3600
  ) {
    console.log(`SNIPER COOLDOWN (6h after same-dir SL): skipped ${snKey}`);
    return false;
  }

  const isBuy = sniperSig.dir === "BUY";
  const slipPts = Math.round(((isBuy ? livePrice - sniperSig.entry : sniperSig.entry - livePrice)) / ptUnit);
  // Sniper Invalidation (-350 pts against) & Anti-Chase (+350 pts ahead)
  if (slipPts < -350 || slipPts > 350) {
    console.log(`SNIPER SKIPPED (slip=${slipPts}pts out of [-350, +350]): ${snKey}`);
    state.sniperSentKeys.push(snKey);
    return true;
  }

  const seq = ++state.sniperSeq;
  const det = sniperSig.details || {};
  const confLines = [
    `✅ **เทรนด์ใหญ่ตรงกัน 100%**: H4 ${biasLabel(biasH4)} + H1 ${biasLabel(biasH1)}`,
    det.h1OB ? `✅ **H1 Order Block ใหญ่** (\`${fmt(det.h1OB[0], symbol)} – ${fmt(det.h1OB[1], symbol)}\`)` : null,
    det.h1FVG ? `✅ **H1 Fair Value Gap ใหญ่** (\`${fmt(det.h1FVG[0], symbol)} – ${fmt(det.h1FVG[1], symbol)}\`)` : null,
    det.inSweetSpot618
      ? "🔥 **H1 Fibo โซนทองคำ Enter 61.8%–70.0%**"
      : "✅ **H1 Discount / Premium Zone (Fibo 50%–78.6%)**",
    det.sweepPrice ? `💎 **M15 กวาดสภาพคล่อง (Sweep)** (ไส้กวาด \`${fmt(det.sweepPrice, symbol)}\`)` : null,
    det.chochPrice ? `✅ **M15 CHoCH กลับโครงสร้างยืนยัน** (ทะลุ \`${fmt(det.chochPrice, symbol)}\`)` : null,
    det.pa ? `✅ **แท่งกลับตัว M15** \`${det.pa}\`` : null,
  ].filter(Boolean);

  await sendDiscord(webhookUrl, {
    username: "SMC Sniper H1/H4",
    embeds: [
      {
        title: `🎯👑 [SNIPER #${seq}] ถือยาว H1/H4 · ${isBuy ? "▲ BUY SNIPER" : "▼ SELL SNIPER"} (R:R 1:5) · ${symbol}`,
        description: `🔥 **ซิกพิเศษคัดโหดระดับ H1/H4** *(แยกจากไม้สั้น M15 — แนะนำคุม Lot ให้พอดี SL 1,000 จุด!)*`,
        color: 0xf5c542,
        fields: [
          { name: "Setup", value: `\`${sniperSig.tag}\``, inline: false },
          { name: "🧩 องค์ประกอบ Sniper ครบ 4 เสาหลัก", value: confLines.join("\n"), inline: false },
          {
            name: "📍 เช็กราคาหน้างาน",
            value: `ราคาล่าสุด **${fmt(livePrice, symbol)}** (${
              slipPts <= 0 ? `ได้ราคาดีกว่าเดิม ${Math.abs(slipPts)} จุด!` : `ห่างจุดเข้า +${slipPts} จุด`
            }) ✅ **เข้าได้เลย**`,
            inline: false,
          },
          { name: "Entry", value: `**${fmt(sniperSig.entry, symbol)}**`, inline: true },
          { name: "🛑 SL (-1,000 จุด)", value: `**${fmt(sniperSig.sl, symbol)}**`, inline: true },
          { name: "🎯 TP1 (+2,000 จุด)", value: `**${fmt(sniperSig.tp1, symbol)}**`, inline: true },
          { name: "🔥 TP2 (+3,500 จุด)", value: `**${fmt(sniperSig.tp2, symbol)}**`, inline: true },
          { name: "🏆 TP3 (+5,000 จุด)", value: `**${fmt(sniperSig.tp3, symbol)}**`, inline: true },
          { name: "R:R สูงสุด", value: "**1 : 5.0**", inline: true },
          {
            name: "🛡️ แผนแบ่งปิด & ล็อกกำไรแบบสายถือยาว",
            value: [
              `• ถึง **TP1 \`${fmt(sniperSig.tp1, symbol)}\` (+2,000)** → แบ่งปิด 50% + เลื่อน SL ล็อก **+500 จุด** ที่ \`${fmt(sniperSig.slAtTp1, symbol)}\``,
              `• ถึง **TP2 \`${fmt(sniperSig.tp2, symbol)}\` (+3,500)** → เลื่อน SL ล็อก **+2,000 จุด** ที่ \`${fmt(sniperSig.slAtTp2, symbol)}\` ถือลุ้น **TP3 (+5,000)**!`,
            ].join("\n"),
            inline: false,
          },
        ],
        footer: { text: `SMC v2.48 Sniper H1/H4 Swing Engine • เวลาไทย ${formatTHTime(sniperSig.time)}` },
      },
    ],
  });

  state.sniperSentKeys.push(snKey);
  state.sniperTrade = {
    id: snKey,
    seq,
    dir: sniperSig.dir,
    tag: sniperSig.tag,
    time: sniperSig.time,
    entry: sniperSig.entry,
    sl: sniperSig.sl,
    tp1: sniperSig.tp1,
    slAtTp1: sniperSig.slAtTp1,
    tp2: sniperSig.tp2,
    slAtTp2: sniperSig.slAtTp2,
    tp3: sniperSig.tp3,
    stage: 0,
    stageBarTime: sniperSig.time,
  };
  console.log(`SENT SNIPER H1/H4 SIGNAL [SNIPER #${seq}]: ${snKey} (${sniperSig.tag}, slip=${slipPts}pts)`);
  return true;
}

// =========================================================================
// NEW v2.50: Promote Completed M15 Bar Immediately at :00/:15/:30/:45!
// Fixes Twelve Data 30-60s rollover lag that previously delayed entry signals by +5 full minutes!
// =========================================================================
function promoteClosedM15Rollover(m15, nowSec = Math.floor(Date.now() / 1000)) {
  if (!Array.isArray(m15) || !m15.length) return false;
  const lastBar = m15[m15.length - 1];
  const ageSec = nowSec - lastBar.time;
  // Promote ONLY if lastBar finished its 15-min window (>=900s) and is fresh (<1800s, not a holiday freeze!)
  if (ageSec >= 900 && ageSec < 1800) {
    const synthTime = Math.floor(nowSec / 900) * 900;
    if (synthTime > lastBar.time) {
      m15.push({
        time: synthTime,
        open: lastBar.close,
        high: lastBar.close,
        low: lastBar.close,
        close: lastBar.close,
        _synthetic: true,
      });
      console.log(
        `Synced M15 close immediately: promoted ${formatTHTime(lastBar.time)} to closed (synth live bar ${formatTHTime(synthTime)}).`
      );
      return true;
    }
  }
  return false;
}

// =========================================================================
// Main Entrypoint
// =========================================================================
async function main() {
  const webhookUrl = (process.env.DISCORD_WEBHOOK || "").trim();
  const statsWebhookUrl = (process.env.DISCORD_STATS_WEBHOOK || "").trim();
  const tdKey = (process.env.TWELVEDATA_KEY || "").trim();
  const useTD = Boolean(tdKey);
  const symbol = (process.env.SYMBOL || (useTD ? "XAU/USD" : "PAXGUSDT")).trim();
  const strictOB = String(process.env.STRICT_OB || "false").toLowerCase() === "true";

  if (!webhookUrl) {
    console.error("ERROR: DISCORD_WEBHOOK is not set in GitHub Secrets / Environment.");
    process.exit(1);
  }

  if (MODE === "stats") {
    if (!statsWebhookUrl) {
      console.error("ERROR: DISCORD_STATS_WEBHOOK is not set in GitHub Secrets.");
      process.exit(1);
    }
    const st = loadState();
    ensureDailyStats(st);
    let livePrice = null;
    try {
      const m15Quick = useTD ? await fetchTwelveData(symbol, "15min", 5, tdKey) : await fetchBinance(symbol, "15m", 5);
      if (m15Quick && m15Quick.length) livePrice = m15Quick[m15Quick.length - 1].close;
    } catch {}
    const biasH4 = st.htfCache ? st.htfCache.biasH4 : 0;
    const biasH1 = st.htfCache ? st.htfCache.biasH1 : 0;
    const boardChanged = await upsertLiveStatsBoard(st, symbol, statsWebhookUrl, {
      livePrice,
      biasH4,
      biasH1,
      forceUpdate: true,
    });
    if (boardChanged || st._repaired) saveState(st);
    console.log("Live Win Rate Board refreshed successfully!");
    return;
  }

  if (MODE === "test") {
    console.log(`Sending v2.48 (M15 Mode B + Sniper H1/H4) test Discord alert for ${symbol}...`);
    await sendTestAlert(webhookUrl, symbol, useTD);
    console.log("Test alert sent successfully!");
    return;
  }

  // Skip weekends for Spot Gold/Forex to save Twelve Data quota
  if (useTD && !FORCE_SEND && isSpotMarketClosedNow()) {
    console.log("Spot Gold market is closed (weekend). Skipping scan to save API quota.");
    return;
  }

  console.log(
    `Scanning ${symbol} (v2.53 Mode 1A No Counter-H4 + Fast 3m + Sniper + SL Memory) via ${
      useTD ? "Twelve Data" : "Binance 24/7"
    }...`
  );

  const state = loadState();
  let changed = Boolean(state._repaired);
  const dailyReset = ensureDailyStats(state);
  if (dailyReset.reset) changed = true;

  // Save API quota during Daily Rollover (03:45-06:00 TH) when 0 trades & 0 limits are open!
  if (
    useTD &&
    !FORCE_SEND &&
    isRolloverWindowTH() &&
    state.activeTrades.length === 0 &&
    state.pendingLimits.length === 0 &&
    !state.sniperTrade
  ) {
    console.log("Rollover Window (03:45–06:00 TH) with 0 open trades/limits — skipping Twelve Data fetch to save quota.");
    if (changed) saveState(state);
    return;
  }

  // 0. Check USD High-Impact News Calendar (cached every 6h)
  const newsInfo = await resolveUSDNewsState(state);
  if (newsInfo.cacheUpdated) changed = true;

  const m15 = useTD
    ? await fetchTwelveData(symbol, "15min", 120, tdKey)
    : await fetchBinance(symbol, "15m", 140);

  if (!m15 || m15.length < 60) {
    console.log("Not enough M15 candles returned.");
    if (changed) saveState(state);
    return;
  }

  // Immediately promote just-finished M15 candle at :00/:15/:30/:45 if Twelve Data hasn't opened next bar yet!
  promoteClosedM15Rollover(m15, Math.floor(Date.now() / 1000));

  const { biasH4, biasH1, h1Zones, cacheUpdated } = await resolveHTFBias(state, symbol, useTD, tdKey);
  if (cacheUpdated) changed = true;

  const ema20 = calcEMA(m15, 20);
  const ema50 = calcEMA(m15, 50);
  const rsi = calcRSI(m15, 14);
  const atr = calcATR(m15, 14);

  // 1A. Check Pending Limit orders first (auto-promote to activeTrades when filled!)
  const limUpdated = await checkPendingLimits(state, m15, symbol, webhookUrl);
  if (limUpdated) changed = true;

  // 1B. Always track ALL active M15 trades AND active Sniper H1/H4 swing trade (even during news/rollover!)
  const tradeUpdated = await checkActiveTrades(state, m15, rsi, ema20, symbol, webhookUrl);
  if (tradeUpdated) changed = true;

  const sniperTracked = await checkActiveSniperTrade(state, m15, symbol, webhookUrl);
  if (sniperTracked) changed = true;

  const lastClosedIdx = m15.length - 2;
  const livePrice = m15[m15.length - 1] ? m15[m15.length - 1].close : m15[lastClosedIdx].close;

  // 2A. Pause NEW entry signals within ±30 min of USD High-Impact News!
  if (newsInfo.blockedEvent && !FORCE_SEND) {
    console.log(
      `PAUSED NEW SIGNALS: USD High-Impact News "${newsInfo.blockedEvent.title}" (${newsInfo.blockedEvent.diffMin} min from now).`
    );
    const sentDailyDuringNews = await maybeSendDailySummary(state, symbol, webhookUrl, statsWebhookUrl);
    if (sentDailyDuringNews) changed = true;
    const boardChangedNews = await upsertLiveStatsBoard(state, symbol, statsWebhookUrl, {
      livePrice,
      biasH4,
      biasH1,
      forceRecreate: sentDailyDuringNews,
    });
    if (boardChangedNews) changed = true;
    if (changed) saveState(state);
    return;
  }

  // 2B. Pause NEW entry signals & Pre-Limits during Daily Rollover Window (03:45–06:00 TH — wide gold spreads!)
  if (useTD && !FORCE_SEND && isRolloverWindowTH()) {
    console.log(
      `PAUSED NEW SIGNALS: Daily Rollover Window (03:45–06:00 TH, wide gold spreads). Active trades (${state.activeTrades.length}) still tracked.`
    );
    const boardChangedRoll = await upsertLiveStatsBoard(state, symbol, statsWebhookUrl, { livePrice, biasH4, biasH1 });
    if (boardChangedRoll) changed = true;
    if (changed) saveState(state);
    return;
  }

  // 3. Scan for new Full SMC signals on M15 — Mode B: unlocked ONLY when all active trades reached TP1 (+500) & >=400 pts away!
  const nowSec = Math.floor(Date.now() / 1000);
  const signals = scanSignals(m15, ema20, ema50, rsi, atr, { symbol, biasH4, biasH1 });
  const latestSig = signals.length ? signals[signals.length - 1] : null;
  const ptUnit = getFixedPointUnit(symbol);
  let sentEntryNow = false;
  const baseGate = canOpenNewEntryAt(state, null, ptUnit);

  console.log(
    `Latest M15 close: ${fmt(m15[lastClosedIdx].close, symbol)} | Live: ${fmt(livePrice, symbol)} | H4: ${biasLabel(
      biasH4
    )} | H1: ${biasLabel(biasH1)} | Active: ${state.activeTrades.length} (Gate: ${baseGate.reason}) | Pending: ${
      state.pendingLimits.length
    } | SMC Signals: ${signals.length}${latestSig ? ` (latest: ${latestSig.tag})` : ""}`
  );

  // Mode B Gate: allow new entry if no trade is at risk (!beMoved) AND entry is >=400 pts from any running TP1+ trade!
  if (latestSig && (canOpenNewEntryAt(state, latestSig.entry, ptUnit).ok || FORCE_SEND)) {
    const sigKey = `${symbol}|${latestSig.dir}|${latestSig.time}`;
    const isFresh = latestSig.index >= lastClosedIdx - 1;
    const passOB = !strictOB || (latestSig.smc && latestSig.smc.hasOB);
    const alreadySent = state.sentKeys.includes(sigKey);

    const tooCloseToLastClosed =
      state.lastClosed &&
      nowSec - state.lastClosed.closedAt < 20 * 60 &&
      state.lastClosed.dir === latestSig.dir &&
      Math.abs(latestSig.entry - state.lastClosed.entry) / ptUnit < 250;

    if ((isFresh || FORCE_SEND) && passOB && (!alreadySent || FORCE_SEND) && (!tooCloseToLastClosed || FORCE_SEND)) {
      const isBuy = latestSig.dir === "BUY";
      const score = latestSig.smc ? latestSig.smc.score : 1;
      const slipPts = Math.round(((isBuy ? livePrice - latestSig.entry : latestSig.entry - livePrice)) / ptUnit);
      const isInvalidated = slipPts < -250; // Guard #1: Live price already ran >250 pts AGAINST entry (toward/past 500-pt SL)!
      const isChased = slipPts > 200;

      if (isInvalidated && !FORCE_SEND) {
        console.log(
          `SKIPPED INVALIDATED SIGNAL (${sigKey}): live ${fmt(livePrice, symbol)} already moved ${Math.abs(
            slipPts
          )} pts AGAINST entry ${fmt(latestSig.entry, symbol)} (>250 pts toward SL).`
        );
        if (!alreadySent) {
          state.sentKeys.push(sigKey);
          changed = true;
        }
      } else {
        const seq = ++state.tradeSeq;
        const hasRealZone = Boolean(
          latestSig.smc && (latestSig.smc.hasOB || latestSig.smc.hasFVG || latestSig.smc.hasFibo)
        );
        const sigGradeKey = classifyGradeKey(latestSig.htfAligned, score, false, hasRealZone);
        const sigSetupType = classifySetupType(latestSig.tag, "SIGNAL");
        const sigSession = getTHSession(nowSec);
        const gradeBadge =
          sigGradeKey === "S+"
            ? "🔥 S+ เต็มระบบ SMC+เทรนด์ใหญ่"
            : sigGradeKey === "A+"
            ? "⭐ A+ ตามเทรนด์ใหญ่ (โซนครบ)"
            : sigGradeKey === "SMC_M15"
            ? "🔥 SMC คม (M15)"
            : "⚡ เทรดสั้น M15";

        const title = isChased
          ? `⚠️ [แผน #${seq}] ${latestSig.dir} วิ่งหนีแล้ว (+${slipPts} จุด — ห้ามไล่!) · ${symbol}`
          : `${isBuy ? "🟢" : "🔴"} [ไม้ #${seq}] ${isBuy ? "▲ BUY SIGNAL" : "▼ SELL SIGNAL"} · ${symbol} (${gradeBadge})`;

        const fields = [
          { name: "Setup", value: `\`${latestSig.tag}\` · ${gradeBadge}`, inline: false },
          { name: "🧩 องค์ประกอบ SMC ที่ตรงเงื่อนไข", value: formatSMCConfluence(latestSig.smc, symbol), inline: false },
          {
            name: isChased ? `🛡️ Anti-Chase (ห้ามกดไล่ราคา!)` : "📍 เช็กราคาหน้างาน",
            value: isChased
              ? `ราคาล่าสุด **${fmt(livePrice, symbol)}** วิ่งเลยจุดเข้าเดิมไป **+${slipPts} จุด** แล้ว!\n❌ **อย่าไล่ราคา!** แนะนำตั้ง **${
                  isBuy ? "Buy Limit" : "Sell Limit"
                }** รอย่อกลับมาที่ **${fmt(latestSig.entry, symbol)}** หรือรอซิกรอบใหม่ครับ`
              : `ราคาล่าสุด **${fmt(livePrice, symbol)}** (${
                  slipPts <= 0 ? `ได้ราคาดีกว่าเดิม ${Math.abs(slipPts)} จุด!` : `ห่างจุดเข้าแค่ +${slipPts} จุด`
                }) ✅ **เข้าได้เลย**`,
            inline: false,
          },
          { name: isChased ? `${isBuy ? "Buy Limit" : "Sell Limit"} (รอย่อ)` : "Entry", value: `**${fmt(latestSig.entry, symbol)}**`, inline: true },
          { name: "SL (-500 จุด)", value: `**${fmt(latestSig.sl, symbol)}**`, inline: true },
          { name: "TP1 (+500 จุด)", value: `**${fmt(latestSig.tp1, symbol)}**`, inline: true },
          { name: "TP2 (+1,000 จุด)", value: `**${fmt(latestSig.tp, symbol)}**`, inline: true },
          {
            name: "🛡️ แผนหลังถึง TP1 (+500 จุด)",
            value: `ถึง **${fmt(latestSig.tp1, symbol)}** → ปิดเก็บ TP1 เลย หรือเลื่อน SL กันทุน **+100 จุด** ที่ **${fmt(
              latestSig.beSL,
              symbol
            )}** ลุ้น TP2`,
            inline: false,
          },
        ];

        if (newsInfo.upcomingWarning) {
          fields.push({
            name: "🚨 เตือนข่าวแดง USD ใกล้ถึง!",
            value: `**${newsInfo.upcomingWarning.title}** ในอีก **${newsInfo.upcomingWarning.diffMin} นาที** (ระวังความผันผวน/กันทุนก่อนข่าวออก)`,
            inline: false,
          });
        }

        // Middle-ground SL Memory Advisory (warns or shows confidence, NEVER auto-bans!)
        const sigMemField = buildMemoryAdvisoryField(state, {
          dir: latestSig.dir,
          setupType: sigSetupType,
          gradeKey: sigGradeKey,
          session: sigSession,
          nowSec,
        });
        if (sigMemField) fields.push(sigMemField);

        // If an older Pending Limit was waiting and is now replaced by this new signal/limit, tell user to delete it in MT5!
        if (state.pendingLimits.length > 0) {
          const oldLimText = state.pendingLimits
            .map((pl) => `\`[แผน #${pl.seq || "?"}] ${pl.dir} LIMIT @ ${fmt(pl.entry, symbol)}\``)
            .join(", ");
          fields.push({
            name: "🗑️ ยกเลิกแผน Limit เดิม (ลบใน MT5 ได้เลย!)",
            value: `บอทเปลี่ยนมาใช้ไม้/แผนใหม่นี้แทนแล้ว — ถ้าตั้ง ${oldLimText} ค้างไว้ใน MT5 ให้ **กดลบทิ้งได้เลยครับ**`,
            inline: false,
          });
        }

        fields.push(
          { name: "R:R", value: "1 : 2.0", inline: true },
          { name: "Trend H4 / H1", value: `H4: ${biasLabel(biasH4)} | H1: ${biasLabel(biasH1)}`, inline: true }
        );

        await sendDiscord(webhookUrl, {
          username: "SMC 24/7 Cloud Bot",
          embeds: [
            {
              title,
              color: isChased ? 0xf59e0b : isBuy ? 0x26a69a : 0xef5350,
              fields,
              footer: { text: `SMC v2.49 Mode B + SL Memory (5m) • เวลาไทย ${formatTHTime(latestSig.time)}` },
            },
          ],
        });

        if (!alreadySent) state.sentKeys.push(sigKey);
        state.dailyStats.signals += 1;

        if (isChased) {
          state.pendingLimits = [
            {
              seq,
              dir: latestSig.dir,
              tag: latestSig.tag,
              gradeKey: sigGradeKey,
              setupType: sigSetupType,
              htfAligned: latestSig.htfAligned,
              entry: latestSig.entry,
              sl: latestSig.sl,
              tp1: latestSig.tp1,
              beSL: latestSig.beSL,
              tp: latestSig.tp,
              createdAt: nowSec,
              createdBarTime: m15[m15.length - 1].time,
            },
          ];
        } else {
          // Keep any existing risk-free TP1+ runner and append this new trade (max 2)
          state.pendingLimits = [];
          state.activeTrades.push({
            id: sigKey,
            seq,
            source: "SIGNAL",
            tag: latestSig.tag,
            gradeKey: sigGradeKey,
            setupType: sigSetupType,
            htfAligned: latestSig.htfAligned,
            session: sigSession,
            openedAt: nowSec,
            dir: latestSig.dir,
            time: latestSig.time,
            entry: latestSig.entry,
            sl: latestSig.sl,
            tp1: latestSig.tp1,
            beSL: latestSig.beSL,
            tp: latestSig.tp,
            beMoved: false,
            warnedBad: false,
          });
          state.activeTrades = state.activeTrades.slice(-2);
        }
        changed = true;
        sentEntryNow = true;
        console.log(`SENT DISCORD ALERT [ไม้ #${seq}]: ${sigKey} (${latestSig.tag}, slip=${slipPts}pts, chased=${isChased})`);
      }
    } else {
      console.log(
        `No new alert sent (latest=${sigKey}, isFresh=${isFresh}, alreadySent=${alreadySent}, cooldown=${Boolean(
          tooCloseToLastClosed
        )}).`
      );
    }
  } else if (!baseGate.ok) {
    console.log(`Entry locked (${baseGate.reason}) — waiting until open trade reaches TP1 (+500) or closes.`);
  }

  // 4. Pre-Alert Pending Limit — Mode B: allowed when no trade is at risk, 0 pending limits, & >=400 pts away from any active trade!
  if (!sentEntryNow && baseGate.ok && state.pendingLimits.length === 0) {
    const prePlan = findPreAlertLimitPlan(m15, ema20, ema50, atr, { symbol, biasH4, biasH1 });
    if (prePlan && canOpenNewEntryAt(state, prePlan.entry, ptUnit).ok) {
      const priceBucket = Math.round(prePlan.entry / (ptUnit * 200));
      const timeBucket = Math.floor(Date.now() / (4 * 3600 * 1000));
      const preKey = `PRE|${symbol}|${prePlan.dir}|${priceBucket}|${timeBucket}`;

      const tooCloseToLastClosed =
        state.lastClosed &&
        nowSec - state.lastClosed.closedAt < 20 * 60 &&
        state.lastClosed.dir === prePlan.dir &&
        Math.abs(prePlan.entry - state.lastClosed.entry) / ptUnit < 250;

      if (!state.sentPreKeys.includes(preKey) && !tooCloseToLastClosed) {
        const isBuy = prePlan.dir === "BUY";
        const seq = ++state.tradeSeq;
        const gradeBadge =
          prePlan.htfAligned && prePlan.smc.score >= 3
            ? "🔥 S+ โซนซ้อนแน่น 3+ ข้อ"
            : "⚡ M15 โซนซ้อนแน่น 3+ ข้อ";

        const fields = [
          {
            name: "⏱️ ระยะทางก่อนถึงโซน (ตั้งรอล่วงหน้าได้เลย!)",
            value: `ราคาล่าสุด **${fmt(prePlan.livePrice, symbol)}** → อีก **${prePlan.distPts} จุด** จะ${
              isBuy ? "ย่อลงมาแตะ" : "เด้งขึ้นมาแตะ"
            }จุดเข้า!\n*(ตั้ง **${isBuy ? "Buy Limit" : "Sell Limit"}** รอไว้ใน MT5 ล่วงหน้า — บอทจะเด้งบอกเมื่อ **[ไม้ #${seq}]** ติดและเมื่อชน TP1/TP2/SL)*`,
            inline: false,
          },
          { name: "🧩 โซน SMC ที่รอรับ", value: formatSMCConfluence(prePlan.smc, symbol), inline: false },
          { name: `ตั้ง ${isBuy ? "Buy Limit" : "Sell Limit"}`, value: `**${fmt(prePlan.entry, symbol)}**`, inline: true },
          { name: "SL (-500 จุด)", value: `**${fmt(prePlan.sl, symbol)}**`, inline: true },
          { name: "TP1 (+500 จุด)", value: `**${fmt(prePlan.tp1, symbol)}**`, inline: true },
          { name: "TP2 (+1,000 จุด)", value: `**${fmt(prePlan.tp, symbol)}**`, inline: true },
          {
            name: "🛡️ แผนหลังถึง TP1 (+500 จุด)",
            value: `บวกถึง **${fmt(prePlan.tp1, symbol)}** → ปิดเก็บ TP1 หรือเลื่อน SL กันทุน **+100 จุด** ที่ **${fmt(
              prePlan.beSL,
              symbol
            )}** ลุ้น TP2`,
            inline: false,
          },
        ];

        if (newsInfo.upcomingWarning) {
          fields.push({
            name: "🚨 เตือนข่าวแดง USD ใกล้ถึง!",
            value: `**${newsInfo.upcomingWarning.title}** ในอีก **${newsInfo.upcomingWarning.diffMin} นาที** (ระวังตั้ง Limit ชนข่าว)`,
            inline: false,
          });
        }

        const preGradeKey = classifyGradeKey(prePlan.htfAligned, prePlan.smc.score, true);
        const preMemField = buildMemoryAdvisoryField(state, {
          dir: prePlan.dir,
          setupType: "PRE_LIMIT",
          gradeKey: preGradeKey,
          session: getTHSession(nowSec),
          nowSec,
        });
        if (preMemField) fields.push(preMemField);

        fields.push(
          { name: "R:R", value: "1 : 2.0", inline: true },
          { name: "Trend H4 / H1", value: `H4: ${biasLabel(biasH4)} | H1: ${biasLabel(biasH1)}`, inline: true }
        );

        await sendDiscord(webhookUrl, {
          username: "SMC 24/7 Cloud Bot",
          embeds: [
            {
              title: `⏳ [แผน #${seq}] เตรียมตั้ง ${isBuy ? "BUY LIMIT" : "SELL LIMIT"} ล่วงหน้า! · ${symbol} (${gradeBadge})`,
              color: 0xa855f7,
              fields,
              footer: { text: `SMC v2.49 Mode B Pre-Limit + SL Memory • เวลาไทย ${formatTHTime(nowSec)}` },
            },
          ],
        });

        state.sentPreKeys.push(preKey);
        state.pendingLimits = [
          {
            seq,
            dir: prePlan.dir,
            tag: `PreLimit+${prePlan.kind}`,
            gradeKey: preGradeKey,
            setupType: "PRE_LIMIT",
            htfAligned: prePlan.htfAligned,
            entry: prePlan.entry,
            sl: prePlan.sl,
            tp1: prePlan.tp1,
            beSL: prePlan.beSL,
            tp: prePlan.tp,
            createdAt: nowSec,
            createdBarTime: m15[m15.length - 1].time,
          },
        ];
        changed = true;
        console.log(`SENT PRE-ALERT LIMIT [แผน #${seq}]: ${preKey} (entry=${fmt(prePlan.entry, symbol)}, dist=${prePlan.distPts}pts)`);
      } else {
        console.log(`Pre-Alert Limit skipped (${preKey}, alreadySent=${state.sentPreKeys.includes(preKey)}, cooldown=${Boolean(tooCloseToLastClosed)}).`);
      }
    } else {
      console.log("No approaching Pre-Alert Limit zone within 150-650 pts (or <400 pts from active trade).");
    }
  }

  // 4B. Scan for Ultra-Selective 🎯 SNIPER H1/H4 Swing Signal (SL 1,000 / TP 2,000-5,000 pts — independent from M15!)
  const sniperSent = await handleSniperScan(state, m15, rsi, atr, {
    symbol,
    biasH4,
    biasH1,
    h1Zones,
    livePrice,
    newsInfo,
    webhookUrl,
  });
  if (sniperSent) changed = true;

  // 5. Daily Summary Report at 23:30 TH (Mon-Fri) -> goes to Win Rate channel if configured (else main channel)
  const sentDaily = await maybeSendDailySummary(state, symbol, webhookUrl, statsWebhookUrl);
  if (sentDaily) changed = true;

  // 6. Sync Live Win Rate Board (Mode A: single auto-updating embed in dedicated Win Rate channel!)
  const boardChanged = await upsertLiveStatsBoard(state, symbol, statsWebhookUrl, {
    livePrice,
    biasH4,
    biasH1,
    forceRecreate: sentDaily,
  });
  if (boardChanged) changed = true;

  if (changed) {
    saveState(state);
    console.log("Updated state.json.");
  }
}

main().catch((err) => {
  console.error("BOT ERROR:", err.message);
  process.exit(1);
});
