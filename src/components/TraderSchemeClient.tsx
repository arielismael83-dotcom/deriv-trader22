"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  Activity, TrendingUp, ShieldAlert, Zap, DollarSign, Play, Square,
  CheckCircle2, Sliders, Terminal, Globe, Cpu, Award, ArrowUpRight,
  ArrowDownRight, Layers, Shield, Lock, X, KeyRound, HelpCircle,
  ChevronDown, ExternalLink, Eye, EyeOff, Sparkles, CircleHelp,
  Webhook, Radio, BookOpen, RefreshCw, Copy
} from "lucide-react";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, ReferenceLine
} from "recharts";
import { authorizeDerivInBrowser, friendlyDerivError, sanitizeDerivToken } from "@/lib/deriv-browser";
import { createChart, CandlestickSeries, ColorType } from "lightweight-charts";
import type { UTCTimestamp } from "lightweight-charts";
import { Volume2, VolumeX } from "lucide-react";

/** Petit retour sonore WebAudio : note montante (gain) / descendante (perte). */
function playTradeSound(win: boolean) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(win ? 660 : 330, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(win ? 990 : 220, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
    osc.onended = () => { void ctx.close(); };
  } catch { /* audio indisponible */ }
}

interface CandlePoint { time: string; price: number; }

/** Graphique en chandeliers (lightweight-charts, la bibliothèque de TradingView). */
function CandleChart({ points }: { points: CandlePoint[] }) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const chartRef = React.useRef<ReturnType<typeof createChart> | null>(null);

  const candles = React.useMemo(() => {
    const out: { time: number; open: number; high: number; low: number; close: number }[] = [];
    const chunk = 5;
    const now = Math.floor(Date.now() / 1000);
    const total = Math.floor(points.length / chunk);
    for (let c = 0; c < total; c++) {
      const slice = points.slice(c * chunk, c * chunk + chunk);
      if (slice.length === 0) continue;
      const prices = slice.map((p) => p.price);
      out.push({
        time: now - (total - c) * 10,
        open: prices[0],
        close: prices[prices.length - 1],
        high: Math.max(...prices),
        low: Math.min(...prices)
      });
    }
    return out;
  }, [points]);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#94a3b8", fontSize: 10 },
      grid: { vertLines: { color: "rgba(51,65,85,0.25)" }, horzLines: { color: "rgba(51,65,85,0.25)" } },
      rightPriceScale: { borderColor: "#334155" },
      timeScale: { borderColor: "#334155", timeVisible: true, secondsVisible: true },
      width: el.clientWidth,
      height: 288
    });
    chartRef.current = chart;
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#10b981", downColor: "#ef4444",
      wickUpColor: "#10b981", wickDownColor: "#ef4444", borderVisible: false
    });
    series.setData(candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
    chart.timeScale().fitContent();
    const onResize = () => chart.applyOptions({ width: el.clientWidth });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
      chartRef.current = null;
    };
  }, [candles]);

  return <div ref={containerRef} className="w-full rounded-xl overflow-hidden border border-slate-800/80 bg-slate-950/80" />;
}

export interface ScannerEntry {
  symbol: string;
  display_name: string;
  price: number;
  change_pct: number;
  rsi: number;
  ema_gap_pct: number;
  strength: number;
  trend: "UP" | "DOWN" | "FLAT";
  signal: "RISE" | "FALL" | null;
}

export interface BotStatus {
  is_running: boolean;
  active_account: {
    account_id: string;
    account_type: "virtual" | "real";
    currency: string;
    balance: number;
    is_active: boolean;
  };
  session_stats: { profit: number; wins: number; losses: number; win_rate: number; total_trades: number };
  network: { latency_ms: number; is_safe: boolean };
  kill_switch_active: boolean;
  selected_symbol: string;
  consecutive_losses: number;
  market_scanner: ScannerEntry[];
  execution_mode?: "SIM" | "LIVE";
  live_feed?: boolean;
  pending_live?: { trade_uuid: string; symbol: string; contract_type: string; stake: number; symbol_name: string }[];
  all_accounts: { account_id: string; account_type: "virtual" | "real"; currency: string; balance: number; is_active: boolean }[];
  risk_config: {
    risk_mode: string; base_stake: number; martingale_max_steps: number;
    martingale_multiplier: number; compounding_rate: number;
    daily_stop_loss: number; global_take_profit: number; max_latency_ms: number;
    max_trades_per_session: number; stop_after_consecutive_losses: number;
    contract_duration_ticks: number;
    contract_family: "RISE_FALL" | "MULTIPLIERS";
    multiplier_value: number;
  };
}

export interface SymbolItem { symbol: string; display_name: string; submarket: string; market: string }
export interface TradeItem {
  trade_uuid: string; symbol: string; symbol_name: string; contract_type: string;
  stake: number; payout: number; profit: number; entry_spot: number; exit_spot: number;
  status: string; result: "WIN" | "LOSS" | "PENDING"; martingale_step: number; latency_ms: number; reason: string;
}
export interface LogItem { level: "INFO" | "SUCCESS" | "WARN" | "ERROR"; message: string; category: string; timestamp: number }

// Marqueur de build : change à chaque mise à jour pour vérifier que la page est à jour
const APP_BUILD = "v2.5 · 25/07/2026";

export default function TraderSchemeClient() {
  const [botStatus, setBotStatus] = useState<BotStatus | null>(null);
  const [symbolsList, setSymbolsList] = useState<SymbolItem[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>("R_100");
  const [priceHistory, setPriceHistory] = useState<{ time: string; price: number; latency: number }[]>([
    { time: "10:00:01", price: 2450.50, latency: 45 },
    { time: "10:00:03", price: 2451.20, latency: 42 },
    { time: "10:00:05", price: 2449.80, latency: 48 },
    { time: "10:00:07", price: 2452.10, latency: 44 }
  ]);
  const [tradeHistory, setTradeHistory] = useState<TradeItem[]>([]);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [scanner, setScanner] = useState<ScannerEntry[]>([]);
  const [scannerHistory, setScannerHistory] = useState<Record<string, { time: string; price: number }[]>>({});
  const [activeTab, setActiveTab] = useState<"chart" | "config" | "logs" | "guide">("chart");
  const [activeStep, setActiveStep] = useState<number>(0);
  const [isSubmittingConfig, setIsSubmittingConfig] = useState<boolean>(false);

  // ---- État de la fenêtre de connexion Deriv ----
  const [isOAuthModalOpen, setIsOAuthModalOpen] = useState<boolean>(false);
  const [customAccountId, setCustomAccountId] = useState<string>("");
  const [customToken, setCustomToken] = useState<string>("");
  const [showToken, setShowToken] = useState<boolean>(false);
  const [accountType, setAccountType] = useState<"virtual" | "real" | null>("virtual");
  const [showIdHelp, setShowIdHelp] = useState<boolean>(false);
  const [showTokenHelp, setShowTokenHelp] = useState<boolean>(false);
  const [connectionFeedback, setConnectionFeedback] = useState<string>("");
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [connectedToast, setConnectedToast] = useState<string>("");
  const [diagLines, setDiagLines] = useState<{ label: string; ok: boolean; detail: string }[]>([]);
  const [diagTests, setDiagTests] = useState<{ id: string; label: string; ok: boolean; detail: string; explanation: string }[]>([]);
  const [diagVerdict, setDiagVerdict] = useState<{ code: string; title: string; detail: string; advice: string[]; suggested_app_id?: string } | null>(null);
  const [diagCopied, setDiagCopied] = useState<boolean>(false);
  const [customAppId, setCustomAppId] = useState<string>("");
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [redirectCopied, setRedirectCopied] = useState<boolean>(false);

  const redirectUrl = typeof window !== "undefined" ? `${window.location.origin}/api/oauth/callback` : "";
  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUrl);
      setRedirectCopied(true);
      setTimeout(() => setRedirectCopied(false), 2000);
    } catch { /* collage manuel */ }
  };

  const copyDiag = async () => {
    const lines = diagTests.length > 0
      ? diagTests.map((t) => `[${t.ok ? "OK" : "KO"}] ${t.label} → ${t.detail} (${t.explanation})`)
      : diagLines.map((a) => `${a.label} → ${a.detail}`);
    const verdictLine = diagVerdict ? `\nVERDICT : ${diagVerdict.title} — ${diagVerdict.detail}` : "";
    const text = lines.join("\n") + verdictLine;
    try {
      await navigator.clipboard.writeText(text);
      setDiagCopied(true);
      setTimeout(() => setDiagCopied(false), 2000);
    } catch {
      /* collage manuel possible */
    }
  };

  const runDiagnose = async () => {
    const t = sanitizeDerivToken(customToken);
    if (!t) {
      setConnectionFeedback("⚠ Collez d'abord votre jeton PAT dans la case ci-dessus.");
      return;
    }
    setIsConnecting(true);
    setDiagLines([]);
    setDiagTests([]);
    setDiagVerdict(null);
    setConnectionFeedback("🩺 Interrogation des serveurs Deriv en cours (6 tests)…");
    try {
      const res = await fetch("/api/deriv/diagnose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: t, account_id: customAccountId.trim(), app_id: customAppId.trim() || "1089" })
      });
      const data: {
        attempts?: { label: string; ok: boolean; detail: string }[];
        tests?: { id: string; label: string; ok: boolean; detail: string; explanation: string }[];
        verdict?: { code: string; title: string; detail: string; advice: string[]; suggested_app_id?: string };
      } | null = await res.json().catch(() => null);
      if (data?.attempts) setDiagLines(data.attempts);
      if (data?.tests) setDiagTests(data.tests);
      if (data?.verdict) setDiagVerdict(data.verdict);
      setConnectionFeedback("");
    } catch {
      setConnectionFeedback("⚠ Test impossible pour l'instant.");
    } finally {
      setIsConnecting(false);
    }
  };

  // ---- Bandeau de bienvenue pour débutants ----
  const [showWelcome, setShowWelcome] = useState<boolean>(true);

  const [liveEnabled, setLiveEnabled] = useState<boolean>(false);
  const [lastBalanceSync, setLastBalanceSync] = useState<number | null>(null);
  const [chartMode, setChartMode] = useState<"area" | "candles">("area");
  const [soundOn, setSoundOn] = useState<boolean>(true);
  const lastTradeRef = useRef<string>("");
  const [linkTest, setLinkTest] = useState<{ ok: boolean; steps: { label: string; ok: boolean; detail: string }[] } | null>(null);
  const [linkTesting, setLinkTesting] = useState<boolean>(false);

  const runLinkTest = async () => {
    setLinkTesting(true);
    setLinkTest(null);
    try {
      const res = await fetch("/api/deriv/linktest");
      setLinkTest(await res.json());
    } catch {
      setLinkTest(null);
    } finally {
      setLinkTesting(false);
    }
  };
  const [sysDiag, setSysDiag] = useState<{ ok: boolean; checks: { id: string; label: string; ok: boolean; detail: string }[] } | null>(null);
  const [sysDiagRunning, setSysDiagRunning] = useState<boolean>(false);

  const runSysDiag = async () => {
    setSysDiagRunning(true);
    try {
      const res = await fetch("/api/system/selftest");
      const data = await res.json();
      setSysDiag(data);
    } catch {
      setSysDiag(null);
    } finally {
      setSysDiagRunning(false);
    }
  };
  const inFlightRef = useRef<Set<string>>(new Set());
  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  // Resynchronisation du solde réel Deriv toutes les 12 s quand un jeton est présent
  useEffect(() => {
    const t = customToken.trim();
    if (!t) return;
    const id = setInterval(async () => {
      try {
        const res = await fetch("/api/account/refresh-balance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: sanitizeDerivToken(t), app_id: customAppId.trim() || "1089" })
        });
        const d: { ok?: boolean } = await res.json().catch(() => ({}));
        if (d.ok) setLastBalanceSync(Date.now());
      } catch { /* silencieux */ }
    }, 12000);
    return () => clearInterval(id);
  }, [customToken, customAppId]);

  useEffect(() => {
    fetchInitialData();
    pollingRef.current = setInterval(fetchInitialData, 2000);
    return () => { if (pollingRef.current) clearInterval(pollingRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchInitialData = async () => {
    try {
      const res = await fetch("/api/status");
      if (res.ok) {
        const data: BotStatus = await res.json();
        setBotStatus(data);
        setLiveEnabled(data.execution_mode === "LIVE");
        // Mode Réel : exécute les ordres en attente sur Deriv avec le jeton de la session
        if (data.execution_mode === "LIVE" && customToken.trim() && data.pending_live && data.pending_live.length > 0) {
          for (const p of data.pending_live) {
            if (inFlightRef.current.has(p.trade_uuid)) continue;
            inFlightRef.current.add(p.trade_uuid);
            (async () => {
              try {
                const execRes = await fetch("/api/trade/execute", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    token: sanitizeDerivToken(customToken),
                    app_id: customAppId.trim() || "1089",
                    account_id: data.active_account?.account_id || "",
                    symbol: p.symbol,
                    contract_type: p.contract_type,
                    stake: p.stake,
                    currency: data.active_account?.currency || "USD",
                    duration: data.risk_config?.contract_duration_ticks || 5,
                    multiplier: data.risk_config?.multiplier_value || 100
                  })
                });
                const r: { ok?: boolean; network?: boolean; result?: "WIN" | "LOSS"; profit?: number; payout?: number; contract_id?: string; error?: string } = await execRes.json();
                await fetch("/api/trade/settle", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    uuid: p.trade_uuid,
                    result: r.ok ? r.result || "LOSS" : "LOSS",
                    profit: r.ok ? Number(r.profit) || 0 : (r.network ? 0 : -p.stake),
                    payout: r.ok ? Number(r.payout) || 0 : 0,
                    contract_id: r.contract_id,
                    error: r.error,
                    nocharge: !r.ok && Boolean(r.network)
                  })
                });
              } catch {
                // Échec réseau : ordre annulé SANS débit
                try {
                  await fetch("/api/trade/settle", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ uuid: p.trade_uuid, result: "LOSS", profit: 0, payout: 0, error: "Exécution impossible (réseau)", nocharge: true })
                  });
                } catch { /* ignoré */ }
              } finally {
                inFlightRef.current.delete(p.trade_uuid);
              }
            })();
          }
        }
        if (data.market_scanner && data.market_scanner.length > 0) {
          setScanner(data.market_scanner);
          const now = new Date().toLocaleTimeString("fr-FR");
          setScannerHistory((prev) => {
            const next: Record<string, { time: string; price: number }[]> = { ...prev };
            for (const s of data.market_scanner) {
              const arr = [...(next[s.symbol] || []), { time: now, price: s.price }];
              next[s.symbol] = arr.slice(-45);
            }
            return next;
          });
        }
      }
      const symRes = await fetch("/api/symbols/active");
      if (symRes.ok) {
        const symData = await symRes.json();
        setSymbolsList(symData.symbols || []);
      }
      const tradesRes = await fetch("/api/trades/history");
      if (tradesRes.ok) {
        const tradesData = await tradesRes.json();
        setTradeHistory(tradesData.trades || []);
        const newest = tradesData.trades?.[0];
        if (newest && newest.result !== "PENDING" && newest.trade_uuid !== lastTradeRef.current) {
          if (lastTradeRef.current !== "" && soundOn) playTradeSound(newest.result === "WIN");
          lastTradeRef.current = newest.trade_uuid;
        }
      }
      const logsRes = await fetch("/api/logs");
      if (logsRes.ok) {
        const logsData = await logsRes.json();
        setLogs(logsData.logs || []);
      }
      setPriceHistory((prev) => {
        const last = prev[prev.length - 1] || { time: "10:00:00", price: 2450.0, latency: 45 };
        const delta = (Math.random() - 0.49) * 3.2;
        const nextPrice = Number((last.price + delta).toFixed(2));
        const updated = [...prev, { time: new Date().toLocaleTimeString("fr-FR"), price: nextPrice, latency: 45 }];
        return updated.slice(-35);
      });
    } catch (e) {
      console.error("Erreur de synchronisation API :", e);
    }
  };

  const handleStartBot = async () => { try { await fetch("/api/bot/start", { method: "POST" }); fetchInitialData(); } catch (e) { console.error(e); } };
  const handleStopBot = async () => { try { await fetch("/api/bot/stop", { method: "POST" }); fetchInitialData(); } catch (e) { console.error(e); } };
  const handleTriggerKillSwitch = async () => { try { await fetch("/api/bot/kill-switch", { method: "POST" }); fetchInitialData(); } catch (e) { console.error(e); } };
  const handleReleaseKillSwitch = async () => { try { await fetch("/api/bot/release-kill-switch", { method: "POST" }); fetchInitialData(); } catch (e) { console.error(e); } };

  const toggleLiveMode = async (on: boolean) => {
    setLiveEnabled(on);
    try {
      await fetch("/api/config/risk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ execution_mode: on ? "LIVE" : "SIM" })
      });
      fetchInitialData();
    } catch (e) { console.error(e); }
  };

  const handleSwitchAccount = async (targetType: "virtual" | "real") => {
    // Bascule vers le compte connecté correspondant (ou repli par défaut)
    const allAccounts = botStatus?.all_accounts || [];
    const found = allAccounts.find((a) => a.account_type === targetType);
    const accId = found ? found.account_id : (targetType === "virtual" ? "VRTC9876543" : "CR1234567");
    try {
      await fetch("/api/account/switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account_id: accId }) });
      fetchInitialData();
    } catch (e) { console.error(e); }
  };

  const handleConfigSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingConfig(true);
    try {
      await fetch("/api/config/risk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(riskConfig) });
      fetchInitialData();
    } catch (err) { console.error(err); } finally { setIsSubmittingConfig(false); }
  };

  // ---- Détection automatique du type de compte pendant la saisie ----
  const handleAccountIdChange = (value: string) => {
    const clean = value.trim();
    setCustomAccountId(clean);
    setConnectionFeedback("");
    const upper = clean.toUpperCase();
    // Nouveau format 2026 : identifiant type UUID (ex: 019d....3b15 ou 019d-xxxx-3b15)
    const isUuidLike = /^[0-9A-F][0-9A-F.\-]{6,}$/i.test(clean);
    if (upper.startsWith("VR")) {
      setAccountType("virtual");
      setConnectionFeedback("✓ Compte Démo détecté automatiquement (argent virtuel)");
    } else if (upper.startsWith("CR") || upper.startsWith("MLT") || upper.startsWith("MF")) {
      setAccountType("real");
      setConnectionFeedback("✓ Compte Réel détecté automatiquement (argent réel)");
    } else if (isUuidLike) {
      setConnectionFeedback("✓ Identifiant nouvelle génération (2026) reconnu — choisissez le type de compte juste en dessous");
    } else if (clean.length > 0) {
      setAccountType(null);
      setConnectionFeedback("⚠ Format non reconnu. Sur Deriv, cliquez sur l'icône de copie 📋 à côté de votre identifiant pour coller le code complet.");
    } else {
      setAccountType(null);
    }
  };

  const handleOAuthSimulateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const accId = customAccountId.trim();
    if (!accId) return;
    if (!accountType) {
      setConnectionFeedback("⚠ Choisissez le type de compte (Virtuel ou Réel) juste en dessous avant de synchroniser.");
      return;
    }
    setIsConnecting(true);
    setConnectionFeedback("");
    setDiagLines([]);
    const providedToken = sanitizeDerivToken(customToken);
    try {
      const appIdUsed = customAppId.trim() || "1089";
      const callbackUrl = `/api/oauth/callback?acct1=${encodeURIComponent(accId)}&token1=${encodeURIComponent(providedToken || "SIM")}&cur1=USD&type1=${accountType}&app_id=${encodeURIComponent(appIdUsed)}`;
      const announceLive = (act: { loginid: string; balance: number; currency: string; validated?: boolean }) => {
        const shortId = act.loginid.length > 14 ? `${act.loginid.slice(0, 6)}…${act.loginid.slice(-4)}` : act.loginid;
        setConnectedToast(
          act.balance > 0
            ? `Vrai compte ${shortId} · Solde réel : ${act.balance.toLocaleString("fr-FR", { minimumFractionDigits: 2 })} ${act.currency}`
            : `Jeton PAT validé par Deriv ✓ · Compte ${shortId} lié`
        );
        setTimeout(() => setConnectedToast(""), 6000);
      };

      // ---- JETON PAT (2026) : le SERVEUR d'abord (route REST officielle + réseau fiable) ----
      if (providedToken.toUpperCase().startsWith("PAT")) {
        setConnectionFeedback("🔐 Validation du jeton PAT auprès des serveurs Deriv…");
        let serverAttempts: { label: string; ok: boolean; detail: string }[] = [];
        const res = await fetch(callbackUrl);
        if (res.ok) {
          const data: { live?: boolean; accounts?: { loginid: string; balance: number; currency: string; validated?: boolean; is_virtual?: boolean }[]; error_code?: string; error?: string; attempts?: { label: string; ok: boolean; detail: string }[] } | null = await res.json().catch(() => null);
          if (data?.attempts) { setDiagLines(data.attempts); serverAttempts = data.attempts; }
          if (data?.live && data.accounts && data.accounts.length > 0) {
            const act = data.accounts.find((a) => (accountType === "real" ? !a.is_virtual : true)) || data.accounts[0];
            setIsOAuthModalOpen(false);
            setConnectionFeedback("");
            announceLive(act);
            await fetchInitialData();
            return;
          }
        }
        // Dernier recours : tentative directe depuis le navigateur
        const live = await authorizeDerivInBrowser(providedToken, appIdUsed, accId);
        if (live.accounts && live.accounts.length > 0) {
          await fetch("/api/account/register-live", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accounts: live.accounts, preferred: accountType })
          });
          const act = live.accounts[0];
          setIsOAuthModalOpen(false);
          setConnectionFeedback("");
          announceLive(act);
          await fetchInitialData();
          return;
        }
        const expiredHint =
          serverAttempts.some((a) => /expired/i.test(a.detail)) || /expired/i.test(live.error || "");
        setConnectionFeedback(
          expiredHint
            ? "⚠ Deriv répond « jeton invalide ou expiré ». Ce jeton a sans doute été révoqué pendant vos essais. Créez un NOUVEAU jeton, ne le supprimez pas, puis cliquez « 🩺 Tester ce jeton » immédiatement."
            : friendlyDerivError(live.errorCode || "InvalidToken", live.error)
        );
        return;
      }

      // ---- ANCIENS JETONS : connexion DIRECTE depuis le navigateur d'abord ----
      if (providedToken) {
        setConnectionFeedback("🔌 Connexion directe à Deriv depuis votre navigateur…");
        const live = await authorizeDerivInBrowser(providedToken);
        if (live.accounts && live.accounts.length > 0) {
          await fetch("/api/account/register-live", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accounts: live.accounts, preferred: accountType })
          });
          setIsOAuthModalOpen(false);
          setConnectionFeedback("");
          announceLive(live.accounts[0]);
          await fetchInitialData();
          return;
        }
        if (live.error) {
          setConnectionFeedback(friendlyDerivError(live.errorCode, live.error));
          return;
        }
      }

      // ---- ÉTAPE 2 : relais serveur (mode découverte ou sans token) ----
      const token = providedToken || "SIM_TOKEN_2026";
      const res = await fetch(`/api/oauth/callback?acct1=${encodeURIComponent(accId)}&token1=${encodeURIComponent(token)}&cur1=USD&type1=${accountType}`);
      if (res.ok) {
        const data: { live?: boolean; error?: string; error_code?: string } | null = await res.json().catch(() => null);
        const shortId = accId.length > 14 ? `${accId.slice(0, 6)}…${accId.slice(-4)}` : accId;
        if (data && data.live === false && providedToken) {
          setConnectionFeedback(friendlyDerivError(data.error_code || null, data.error || null));
        } else {
          setIsOAuthModalOpen(false);
          setConnectionFeedback("");
          setConnectedToast(data?.live ? `Vrai compte Deriv ${shortId} synchronisé !` : `Compte ${shortId} connecté`);
          setTimeout(() => setConnectedToast(""), 5000);
        }
        await fetchInitialData();
      } else {
        setConnectionFeedback("⚠ La synchronisation a échoué. Vérifiez votre identifiant puis réessayez.");
      }
    } catch (err) {
      console.error("Erreur OAuth :", err);
      setConnectionFeedback("⚠ Impossible de joindre le serveur. Réessayez dans quelques secondes.");
    } finally {
      setIsConnecting(false);
    }
  };

  const riskConfigFromStatus = botStatus?.risk_config;
  const [riskConfig, setRiskConfig] = useState({
    risk_mode: "FIXED", base_stake: 10.0, martingale_max_steps: 3, martingale_multiplier: 2.1,
    compounding_rate: 50.0, daily_stop_loss: 150.0, global_take_profit: 300.0, max_latency_ms: 200,
    max_trades_per_session: 20, stop_after_consecutive_losses: 3, contract_duration_ticks: 5,
    contract_family: "RISE_FALL", multiplier_value: 100
  });
  useEffect(() => { if (riskConfigFromStatus) setRiskConfig(riskConfigFromStatus); }, [riskConfigFromStatus]);

  const currentAccount = botStatus?.active_account || { account_id: "VRTC9876543", account_type: "virtual" as const, currency: "USD", balance: 10000.00, is_active: true };
  const sessionStats = botStatus?.session_stats || { profit: 0.0, wins: 0, losses: 0, win_rate: 0.0, total_trades: 0 };
  const networkInfo = botStatus?.network || { latency_ms: 45, is_safe: true };
  const isRunning = botStatus?.is_running || false;
  const isKillSwitchActive = botStatus?.kill_switch_active || false;
  const chartData = scannerHistory[selectedSymbol] && scannerHistory[selectedSymbol].length > 0
    ? scannerHistory[selectedSymbol]
    : priceHistory.map((p) => ({ time: p.time, price: p.price }));
  const currentPrice = chartData.length > 0 ? chartData[chartData.length - 1].price : 2450.50;
  const prevPrice = chartData.length > 1 ? chartData[chartData.length - 2].price : currentPrice;
  const isPriceUp = currentPrice >= prevPrice;
  const selectedScannerEntry = scanner.find((s) => s.symbol === selectedSymbol);

  // RSI simplifié calculé en direct sur l'historique des prix pour la jauge explicative
  const liveRsi = React.useMemo(() => {
    const prices = priceHistory.map((p) => p.price);
    if (prices.length < 15) return 50;
    let gains = 0;
    let losses = 0;
    for (let i = prices.length - 14; i < prices.length; i++) {
      const d = prices[i] - prices[i - 1];
      if (d >= 0) gains += d;
      else losses -= d;
    }
    if (losses === 0) return 100;
    const rs = gains / losses;
    return Math.round(100 - 100 / (1 + rs));
  }, [priceHistory]);

  // Cycle de vie d'un trade (machine à états) pour l'onglet explicatif
  const LIFECYCLE = [
    { t: "SIGNAL", icon: <Activity className="w-4 h-4" />, d: "L'algorithme compare l'EMA 20 et l'EMA 50, vérifie que le RSI est dans une zone saine et mesure la volatilité avec l'ATR. Si tout est aligné, un signal naît." },
    { t: "PROPOSAL", icon: <Webhook className="w-4 h-4" />, d: "Le bot demande à Deriv le prix exact et le gain potentiel (payout) du contrat via une requête « proposal »." },
    { t: "BUY", icon: <DollarSign className="w-4 h-4" />, d: "Le contrat Rise ou Fall est acheté avec la mise calculée par votre mode de risque : Fixe, Martingale Intelligente ou Compounding." },
    { t: "MONITORING", icon: <Eye className="w-4 h-4" />, d: "Le bot surveille le prix tick par tick pendant toute la durée du contrat (5 ticks)." },
    { t: "RESULT", icon: <Award className="w-4 h-4" />, d: "Gain ou perte enregistré, solde mis à jour. La Martingale avance d'un palier en cas de perte, ou se réinitialise en cas de gain." },
  ];

  const displaySymbols = symbolsList.length > 0 ? symbolsList : [
    { symbol: "R_100", display_name: "Volatility 100", submarket: "24/7", market: "Synth" },
    { symbol: "R_75", display_name: "Volatility 75", submarket: "24/7", market: "Synth" },
    { symbol: "1HZ75V", display_name: "Volatility 75 (1s)", submarket: "24/7", market: "Synth" },
    { symbol: "1HZ50V", display_name: "Volatility 50 (1s)", submarket: "24/7", market: "Synth" },
  ];

  return (
    <div className="min-h-screen pb-12">
      {/* ============ EN-TÊTE ============ */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-md sticky top-0 z-40 px-4 lg:px-8 py-3.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/20 float-slow">
              <Zap className="w-6 h-6 text-slate-950 fill-current" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="font-display font-bold text-lg shimmer-text">TraderScheme</span>
                <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-mono">{APP_BUILD}</span>
                {liveEnabled && (
                  <span className="text-[10px] uppercase font-black px-2 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/40 animate-pulse">
                    ⚡ Mode Réel
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 font-medium">Bot de Trading 24/7 · Marchés Synthétiques</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3 bg-slate-950/80 p-1.5 rounded-xl border border-slate-800 w-full lg:w-auto justify-between lg:justify-start">
            <div className="flex bg-slate-900 rounded-lg p-1">
              <button onClick={() => handleSwitchAccount("virtual")} className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all ${currentAccount.account_type === "virtual" ? "bg-indigo-600 text-white shadow-sm" : "text-slate-400 hover:text-slate-200"}`}>
                <div className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                <span>Virtuel (Démo)</span>
              </button>
              <button onClick={() => handleSwitchAccount("real")} className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all ${currentAccount.account_type === "real" ? "bg-emerald-600 text-white shadow-sm" : "text-slate-400 hover:text-slate-200"}`}>
                <div className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Réel (Live)</span>
              </button>
            </div>
            <div className="px-3 border-l border-slate-800 flex flex-col justify-center min-w-[130px]">
              <span className="text-[10px] text-slate-400 uppercase font-bold flex items-center space-x-1">
                <span className={`w-1.5 h-1.5 rounded-full ${botStatus ? "bg-emerald-400" : "bg-slate-600"}`} />
                <span>{currentAccount.account_type === "virtual" ? "Compte Démo" : "Compte Réel"}</span>
              </span>
              <span className="text-sm font-black tracking-tight text-white flex items-center font-mono">
                {currentAccount.balance.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span className="ml-1 text-xs text-emerald-400 font-bold">{currentAccount.currency}</span>
              </span>
              <span className="text-[9px] text-slate-500 font-mono truncate max-w-[130px]" title={currentAccount.account_id}>
                {currentAccount.account_id}
              </span>
              {lastBalanceSync && Date.now() - lastBalanceSync < 30000 && (
                <span className="text-[8px] text-emerald-500/90 font-bold flex items-center space-x-1">
                  <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse" />
                  <span>solde Deriv à jour</span>
                </span>
              )}
            </div>
            <button onClick={() => { setIsOAuthModalOpen(true); setCustomAccountId(currentAccount.account_id !== "VRTC9876543" ? currentAccount.account_id : ""); }} className="ml-2 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-bold text-xs px-3.5 py-2 rounded-lg shadow transition-all flex items-center space-x-1.5">
              <Globe className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Se connecter avec Deriv</span>
              <span className="sm:hidden">Deriv</span>
            </button>
          </div>
        </div>

        {/* Bandeau défilant des marchés 24/7 (élément vivant) */}
        <div className="max-w-7xl mx-auto mt-2 overflow-hidden">
          <div className="ticker-track flex space-x-6 whitespace-nowrap text-[11px] font-mono text-slate-500 w-max">
            {[...displaySymbols, ...displaySymbols].map((s, i) => (
              <span key={i} className="flex items-center space-x-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${i % 3 === 0 ? "bg-emerald-400" : "bg-slate-600"}`} />
                <span className="text-slate-300 font-bold">{s.display_name}</span>
                <span className="text-emerald-500">24/7</span>
              </span>
            ))}
          </div>
        </div>
      </header>

      {/* ============ TOAST DE CONNEXION RÉUSSIE ============ */}
      {connectedToast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] bg-emerald-600 text-white text-xs font-black px-4 sm:px-5 py-3 rounded-xl shadow-2xl shadow-emerald-600/30 flex items-center space-x-2 border border-emerald-400/50">
          <CheckCircle2 className="w-4 h-4" />
          <span>Compte {connectedToast} synchronisé avec succès !</span>
        </div>
      )}

      {/* ============ BANDEAU BIENVENUE DÉBUTANT ============ */}
      {showWelcome && (
        <div className="max-w-7xl mx-auto mt-4 px-4 lg:px-8">
          <div className="bg-gradient-to-r from-emerald-950/70 to-slate-900 border border-emerald-500/30 rounded-xl p-4 flex items-start justify-between gap-4">
            <div className="flex items-start space-x-3">
              <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h4 className="font-display font-bold text-sm text-white">Bienvenue sur TraderScheme !</h4>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Votre compte <span className="text-indigo-300 font-bold">Démo</span> est déjà sélectionné pour tester sans risque.
                  Cliquez sur <span className="text-emerald-400 font-bold">« Se connecter avec Deriv »</span> en haut à droite pour lier votre vrai compte (ex : votre démo à 9 684,50 $),
                  puis sur <span className="text-emerald-400 font-bold">« Démarrer le Trading 24/7 »</span>.
                </p>
              </div>
            </div>
            <button onClick={() => setShowWelcome(false)} className="text-slate-500 hover:text-white transition shrink-0" aria-label="Fermer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ============ ALERTE SÉCURITÉ ============ */}
      {(isKillSwitchActive || !networkInfo.is_safe) && (
        <div className="max-w-7xl mx-auto mt-4 px-4 lg:px-8">
          <div className={`p-3 rounded-xl border flex items-center justify-between shadow-lg animate-pulse ${isKillSwitchActive ? "bg-red-950/80 border-red-500/50 text-red-200" : "bg-amber-950/80 border-amber-500/50 text-amber-200"}`}>
            <div className="flex items-center space-x-3">
              <ShieldAlert className="w-6 h-6 text-red-400 shrink-0" />
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider">{isKillSwitchActive ? "STOP D'URGENCE ACTIVÉ (KILL SWITCH)" : "ALERTE SÉCURITÉ : LATENCE DE LIGNE"}</h4>
                <p className="text-xs opacity-90">
                  {isKillSwitchActive
                    ? "Toutes les positions ont été clôturées. Le trading automatique est totalement verrouillé."
                    : `Le ping de ligne actuel (${networkInfo.latency_ms}ms) dépasse le seuil de sécurité (${riskConfig.max_latency_ms}ms). Trades suspendus.`}
                </p>
              </div>
            </div>
            {isKillSwitchActive && (
              <button onClick={handleReleaseKillSwitch} className="bg-red-600 hover:bg-red-500 text-white text-xs font-black px-4 py-2 rounded-lg transition shadow">RÉACTIVER LE TRADING</button>
            )}
          </div>
        </div>
      )}

      {/* ============ CONTENU PRINCIPAL ============ */}
      <main className="max-w-7xl mx-auto mt-6 px-4 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* ---- Panneau de contrôle gauche ---- */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm card-hover">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-black uppercase text-slate-400 tracking-wider flex items-center space-x-2">
                <Cpu className="w-4 h-4 text-emerald-400" />
                <span>Moteur de Trading</span>
              </h3>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wide border flex items-center space-x-1.5 ${isRunning ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30" : "bg-slate-800 text-slate-400 border-slate-700"}`}>
                <span className={`w-2 h-2 rounded-full ${isRunning ? "bg-emerald-400 pulse-ring" : "bg-slate-500"}`} />
                <span>{isRunning ? "EN LIGNE" : "EN ATTENTE"}</span>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 mb-4">
              <button onClick={isRunning ? handleStopBot : handleStartBot} disabled={isKillSwitchActive && !isRunning} className={`col-span-2 py-3 rounded-xl font-black text-sm uppercase tracking-wide transition-all shadow-lg flex items-center justify-center space-x-2 ${isRunning ? "bg-amber-600 hover:bg-amber-500 text-white" : "bg-emerald-500 hover:bg-emerald-400 text-slate-950"} ${isKillSwitchActive ? "opacity-50 cursor-not-allowed" : ""}`}>
                {isRunning ? (<><Square className="w-4 h-4 fill-current" /><span>Mettre en Pause</span></>) : (<><Play className="w-4 h-4 fill-current" /><span>Démarrer le Trading 24/7</span></>)}
              </button>
              <button onClick={handleTriggerKillSwitch} disabled={isKillSwitchActive} className={`col-span-2 py-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center space-x-2 border ${isKillSwitchActive ? "bg-red-950/40 border-red-800 text-red-500 cursor-not-allowed" : "bg-red-600/10 hover:bg-red-600 border-red-500/30 hover:border-red-600 text-red-400 hover:text-white shadow-lg shadow-red-600/10"}`}>
                <ShieldAlert className="w-4 h-4" />
                <span>KILL SWITCH D'URGENCE</span>
              </button>
            </div>

            {/* Commutateur Simulation / Réel */}
            <div className={`mb-4 rounded-xl border p-3 transition-colors ${liveEnabled ? "bg-red-500/10 border-red-500/40" : "bg-slate-950 border-slate-800"}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center space-x-2.5 min-w-0">
                  {liveEnabled ? <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" /> : <Cpu className="w-4 h-4 text-slate-400 shrink-0" />}
                  <div className="min-w-0">
                    <p className={`text-xs font-black ${liveEnabled ? "text-red-300" : "text-slate-200"}`}>
                      {liveEnabled ? "MODE RÉEL ACTIF" : "Mode Simulation"}
                    </p>
                    <p className="text-[10px] text-slate-500 truncate">
                      {liveEnabled ? "Ordres envoyés sur votre compte Deriv" : "Trades simulés localement, sans risque"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleLiveMode(!liveEnabled)}
                  disabled={!customToken.trim() && !liveEnabled}
                  className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${liveEnabled ? "bg-red-500" : "bg-slate-700"} ${!customToken.trim() && !liveEnabled ? "opacity-40 cursor-not-allowed" : ""}`}
                  aria-label="Basculer le mode d'exécution"
                >
                  <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${liveEnabled ? "left-[22px]" : "left-0.5"}`} />
                </button>
              </div>
              {liveEnabled && (
                <p className="text-[10px] text-red-300/90 mt-2 leading-relaxed">
                  ⚠️ De vrais ordres seront placés avec votre mise actuelle ({riskConfig.base_stake}$). Le jeton de la session est requis.
                </p>
              )}
              {!liveEnabled && !customToken.trim() && (
                <p className="text-[10px] text-slate-500 mt-2">Connectez-vous avec votre jeton pour activer le Mode Réel.</p>
              )}

              {/* Test de liaison transparent */}
              <div className="mt-3 pt-3 border-t border-slate-800/70">
                <button
                  type="button"
                  onClick={runLinkTest}
                  disabled={linkTesting || !customToken.trim()}
                  className={`w-full text-[10px] font-black uppercase tracking-wider py-2 rounded-lg border transition flex items-center justify-center space-x-1.5 ${
                    linkTesting ? "bg-slate-800 text-slate-400 border-slate-700" : "bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border-sky-500/30"
                  } ${!customToken.trim() ? "opacity-40 cursor-not-allowed" : ""}`}
                >
                  {linkTesting ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3" />}
                  <span>{linkTesting ? "Interrogation de Deriv…" : "🔌 Tester la liaison Deriv"}</span>
                </button>
                {linkTest && (
                  <div className="mt-2 space-y-1.5">
                    {linkTest.steps.map((s, i) => (
                      <div key={i} className="flex items-start space-x-2 text-[10px] leading-relaxed">
                        <span className={`mt-0.5 w-3.5 h-3.5 rounded flex items-center justify-center text-[8px] font-black shrink-0 border ${s.ok ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" : "bg-red-500/10 text-red-400 border-red-500/25"}`}>
                          {s.ok ? "✓" : "✗"}
                        </span>
                        <span className="text-slate-300">
                          <span className="font-bold">{s.label}</span>
                          <span className={`block font-mono ${s.ok ? "text-slate-500" : "text-red-300"}`}>{s.detail}</span>
                        </span>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={async () => { try { await navigator.clipboard.writeText(linkTest.steps.map((s) => `${s.ok ? "OK" : "KO"} · ${s.label} → ${s.detail}`).join("\n")); } catch { /* */ } }}
                      className="text-[9px] font-bold text-sky-400 hover:text-sky-300 flex items-center space-x-1"
                    >
                      <Copy className="w-3 h-3" /><span>Copier le rapport</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2 pt-3 border-t border-slate-800">
              <label className="text-xs font-bold text-slate-300 flex items-center justify-between">
                <span>Marché Synthétique (24/7)</span>
                <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded font-mono font-bold">Volatilité</span>
              </label>
              <select value={selectedSymbol} onChange={(e) => setSelectedSymbol(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 transition shadow-inner">
                {displaySymbols.map((sym) => (<option key={sym.symbol} value={sym.symbol}>{sym.display_name} ({sym.submarket})</option>))}
              </select>
            </div>

            {/* Compteurs de session définis par l'utilisateur */}
            <div className="space-y-2 pt-3 border-t border-slate-800 mt-4 text-[11px]">
              <div className="flex justify-between items-center">
                <span className="text-slate-400 font-bold">Trades de la session</span>
                <span className="font-mono font-black text-slate-200">
                  {sessionStats.total_trades} / {riskConfig.max_trades_per_session === 0 ? "∞" : riskConfig.max_trades_per_session}
                </span>
              </div>
              <div className="w-full bg-slate-950 h-1.5 rounded-full overflow-hidden border border-slate-800">
                <div className="h-full bg-sky-500 transition-all duration-500" style={{ width: `${riskConfig.max_trades_per_session > 0 ? Math.min(100, (sessionStats.total_trades / riskConfig.max_trades_per_session) * 100) : 0}%` }} />
              </div>
              <div className="flex justify-between items-center pt-1">
                <span className="text-slate-400 font-bold">Pertes consécutives</span>
                <span className={`font-mono font-black ${(botStatus?.consecutive_losses ?? 0) >= riskConfig.stop_after_consecutive_losses - 1 ? "text-red-400" : (botStatus?.consecutive_losses ?? 0) >= 1 ? "text-amber-400" : "text-emerald-400"}`}>
                  {botStatus?.consecutive_losses ?? 0} / {riskConfig.stop_after_consecutive_losses}
                </span>
              </div>
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Le bot s'arrête tout seul après {riskConfig.stop_after_consecutive_losses} pertes d'affilée pour protéger votre capital.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 shadow-xl card-hover">
              <span className="text-[11px] font-bold uppercase text-slate-400 flex items-center space-x-1"><DollarSign className="w-3.5 h-3.5 text-emerald-400" /><span>P&L Session</span></span>
              <div className={`text-xl font-black mt-1 font-mono ${sessionStats.profit >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                {sessionStats.profit >= 0 ? "+" : ""}{sessionStats.profit.toFixed(2)}$
              </div>
              <p className="text-[10px] text-slate-400 mt-1">Objectif : +{riskConfig.global_take_profit}$</p>
            </div>
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 shadow-xl card-hover">
              <span className="text-[11px] font-bold uppercase text-slate-400 flex items-center space-x-1"><Award className="w-3.5 h-3.5 text-indigo-400" /><span>Réussite</span></span>
              <div className="text-xl font-black text-white mt-1 font-mono">{sessionStats.win_rate}%</div>
              <p className="text-[10px] text-slate-400 mt-1">{sessionStats.wins} V / {sessionStats.losses} P</p>
            </div>
          </div>

          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 shadow-xl card-hover">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase text-slate-400 flex items-center space-x-1.5"><Activity className="w-4 h-4 text-emerald-400" /><span>Latence (Ping)</span></span>
              <span className={`text-xs font-mono font-bold px-2 py-0.5 rounded ${networkInfo.latency_ms <= 100 ? "bg-emerald-500/10 text-emerald-400" : networkInfo.latency_ms <= 200 ? "bg-amber-500/10 text-amber-400" : "bg-red-500/10 text-red-400"}`}>{networkInfo.latency_ms} ms</span>
            </div>
            <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden border border-slate-800">
              <div className={`h-full transition-all duration-300 ${networkInfo.latency_ms <= 100 ? "bg-emerald-500" : networkInfo.latency_ms <= 200 ? "bg-amber-500" : "bg-red-500"}`} style={{ width: `${Math.min(100, (networkInfo.latency_ms / Math.max(1, riskConfig.max_latency_ms)) * 100)}%` }} />
            </div>
            <p className="text-[11px] text-slate-400 mt-2 flex items-center justify-between">
              <span>Seuil : {riskConfig.max_latency_ms} ms</span>
              <span className={networkInfo.is_safe ? "text-emerald-400 font-bold" : "text-red-400 font-bold"}>{networkInfo.is_safe ? "✓ Sécurisé" : "⚠ Suspicion"}</span>
            </p>
          </div>
        </div>

        {/* ---- Panneau droit : onglets ---- */}
        <div className="lg:col-span-8 space-y-6">
          <div className="flex gap-2 border-b border-slate-800 pb-2 overflow-x-auto nice-scroll">
            {[
              { id: "chart" as const, icon: <TrendingUp className="w-4 h-4" />, label: "Graphique" },
              { id: "config" as const, icon: <Sliders className="w-4 h-4" />, label: "Risque" },
              { id: "logs" as const, icon: <Terminal className="w-4 h-4" />, label: "Journal" },
              { id: "guide" as const, icon: <BookOpen className="w-4 h-4" />, label: "Guide" },
            ].map((tab) => (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)} className={`shrink-0 whitespace-nowrap px-3 sm:px-4 py-2 rounded-xl text-[10px] sm:text-xs font-black uppercase tracking-wider transition-all flex items-center space-x-1.5 sm:space-x-2 ${activeTab === tab.id ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30" : "text-slate-400 hover:bg-slate-900 border border-transparent"}`}>
                {tab.icon}<span>{tab.label}</span>
                <span className="hidden lg:inline text-slate-500 normal-case font-bold">
                  {tab.id === "chart" ? "Temps Réel" : tab.id === "config" ? "& Config" : tab.id === "logs" ? "(Français)" : "Complet"}
                </span>
              </button>
            ))}
          </div>

          {activeTab === "chart" && (
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
              {/* ---- Scanner multi-marchés ---- */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h5 className="text-xs font-bold uppercase text-slate-400 flex items-center space-x-1.5">
                    <Globe className="w-4 h-4 text-emerald-400" />
                    <span>Scanner Volatility — <span className="text-emerald-400">{scanner.length || 10}</span> marchés analysés en direct</span>
                  </h5>
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    <span className={`flex items-center space-x-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                      botStatus?.live_feed
                        ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/30"
                        : "text-amber-400 bg-amber-500/10 border-amber-500/30"
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${botStatus?.live_feed ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
                      <span>{botStatus?.live_feed ? "PRIX DERIV EN DIRECT" : "PRIX SIMULÉS"}</span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">
                      {scanner.filter((s) => s.signal && s.strength >= 40).length} signal(s) fort(s)
                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
                  {(scanner.length > 0 ? scanner : displaySymbols.map((s) => ({ symbol: s.symbol, display_name: s.display_name, price: 0, change_pct: 0, rsi: 50, ema_gap_pct: 0, strength: 0, trend: "FLAT" as const, signal: null }))).map((s) => {
                    const isStrong = s.signal !== null && s.strength >= 40;
                    const isSelected = selectedSymbol === s.symbol;
                    return (
                      <button
                        key={s.symbol}
                        onClick={() => setSelectedSymbol(s.symbol)}
                        className={`text-left rounded-xl border p-2.5 transition-all card-hover ${
                          isStrong
                            ? "border-emerald-500/60 bg-emerald-500/10 shadow-lg shadow-emerald-500/10"
                            : isSelected
                              ? "border-sky-500/50 bg-slate-950"
                              : "border-slate-800 bg-slate-950 hover:border-slate-600"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black text-slate-200 truncate">{s.display_name.replace(" Index", "")}</span>
                          {s.trend === "UP" ? <ArrowUpRight className="w-3 h-3 text-emerald-400 shrink-0" /> : s.trend === "DOWN" ? <ArrowDownRight className="w-3 h-3 text-red-400 shrink-0" /> : <span className="w-3 h-3" />}
                        </div>
                        <div className="flex items-baseline justify-between mt-1">
                          <span className="font-mono text-xs font-bold text-white">{s.price > 0 ? s.price.toFixed(2) : "—"}</span>
                          <span className={`font-mono text-[10px] font-bold ${s.change_pct >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                            {s.change_pct >= 0 ? "+" : ""}{s.change_pct.toFixed(2)}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 rounded-full bg-slate-800 overflow-hidden">
                          <div className={`h-full transition-all duration-500 ${isStrong ? "bg-emerald-400" : "bg-slate-600"}`} style={{ width: `${s.strength}%` }} />
                        </div>
                        <div className="flex items-center justify-between mt-1">
                          <span className="text-[9px] text-slate-500 font-mono">RSI {s.rsi}</span>
                          {isStrong ? (
                            <span className="text-[9px] font-black text-emerald-300 bg-emerald-500/20 px-1.5 py-0.5 rounded animate-pulse">
                              {s.signal} · {s.strength}
                            </span>
                          ) : (
                            <span className="text-[9px] text-slate-600 font-mono">scan…</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-lg font-display font-bold text-white">{selectedSymbol} <span className="text-xs text-slate-400 font-normal font-body">| Tick à Tick 24/7</span></h4>
                  <div className="flex items-center space-x-3 mt-1">
                    <span className={`text-2xl font-black font-mono ${isPriceUp ? "text-emerald-400" : "text-red-400"}`}>{currentPrice.toFixed(2)}</span>
                    <span className={`flex items-center text-xs font-bold px-1.5 py-0.5 rounded font-mono ${isPriceUp ? "bg-emerald-500/10 text-emerald-400" : "bg-red-500/10 text-red-400"}`}>
                      {isPriceUp ? <ArrowUpRight className="w-3.5 h-3.5 mr-0.5" /> : <ArrowDownRight className="w-3.5 h-3.5 mr-0.5" />}
                      {Math.abs(currentPrice - prevPrice).toFixed(2)}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] sm:text-xs font-mono bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800">
                  <span className="text-slate-400 hidden sm:inline">Stratégie :</span>
                  <span className="text-emerald-400 font-bold">Signaux forts ≥ 40/100</span>
                  {selectedScannerEntry && (
                    <span className={`px-1.5 py-0.5 rounded font-black ${selectedScannerEntry.strength >= 40 ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-400"}`}>
                      Force : {selectedScannerEntry.strength}/100
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end space-x-2">
                <div className="flex bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                  <button onClick={() => setChartMode("area")} className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase transition ${chartMode === "area" ? "bg-emerald-500/15 text-emerald-300" : "text-slate-500 hover:text-slate-300"}`}>Courbe</button>
                  <button onClick={() => setChartMode("candles")} className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase transition ${chartMode === "candles" ? "bg-emerald-500/15 text-emerald-300" : "text-slate-500 hover:text-slate-300"}`}>Bougies</button>
                </div>
                <button onClick={() => setSoundOn(!soundOn)} title={soundOn ? "Couper le son" : "Activer le son"} className={`p-1.5 rounded-lg border transition ${soundOn ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-slate-950 border-slate-800 text-slate-500"}`}>
                  {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                </button>
              </div>

              {chartMode === "candles" ? (
                <CandleChart points={chartData} />
              ) : (
              <div className="h-72 w-full bg-slate-950/80 rounded-xl p-2 border border-slate-800/80">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorPrice" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="time" stroke="#475569" fontSize={10} tickFormatter={(val) => (val ? val.toString().slice(-8) : "")} />
                    <YAxis domain={["auto", "auto"]} stroke="#475569" fontSize={10} orientation="right" />
                    <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", borderRadius: "0.5rem", color: "#fff", fontSize: "12px" }} itemStyle={{ color: "#10b981" }} />
                    <Area type="monotone" dataKey="price" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorPrice)" />
                    {chartData.length > 0 && <ReferenceLine y={currentPrice} stroke="#10b981" strokeDasharray="3 3" />}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              )}

              <div className="pt-2">
                <h5 className="text-xs font-bold uppercase text-slate-400 mb-3 flex items-center space-x-1.5"><Layers className="w-4 h-4 text-indigo-400" /><span>Dernières Exécutions</span></h5>
                <div className="overflow-x-auto nice-scroll -mx-1 px-1">
                  <table className="w-full min-w-[560px] text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 uppercase font-bold">
                        <th className="py-2.5 px-3">Marché</th><th className="py-2.5 px-3">Type</th><th className="py-2.5 px-3">Mise</th><th className="py-2.5 px-3">Résultat</th><th className="py-2.5 px-3">Analyse</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-medium">
                      {tradeHistory.length > 0 ? (
                        tradeHistory.slice(0, 5).map((t, idx) => (
                          <tr key={idx} className="hover:bg-slate-800/30 transition">
                            <td className="py-2.5 px-3 font-bold text-white">{t.symbol_name || t.symbol}</td>
                            <td className="py-2.5 px-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${t.contract_type === "CALL" ? "bg-emerald-500/10 text-emerald-400" : "bg-red-500/10 text-red-400"}`}>
                                {t.contract_type === "CALL" ? "RISE" : "FALL"}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono">{t.stake.toFixed(2)}$</td>
                            <td className="py-2.5 px-3">
                              <span className={`font-black font-mono ${t.result === "WIN" ? "text-emerald-400" : t.result === "LOSS" ? "text-red-400" : "text-amber-400"}`}>
                                {t.status === "CANCELLED" ? "ANNULÉ" : t.result === "WIN" ? `+${t.profit.toFixed(2)}$` : t.result === "LOSS" ? `${t.profit.toFixed(2)}$` : "..."}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-300 text-[11px] max-w-xs truncate">{t.reason}</td>
                          </tr>
                        ))
                      ) : (
                        <tr><td colSpan={5} className="py-8 text-center text-slate-500 font-medium">Aucun trade exécuté. Démarrez le bot pour voir les positions automatiques.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === "config" && (
            <form onSubmit={handleConfigSubmit} className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-6">
              <div className="border-b border-slate-800 pb-4">
                <h4 className="text-base font-display font-bold text-white flex items-center space-x-2"><Sliders className="w-5 h-5 text-emerald-400" /><span>Gestion des Mises et Risques</span></h4>
                <p className="text-xs text-slate-400 mt-1">Application instantanée, sans redémarrer le bot.</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Mode de Gestion des Mises</label>
                  <select value={riskConfig.risk_mode} onChange={(e) => setRiskConfig({ ...riskConfig, risk_mode: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500">
                    <option value="FIXED">Mise Fixe (Sécurité Constante)</option>
                    <option value="MARTINGALE">Martingale Intelligente (Paliers protégés)</option>
                    <option value="COMPOUNDING">Compounding (% des gains réinvestis)</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Mise de Base ($ USD)</label>
                  <input type="number" step="0.5" min="1" value={riskConfig.base_stake} onChange={(e) => setRiskConfig({ ...riskConfig, base_stake: parseFloat(e.target.value) || 1 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono" />
                </div>
                {riskConfig.risk_mode === "MARTINGALE" && (
                  <>
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-300">Paliers Martingale Max</label>
                      <input type="number" min="1" max="10" value={riskConfig.martingale_max_steps} onChange={(e) => setRiskConfig({ ...riskConfig, martingale_max_steps: parseInt(e.target.value) || 3 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono" />
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-300">Multiplicateur</label>
                      <input type="number" step="0.1" min="1.1" max="5" value={riskConfig.martingale_multiplier} onChange={(e) => setRiskConfig({ ...riskConfig, martingale_multiplier: parseFloat(e.target.value) || 2.1 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono" />
                    </div>
                  </>
                )}
                {riskConfig.risk_mode === "COMPOUNDING" && (
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-xs font-bold text-slate-300">Taux de Réinvestissement (%)</label>
                    <input type="number" min="5" max="100" value={riskConfig.compounding_rate} onChange={(e) => setRiskConfig({ ...riskConfig, compounding_rate: parseFloat(e.target.value) || 50 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono" />
                  </div>
                )}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Stop Loss Journalier ($)</label>
                  <input type="number" min="10" value={riskConfig.daily_stop_loss} onChange={(e) => setRiskConfig({ ...riskConfig, daily_stop_loss: parseFloat(e.target.value) || 150 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-red-400 focus:outline-none focus:border-red-500 font-mono" />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Take Profit Global ($)</label>
                  <input type="number" min="10" value={riskConfig.global_take_profit} onChange={(e) => setRiskConfig({ ...riskConfig, global_take_profit: parseFloat(e.target.value) || 300 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-emerald-400 focus:outline-none focus:border-emerald-500 font-mono" />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <label className="text-xs font-bold text-slate-300">Seuil de Protection Latence (ms)</label>
                  <input type="number" min="50" max="1000" value={riskConfig.max_latency_ms} onChange={(e) => setRiskConfig({ ...riskConfig, max_latency_ms: parseInt(e.target.value) || 200 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono" />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Nombre Max de Trades / Session</label>
                  <input type="number" min="0" max="500" value={riskConfig.max_trades_per_session} onChange={(e) => setRiskConfig({ ...riskConfig, max_trades_per_session: parseInt(e.target.value) || 0 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-sky-300 focus:outline-none focus:border-sky-500 font-mono" />
                  <p className="text-[10px] text-slate-500">0 = illimité. Le bot se met en pause une fois la limite atteinte.</p>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Arrêt après Pertes Consécutives</label>
                  <input type="number" min="1" max="10" value={riskConfig.stop_after_consecutive_losses} onChange={(e) => setRiskConfig({ ...riskConfig, stop_after_consecutive_losses: parseInt(e.target.value) || 3 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-red-400 focus:outline-none focus:border-red-500 font-mono" />
                  <p className="text-[10px] text-slate-500">Ex : 3 → le bot s'arrête après 3 pertes d'affilée.</p>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Type de Contrats</label>
                  <select
                    value={riskConfig.contract_family}
                    onChange={(e) => setRiskConfig({ ...riskConfig, contract_family: e.target.value as "RISE_FALL" | "MULTIPLIERS" })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="RISE_FALL">Rise / Fall (classique)</option>
                    <option value="MULTIPLIERS">Multiplicateurs (amplifiés)</option>
                  </select>
                </div>
                {riskConfig.contract_family === "MULTIPLIERS" && (
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-300">Valeur du Multiplicateur</label>
                    <input type="number" min="10" max="1000" step="10" value={riskConfig.multiplier_value} onChange={(e) => setRiskConfig({ ...riskConfig, multiplier_value: parseInt(e.target.value) || 100 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-amber-300 focus:outline-none focus:border-amber-500 font-mono" />
                    <p className="text-[10px] text-slate-500">×{riskConfig.multiplier_value} : gains et pertes amplifiés. Prudence en Mode Réel.</p>
                  </div>
                )}
                <div className="space-y-2 md:col-span-2">
                  <label className="text-xs font-bold text-slate-300">Durée des Contrats Réels (ticks)</label>
                  <input type="number" min="1" max="10" value={riskConfig.contract_duration_ticks} onChange={(e) => setRiskConfig({ ...riskConfig, contract_duration_ticks: parseInt(e.target.value) || 5 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-sky-300 focus:outline-none focus:border-sky-500 font-mono" />
                  <p className="text-[10px] text-slate-500">5 ticks par défaut : laisse le temps à la tendance EMA/RSI de se développer. À 1 tick, c'est du pile-ou-face.</p>
                </div>
              </div>
              <div className="pt-4 flex justify-end">
                <button type="submit" disabled={isSubmittingConfig} className="bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-black text-xs uppercase tracking-wider px-6 py-3 rounded-xl shadow-lg transition-all flex items-center space-x-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSubmittingConfig ? "Enregistrement..." : "Appliquer Immédiatement"}</span>
                </button>
              </div>
            </form>
          )}

          {activeTab === "logs" && (
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h4 className="text-sm font-display font-bold text-white flex items-center space-x-2"><Terminal className="w-4 h-4 text-emerald-400" /><span>Journal d'Activité en Temps Réel</span></h4>
                <span className="text-[11px] text-slate-400 font-mono">Flux direct du moteur</span>
              </div>
              <div className="h-96 overflow-y-auto nice-scroll space-y-2 bg-slate-950 p-4 rounded-xl border border-slate-800 font-mono text-xs">
                {logs.length > 0 ? (
                  logs.map((log, index) => {
                    const levelColors: Record<string, string> = {
                      SUCCESS: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
                      ERROR: "text-red-400 bg-red-500/10 border-red-500/20",
                      WARN: "text-amber-400 bg-amber-500/10 border-amber-500/20",
                      INFO: "text-sky-400 bg-sky-500/10 border-sky-500/20"
                    };
                    const badgeColor = levelColors[log.level] || levelColors.INFO;
                    return (
                      <div key={index} className="flex items-start space-x-3 py-1.5 border-b border-slate-900 last:border-0">
                        <span className="text-slate-500 text-[10px] shrink-0">{log.timestamp ? new Date(log.timestamp * 1000).toLocaleTimeString("fr-FR") : "—"}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${badgeColor} shrink-0`}>{log.category || "TRADING"}</span>
                        <span className="text-slate-200 break-words font-sans">{log.message}</span>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-12 text-slate-500 font-sans">En attente de messages... Démarrez le bot pour voir l'activité.</div>
                )}
              </div>
            </div>
          )}

          {activeTab === "guide" && (
            <div className="space-y-6">
              {/* ---- 1 · La connexion sécurisée ---- */}
              <section className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl">
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-black text-emerald-400 mb-1">Chapitre 1</p>
                    <h4 className="font-display font-bold text-white flex items-center space-x-2">
                      <Lock className="w-5 h-5 text-sky-400" />
                      <span>La connexion — comme un badge d'hôtel</span>
                    </h4>
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 hidden sm:block">OAuth 2.0 · OTP · AES-256</span>
                </div>
                <p className="text-sm text-slate-300 leading-relaxed mb-6">
                  Votre <span className="text-sky-300 font-bold">token</span> est votre carte bancaire : il prouve qui vous êtes, mais ne circule jamais sur le réseau.
                  Il sert uniquement à demander un <span className="text-emerald-400 font-bold">OTP</span> — un code à usage unique, comme le badge de votre chambre d'hôtel —
                  qui ouvre la porte du trading une seule fois, puis s'autodétruit.
                </p>
                <div className="grid grid-cols-[auto_1fr_auto_1fr_auto] items-center gap-2">
                  <div className="flex flex-col items-center bg-slate-950 border border-sky-500/30 rounded-xl px-4 py-3 min-w-[104px]">
                    <KeyRound className="w-5 h-5 text-sky-400" />
                    <span className="text-xs font-bold text-slate-200 mt-1.5">Token OAuth</span>
                    <span className="text-[10px] text-slate-500">longue durée · chiffré</span>
                  </div>
                  <div className="relative h-px bg-gradient-to-r from-sky-500/50 to-amber-500/50">
                    <span className="absolute -top-[3px] w-1.5 h-1.5 rounded-full bg-emerald-400 flow-dot" />
                  </div>
                  <div className="flex flex-col items-center bg-slate-950 border border-amber-500/30 rounded-xl px-4 py-3 min-w-[104px]">
                    <Webhook className="w-5 h-5 text-amber-400" />
                    <span className="text-xs font-bold text-slate-200 mt-1.5">REST /otp</span>
                    <span className="text-[10px] text-slate-500">POST · Bearer</span>
                  </div>
                  <div className="relative h-px bg-gradient-to-r from-amber-500/50 to-emerald-500/50">
                    <span className="absolute -top-[3px] w-1.5 h-1.5 rounded-full bg-emerald-400 flow-dot" style={{ animationDelay: "1.2s" }} />
                  </div>
                  <div className="flex flex-col items-center bg-slate-950 border border-emerald-500/30 rounded-xl px-4 py-3 min-w-[104px]">
                    <Radio className="w-5 h-5 text-emerald-400" />
                    <span className="text-xs font-bold text-slate-200 mt-1.5">WebSocket</span>
                    <span className="text-[10px] text-slate-500">?otp=••• jetable</span>
                  </div>
                </div>
              </section>

              {/* ---- 2 · La stratégie ---- */}
              <section className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl">
                <p className="text-[10px] uppercase tracking-wider font-black text-emerald-400 mb-1">Chapitre 2</p>
                <h4 className="font-display font-bold text-white flex items-center space-x-2 mb-5">
                  <TrendingUp className="w-5 h-5 text-emerald-400" />
                  <span>La stratégie « Trend Confirmation » — lire la météo du marché</span>
                </h4>
                <div className="grid md:grid-cols-5 gap-6">
                  <div className="md:col-span-3 space-y-4">
                    {[
                      { n: "01", t: "EMA 20 & EMA 50 — la direction du vent", d: "Deux courbes de moyenne mobile. Quand la rapide (20) croise au-dessus de la lente (50), le marché monte → RISE. En dessous → FALL." },
                      { n: "02", t: "RSI 14 — le thermomètre du marché", d: "Mesure si le marché est « fatigué ». Entre 30 et 70, il est en bonne santé : le bot peut entrer. Au-delà, il attend." },
                      { n: "03", t: "ATR 14 — la force de la houle", d: "Mesure la volatilité. Le bot vérifie que le marché bouge assez pour gagner, mais pas trop pour ne pas se faire surprendre." },
                    ].map((s) => (
                      <div key={s.n} className="flex items-start space-x-4 group">
                        <span className="font-display font-bold text-2xl text-slate-700 group-hover:text-emerald-500 transition-colors leading-none mt-0.5">{s.n}</span>
                        <div>
                          <h5 className="text-sm font-bold text-slate-100">{s.t}</h5>
                          <p className="text-xs text-slate-400 leading-relaxed mt-1">{s.d}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="md:col-span-2 bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col justify-center">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-[10px] uppercase font-black text-slate-500">RSI en direct</span>
                      <span className={`font-mono font-black text-lg ${liveRsi < 30 ? "text-emerald-400" : liveRsi > 70 ? "text-red-400" : "text-slate-200"}`}>{liveRsi}</span>
                    </div>
                    <div className="relative h-3 rounded-full overflow-hidden flex">
                      <div className="w-[30%] bg-emerald-500/50" />
                      <div className="w-[40%] bg-slate-700/70" />
                      <div className="w-[30%] bg-red-500/50" />
                    </div>
                    <div className="relative h-1">
                      <span className="absolute -top-[14px] w-1 h-5 bg-white rounded shadow transition-all duration-700" style={{ left: `calc(${Math.min(100, Math.max(0, liveRsi))}% - 2px)` }} />
                    </div>
                    <div className="flex justify-between text-[9px] text-slate-500 mt-2 font-mono">
                      <span className="text-emerald-500">Survente 30</span>
                      <span>Neutre</span>
                      <span className="text-red-500">Surachat 70</span>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-3 leading-relaxed">
                      {liveRsi < 30 ? "Zone de survente : le bot privilégie les achats (RISE)." : liveRsi > 70 ? "Zone de surachat : le bot privilégie les ventes (FALL)." : "Zone saine : le bot suit la tendance des EMA."}
                    </p>
                  </div>
                </div>
              </section>

              {/* ---- 3 · Le cycle de vie d'un trade ---- */}
              <section className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl">
                <p className="text-[10px] uppercase tracking-wider font-black text-emerald-400 mb-1">Chapitre 3</p>
                <h4 className="font-display font-bold text-white flex items-center space-x-2 mb-5">
                  <Layers className="w-5 h-5 text-indigo-400" />
                  <span>Le cycle de vie d'un trade — cliquez sur chaque étape</span>
                </h4>
                <div className="overflow-x-auto nice-scroll pb-1 -mx-1 px-1">
                <div className="flex items-center min-w-max">
                  {LIFECYCLE.map((s, i) => (
                    <React.Fragment key={s.t}>
                      <button
                        onClick={() => setActiveStep(i)}
                        className={`flex flex-col items-center px-2 sm:px-3 py-2 rounded-xl border transition-all ${
                          activeStep === i
                            ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-300 shadow-lg shadow-emerald-500/10"
                            : "border-transparent text-slate-500 hover:text-slate-300 hover:bg-slate-800/50"
                        }`}
                      >
                        {s.icon}
                        <span className="text-[10px] font-black mt-1.5 font-mono">{s.t}</span>
                      </button>
                      {i < LIFECYCLE.length - 1 && (
                        <div className={`flex-1 h-px ${i < activeStep ? "bg-emerald-500/60" : "bg-slate-800"}`} />
                      )}
                    </React.Fragment>
                  ))}
                </div>
                </div>
                <div className="mt-4 bg-slate-950 border border-slate-800 rounded-xl p-4 flex items-start space-x-3">
                  <span className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-mono font-black text-xs shrink-0">
                    {activeStep + 1}
                  </span>
                  <p className="text-sm text-slate-300 leading-relaxed">{LIFECYCLE[activeStep].d}</p>
                </div>
              </section>

              {/* ---- 4 · Les protections ---- */}
              <section className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl">
                <p className="text-[10px] uppercase tracking-wider font-black text-emerald-400 mb-1">Chapitre 4</p>
                <h4 className="font-display font-bold text-white flex items-center space-x-2 mb-5">
                  <Shield className="w-5 h-5 text-red-400" />
                  <span>Vos garde-fous automatiques</span>
                </h4>
                <div className="grid md:grid-cols-3 gap-4">
                  <div className="md:col-span-2 bg-slate-950 border border-slate-800 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-xs font-black uppercase text-slate-300">Stop Loss & Take Profit</span>
                      <span className="text-[10px] font-mono text-slate-500">P&L : {sessionStats.profit >= 0 ? "+" : ""}{sessionStats.profit.toFixed(2)}$</span>
                    </div>
                    <div className="space-y-3">
                      <div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                          <span className="text-red-400 font-bold">Stop Loss : -{riskConfig.daily_stop_loss}$</span>
                          <span className="font-mono">{Math.min(100, Math.max(0, (Math.max(0, -sessionStats.profit) / riskConfig.daily_stop_loss) * 100)).toFixed(0)}%</span>
                        </div>
                        <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full bg-red-500 transition-all duration-500" style={{ width: `${Math.min(100, (Math.max(0, -sessionStats.profit) / riskConfig.daily_stop_loss) * 100)}%` }} />
                        </div>
                      </div>
                      <div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                          <span className="text-emerald-400 font-bold">Take Profit : +{riskConfig.global_take_profit}$</span>
                          <span className="font-mono">{Math.min(100, Math.max(0, (Math.max(0, sessionStats.profit) / riskConfig.global_take_profit) * 100)).toFixed(0)}%</span>
                        </div>
                        <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full bg-emerald-500 transition-all duration-500" style={{ width: `${Math.min(100, (Math.max(0, sessionStats.profit) / riskConfig.global_take_profit) * 100)}%` }} />
                        </div>
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-3">Le bot s'arrête tout seul dès qu'une de ces deux barres atteint 100%.</p>
                  </div>
                  <div className="space-y-4">
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                      <div className="flex items-center space-x-2 mb-1.5">
                        <Activity className="w-4 h-4 text-amber-400" />
                        <span className="text-xs font-black text-slate-200">Protection Latence</span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">Ping &gt; {riskConfig.max_latency_ms} ms ? Le bot gèle les nouveaux trades pour éviter le slippage.</p>
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                      <div className="flex items-center space-x-2 mb-1.5">
                        <ShieldAlert className="w-4 h-4 text-red-400" />
                        <span className="text-xs font-black text-slate-200">Kill Switch</span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">Un bouton rouge qui ferme tout en une demi-seconde, où que vous soyez.</p>
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
                      <div className="flex items-center space-x-2 mb-1.5">
                        <Layers className="w-4 h-4 text-indigo-400" />
                        <span className="text-xs font-black text-slate-200">Plafond Martingale</span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">Maximum {riskConfig.martingale_max_steps} paliers perdants, puis la mise revient à la base. Votre capital respire.</p>
                    </div>
                  </div>
                </div>
              </section>

              {/* ---- 5 · Diagnostic système ---- */}
              <section className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-black text-emerald-400 mb-1">Chapitre 5</p>
                    <h4 className="font-display font-bold text-white flex items-center space-x-2">
                      <Activity className="w-5 h-5 text-emerald-400" />
                      <span>Diagnostic système complet</span>
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={runSysDiag}
                    disabled={sysDiagRunning}
                    className="bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-300 font-black text-[11px] uppercase tracking-wider px-4 py-2.5 rounded-xl transition flex items-center space-x-2"
                  >
                    {sysDiagRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                    <span>{sysDiagRunning ? "Analyse en cours…" : "Lancer le diagnostic"}</span>
                  </button>
                </div>

                {sysDiag ? (
                  <div className="space-y-2">
                    {sysDiag.checks.map((c) => (
                      <div key={c.id} className={`flex items-start space-x-3 rounded-xl border p-3 transition-colors ${c.ok ? "bg-emerald-500/5 border-emerald-500/20" : "bg-red-500/5 border-red-500/30"}`}>
                        <span className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black shrink-0 border ${c.ok ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" : "bg-red-500/10 text-red-400 border-red-500/25"}`}>
                          {c.ok ? "✓" : "✗"}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-200">{c.label}</p>
                          <p className={`text-[10px] font-mono mt-0.5 ${c.ok ? "text-slate-500" : "text-red-300"}`}>{c.detail}</p>
                        </div>
                      </div>
                    ))}
                    <div className={`rounded-xl border p-3 font-display font-bold text-sm flex items-center space-x-2 ${sysDiag.ok ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-200" : "bg-amber-500/10 border-amber-500/40 text-amber-200"}`}>
                      {sysDiag.ok ? <CheckCircle2 className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                      <span>{sysDiag.ok ? "Système opérationnel — aucun bug détecté." : "Des points nécessitent attention ci-dessus."}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Vérifie en un clic : base de données, moteur, flux de prix Deriv, jeton de session, ordres bloqués et connectivité.</p>
                )}
              </section>
            </div>
          )}
        </div>
      </main>

      {/* ============ FENÊTRE DE CONNEXION DERIV (SIMPLIFIÉE) ============ */}
      {isOAuthModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-6 max-w-lg w-full shadow-2xl relative my-8 max-h-[92vh] overflow-y-auto nice-scroll">
            <button onClick={() => setIsOAuthModalOpen(false)} className="absolute top-4 right-4 text-slate-400 hover:text-white transition" aria-label="Fermer"><X className="w-5 h-5" /></button>

            <div className="flex items-center space-x-3 mb-2">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 flex items-center justify-center text-slate-950"><Globe className="w-6 h-6" /></div>
              <div>
                <h3 className="font-display font-bold text-lg text-white">Connecter votre compte Deriv</h3>
                <p className="text-xs text-slate-400 flex items-center flex-wrap gap-x-2 gap-y-1">
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono font-black text-[10px]">TOKEN v2 · PAT</span>
                  <span>2 petites informations suffisent · Chiffré AES-256</span>
                </p>
              </div>
            </div>

            {/* ---- Frise du protocole officiel Juillet 2026 ---- */}
            <div className="mt-4 mb-5 bg-slate-950/70 border border-slate-800 rounded-xl p-4">
              <p className="text-[10px] uppercase tracking-wider font-black text-slate-500 mb-3">
                Protocole officiel · Nouvelle version du Token (Juillet 2026)
              </p>
              <div className="grid grid-cols-[auto_1fr_auto_1fr_auto] items-center gap-1.5">
                <div className="flex flex-col items-center bg-slate-900 border border-sky-500/30 rounded-lg px-2.5 py-2 min-w-[86px]">
                  <KeyRound className="w-4 h-4 text-sky-400" />
                  <span className="text-[10px] font-bold text-slate-200 mt-1">1 · Token OAuth</span>
                  <span className="text-[9px] text-slate-500">longue durée</span>
                </div>
                <div className="relative h-px bg-gradient-to-r from-sky-500/50 to-amber-500/50">
                  <span className="absolute -top-[3px] w-1.5 h-1.5 rounded-full bg-emerald-400 flow-dot" />
                </div>
                <div className="flex flex-col items-center bg-slate-900 border border-amber-500/30 rounded-lg px-2.5 py-2 min-w-[86px]">
                  <Webhook className="w-4 h-4 text-amber-400" />
                  <span className="text-[10px] font-bold text-slate-200 mt-1">2 · REST /otp</span>
                  <span className="text-[9px] text-slate-500">POST · Bearer</span>
                </div>
                <div className="relative h-px bg-gradient-to-r from-amber-500/50 to-emerald-500/50">
                  <span className="absolute -top-[3px] w-1.5 h-1.5 rounded-full bg-emerald-400 flow-dot" style={{ animationDelay: "1.2s" }} />
                </div>
                <div className="flex flex-col items-center bg-slate-900 border border-emerald-500/30 rounded-lg px-2.5 py-2 min-w-[86px]">
                  <Radio className="w-4 h-4 text-emerald-400" />
                  <span className="text-[10px] font-bold text-slate-200 mt-1">3 · WebSocket</span>
                  <span className="text-[9px] text-slate-500">?otp=•••</span>
                </div>
              </div>
              <p className="text-[10px] text-slate-500 mt-3 leading-relaxed">
                Votre token ne circule <span className="text-slate-300 font-bold">jamais</span> sur le flux de trading :
                il sert uniquement à obtenir un <span className="text-emerald-400 font-bold">OTP jetable</span> qui s'autodétruit après la connexion.
              </p>
            </div>

            {/* Étape 1 : numéro de compte */}
            <form onSubmit={handleOAuthSimulateSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  1. Votre numéro de compte Deriv <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={customAccountId}
                  onChange={(e) => handleAccountIdChange(e.target.value)}
                  placeholder="Ex : 019d...3b15, VRTC1234567 ou CR9876543"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-3 text-sm font-mono text-white focus:outline-none focus:border-emerald-500 transition"
                  required
                />
                {connectionFeedback && (
                  <p className={`text-xs mt-1.5 font-bold ${connectionFeedback.startsWith("✓") ? "text-emerald-400" : "text-amber-400"}`}>{connectionFeedback}</p>
                )}
                {diagTests.length > 0 && (
                  <div className="mt-2 bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[9px] uppercase font-black text-slate-500">Diagnostic complet · {diagTests.length} tests sur les serveurs Deriv</p>
                      <button type="button" onClick={copyDiag} className="text-[9px] font-bold text-sky-400 hover:text-sky-300 flex items-center space-x-1 transition">
                        <Copy className="w-3 h-3" />
                        <span>{diagCopied ? "Copié ✓" : "Copier le rapport"}</span>
                      </button>
                    </div>
                    <div className="space-y-2.5">
                      {diagTests.map((t, i) => (
                        <div key={`${t.id}-${i}`} className="flex items-start space-x-2.5">
                          <span className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black shrink-0 border ${
                            t.ok ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" : "bg-red-500/10 text-red-400 border-red-500/25"
                          }`}>
                            {t.ok ? "✓" : "✗"}
                          </span>
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-slate-200">{t.label}</p>
                            <p className="text-[10px] font-mono text-slate-500 break-all leading-relaxed">{t.detail}</p>
                            <p className={`text-[10px] mt-0.5 leading-relaxed ${t.ok ? "text-emerald-400/90" : "text-amber-300/90"}`}>{t.explanation}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                    {diagVerdict && (
                      <div className={`rounded-xl border p-3.5 ${
                        diagVerdict.code === "OK" ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-100"
                          : diagVerdict.code === "INACTIVE" ? "bg-red-500/10 border-red-500/40 text-red-100"
                            : "bg-amber-500/10 border-amber-500/40 text-amber-100"
                      }`}>
                        <p className="font-display font-bold text-sm flex items-center space-x-2">
                          {diagVerdict.code === "OK" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <ShieldAlert className="w-4 h-4 shrink-0" />}
                          <span>{diagVerdict.title}</span>
                        </p>
                        <p className="text-xs mt-1.5 opacity-90 leading-relaxed">{diagVerdict.detail}</p>
                        {diagVerdict.advice.length > 0 && (
                          <ul className="mt-2.5 space-y-1.5">
                            {diagVerdict.advice.map((a, i) => (
                              <li key={i} className="text-[11px] flex items-start space-x-1.5 leading-relaxed">
                                <span className="font-black shrink-0">→</span>
                                <span>{a}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {diagVerdict.suggested_app_id && (
                          <button
                            type="button"
                            onClick={() => {
                              setCustomAppId(diagVerdict.suggested_app_id || "");
                              setConnectionFeedback(`✓ App ID ${diagVerdict.suggested_app_id} appliqué — cliquez maintenant « Synchroniser avec TraderScheme ».`);
                            }}
                            className="mt-3 w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[11px] uppercase tracking-wider py-2.5 rounded-lg transition flex items-center justify-center space-x-2 shadow-lg shadow-emerald-500/20"
                          >
                    <CheckCircle2 className="w-4 h-4" />
                            <span>Utiliser l'App ID {diagVerdict.suggested_app_id}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {/* Sélecteur du type de compte (nécessaire pour les identifiants nouvelle génération) */}
                <div className="mt-2.5">
                  <span className="text-[10px] uppercase font-black text-slate-500">Type de compte</span>
                  <div className="grid grid-cols-2 gap-2 mt-1.5">
                    <button
                      type="button"
                      onClick={() => setAccountType("virtual")}
                      className={`py-2 rounded-lg text-xs font-bold border transition-all flex items-center justify-center space-x-1.5 ${
                        accountType === "virtual"
                          ? "bg-indigo-600/20 border-indigo-500 text-indigo-300 shadow-sm"
                          : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <div className={`w-2 h-2 rounded-full ${accountType === "virtual" ? "bg-indigo-400 animate-pulse" : "bg-slate-600"}`} />
                      <span>Virtuel (Démo)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccountType("real")}
                      className={`py-2 rounded-lg text-xs font-bold border transition-all flex items-center justify-center space-x-1.5 ${
                        accountType === "real"
                          ? "bg-emerald-600/20 border-emerald-500 text-emerald-300 shadow-sm"
                          : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <div className={`w-2 h-2 rounded-full ${accountType === "real" ? "bg-emerald-400" : "bg-slate-600"}`} />
                      <span>Réel (Live)</span>
                    </button>
                  </div>
                </div>
                <button type="button" onClick={() => setShowIdHelp(!showIdHelp)} className="mt-2 text-xs text-sky-400 hover:text-sky-300 font-bold flex items-center space-x-1 transition">
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>Où trouver mon numéro de compte ?</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showIdHelp ? "rotate-180" : ""}`} />
                </button>
                {showIdHelp && (
                  <div className="mt-2 bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2 text-xs text-slate-300">
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">1.</span><span>Ouvrez <span className="text-white font-bold font-mono">app.deriv.com</span> et connectez-vous.</span></p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">2.</span><span>Cliquez sur votre solde en haut à droite (comme sur votre photo : « Compte réel 0.00 USD »).</span></p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">3.</span><span>En bas du menu, cliquez sur l'icône de votre profil / <span className="text-white font-bold">« Paramètres du compte »</span>.</span></p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">4.</span><span>Votre identifiant s'affiche sous votre nom, au format nouvelle génération : <span className="text-amber-300 font-bold font-mono">019d....3b15</span> (les points cachent une partie du code).</span></p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">5.</span><span>Cliquez sur la petite icône de copie 📋 juste à côté : le code complet est copié. Collez-le ici, puis choisissez Virtuel ou Réel.</span></p>
                  </div>
                )}
              </div>

              {/* Étape 2 : token API optionnel */}
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5 flex items-center space-x-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                  <span>2. Votre Token API <span className="text-amber-300 font-black">v2</span> <span className="text-slate-500 font-normal">(requis pour voir votre VRAI solde)</span></span>
                </label>
                <div className="relative">
                  <input
                    type={showToken ? "text" : "password"}
                    value={customToken}
                    onChange={(e) => setCustomToken(e.target.value)}
                    placeholder="Collez votre token v2 pour afficher votre vrai solde"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-3 pr-10 text-sm font-mono text-white focus:outline-none focus:border-emerald-500 transition"
                  />
                  <button type="button" onClick={() => setShowToken(!showToken)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white transition" aria-label="Afficher le token">
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {/* Encart : quel token utiliser */}
                <div className="mt-2 grid grid-cols-2 gap-2 text-[10px] leading-relaxed">
                  <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-2.5 text-emerald-200">
                    <p className="font-black mb-1 flex items-center space-x-1"><CheckCircle2 className="w-3 h-3" /><span>LE BON TOKEN</span></p>
                    <p>Le long code <span className="font-mono font-bold">PAT…</span> créé sur <span className="font-mono font-bold">app.deriv.com/account/api-token</span> avec les 3 cases cochées.</p>
                  </div>
                  <div className="bg-red-500/10 border border-red-500/25 rounded-lg p-2.5 text-red-200">
                    <p className="font-black mb-1 flex items-center space-x-1"><X className="w-3 h-3" /><span>PAS CEUX-CI</span></p>
                    <p>Mot de passe de connexion · code reçu par email/SMS · numéro de compte 019d…</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={runDiagnose}
                  disabled={isConnecting}
                  className="mt-2.5 w-full bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-300 font-black text-[11px] uppercase tracking-wider py-2.5 rounded-xl transition flex items-center justify-center space-x-2"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>🩺 Tester ce jeton (sans se connecter)</span>
                </button>
                {/* Paramètres avancés : App ID */}
                <div className="mt-2">
                  <button type="button" onClick={() => setShowAdvanced(!showAdvanced)} className="text-[10px] text-slate-500 hover:text-slate-300 font-bold flex items-center space-x-1 transition">
                    <Sliders className="w-3 h-3" />
                    <span>Paramètres avancés (App ID)</span>
                    <ChevronDown className={`w-3 h-3 transition-transform ${showAdvanced ? "rotate-180" : ""}`} />
                  </button>
                  {showAdvanced && (
                    <div className="mt-2 bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-3">
                      <div className="space-y-1.5">
                        <label className="text-[10px] uppercase font-black text-slate-500">Votre App ID Deriv</label>
                        <input
                          type="text"
                          value={customAppId}
                          onChange={(e) => setCustomAppId(e.target.value.trim())}
                          placeholder="Ex : 38492 ou 019d-abcd-…"
                          className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      {/* Guide de création d'application */}
                      <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-3 space-y-2">
                        <p className="text-[10px] uppercase font-black text-emerald-400">Pas d'App ID ? Créez votre application (2 min, gratuit)</p>
                        <p className="flex items-start space-x-2 text-[10px] text-slate-300 leading-relaxed">
                          <span className="text-emerald-400 font-black shrink-0">1.</span>
                          <span>Ouvrez <a href="https://api.deriv.com" target="_blank" rel="noreferrer" className="text-sky-400 font-bold hover:underline font-mono">api.deriv.com</a> <ExternalLink className="w-2.5 h-2.5 inline" /> puis cliquez sur « Register your app ».</span>
                        </p>
                        <p className="flex items-start space-x-2 text-[10px] text-slate-300 leading-relaxed">
                          <span className="text-emerald-400 font-black shrink-0">2.</span>
                          <span>Nom : <span className="text-white font-bold">TraderScheme Bot</span>. Dans « Redirect URL », collez :</span>
                        </p>
                        <div className="flex items-center space-x-1.5 bg-slate-950 border border-slate-800 rounded-md px-2 py-1.5">
                          <span className="text-[9px] font-mono text-emerald-300 truncate flex-1">{redirectUrl}</span>
                          <button type="button" onClick={copyRedirect} className="text-sky-400 hover:text-sky-300 shrink-0 flex items-center space-x-1 text-[9px] font-bold">
                            <Copy className="w-3 h-3" />
                            <span>{redirectCopied ? "Copié ✓" : "Copier"}</span>
                          </button>
                        </div>
                        <p className="flex items-start space-x-2 text-[10px] text-slate-300 leading-relaxed">
                          <span className="text-emerald-400 font-black shrink-0">3.</span>
                          <span>Cochez les droits : <span className="text-white font-bold">Read, Trade, Trading information, Admin</span>. Validez.</span>
                        </p>
                        <p className="flex items-start space-x-2 text-[10px] text-slate-300 leading-relaxed">
                          <span className="text-emerald-400 font-black shrink-0">4.</span>
                          <span>Deriv affiche votre <span className="text-white font-bold">App ID</span> (nombre <span className="text-slate-400">ou code nouvelle génération</span>). Collez-le <span className="text-white font-bold">tel quel</span> dans la case ci-dessus, recréez un jeton, puis « 🩺 Tester ».</span>
                        </p>
                      </div>
                    </div>
                  )}
                </div>
                <button type="button" onClick={() => setShowTokenHelp(!showTokenHelp)} className="mt-2 text-xs text-sky-400 hover:text-sky-300 font-bold flex items-center space-x-1 transition">
                  <CircleHelp className="w-3.5 h-3.5" />
                  <span>Comment créer mon Token API ?</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showTokenHelp ? "rotate-180" : ""}`} />
                </button>
                {showTokenHelp && (
                  <div className="mt-2 bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2 text-xs text-slate-300">
                    <p className="text-amber-300 font-bold flex items-center space-x-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Version requise : Token v2 « Personal Access Token » (PAT) — le seul compatible avec le protocole OTP 2026.</span>
                    </p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">1.</span><span>Allez sur <span className="text-white font-bold font-mono">app.deriv.com/account/api-token</span> <ExternalLink className="w-3 h-3 inline" /></span></p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">2.</span><span>Donnez un nom : <span className="text-white font-bold">« TraderScheme Bot »</span>.</span></p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">3.</span><span>Cochez <span className="text-amber-300 font-bold">TOUTES</span> les cases proposées par la version 2026 : <span className="text-white font-bold">Transactions</span>, <span className="text-white font-bold">Gestion de compte</span> et <span className="text-white font-bold">Informations sur l'application</span>.</span></p>
                    <p className="flex items-start space-x-2"><span className="text-emerald-400 font-black">4.</span><span>Cliquez sur « Créer », copiez le long code affiché et collez-le ci-dessus.</span></p>
                    <div className="bg-slate-900 border border-slate-700 rounded-lg p-2.5">
                      <p className="text-[9px] uppercase font-black text-slate-500 mb-1">Exemple fictif (pour reconnaître le format)</p>
                      <p className="font-mono text-[10px] text-emerald-300 break-all leading-relaxed">
                        PATkQ9fT2mX7zLp4Nn8Rw3Yv6Bd1Hs5Uc0JgAe2ZqWd4Fy6Kj8Mt1Xr3Vb5
                      </p>
                    </div>
                    <p className="text-slate-500">→ Le format 2026 commence par <span className="text-emerald-300 font-black font-mono">PAT</span> suivi d'un <span className="text-slate-300 font-bold">long code aléatoire sans espaces</span>. C'est exactement ce que vous avez !</p>
                    <p className="text-amber-400/90 pt-1 flex items-start space-x-1.5"><Lock className="w-3.5 h-3.5 shrink-0" /><span>Votre token est chiffré en AES-256 et ne sert qu'à demander un OTP jetable : il n'est jamais envoyé sur le WebSocket.</span></p>
                  </div>
                )}
              </div>

              {/* Rappel sécurité si compte réel */}
              {accountType === "real" && (
                <div className="bg-red-950/50 border border-red-500/30 rounded-xl p-3 text-xs text-red-200 flex items-start space-x-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Vous connectez un <strong>compte avec de l'argent réel</strong>. Vérifiez votre Stop Loss journalier dans l'onglet « Configuration & Risque » avant de démarrer.</span>
                </div>
              )}

              <button type="submit" disabled={isConnecting} className={`w-full bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-black text-xs uppercase tracking-wide py-3.5 rounded-xl shadow-lg transition flex items-center justify-center space-x-2 ${isConnecting ? "opacity-60 cursor-wait" : ""}`}>
                {isConnecting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Connexion en cours…</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>Synchroniser avec TraderScheme</span>
                  </>
                )}
              </button>
              <p className="text-center text-[10px] text-slate-500 flex items-center justify-center space-x-1">
                <Shield className="w-3 h-3" />
                <span>Connexion sécurisée OAuth 2.0 · Méthode OTP Deriv v2 · Build {APP_BUILD}</span>
              </p>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
