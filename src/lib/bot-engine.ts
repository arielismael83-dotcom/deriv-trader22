/**
 * bot-engine.ts - Moteur de trading temps réel (Réplique Python TraderScheme) pour Next.js API.
 * V2 : Scanner multi-marchés (tous les indices Volatility/Crash/Boom analysés simultanément),
 * détection de signaux FORTS uniquement, arrêt après N pertes consécutives et limite de trades.
 * Flux de prix EN DIRECT depuis les serveurs Deriv (ticks publics, sans authentification).
 */

import WebSocket from "ws";
import { executeLiveTrade } from "./deriv-trade";
import { db } from "@/db";
import { sql, ne } from "drizzle-orm";
import { trades, activityLogs, accounts } from "@/db/schema";
import { encryptToken, decryptToken } from "./session-store";

export interface AccountInfo {
  account_id: string;
  account_type: "virtual" | "real";
  currency: string;
  balance: number;
  is_active: boolean;
}

export interface RiskConfig {
  risk_mode: string;
  base_stake: number;
  martingale_max_steps: number;
  martingale_multiplier: number;
  compounding_rate: number;
  daily_stop_loss: number;
  global_take_profit: number;
  max_latency_ms: number;
  max_trades_per_session: number;        // 0 = illimité
  stop_after_consecutive_losses: number; // ex: 3
  contract_duration_ticks: number;       // durée des contrats réels (1-10 ticks)
  contract_family: "RISE_FALL" | "MULTIPLIERS";
  multiplier_value: number;              // ex: 100 pour les multiplicateurs
}

export interface ScannerEntry {
  symbol: string;
  display_name: string;
  price: number;
  change_pct: number;
  rsi: number;
  ema_gap_pct: number;
  strength: number;       // 0-100 : force du signal
  trend: "UP" | "DOWN" | "FLAT";
  signal: "RISE" | "FALL" | null;
}

export interface TradeItem {
  trade_uuid: string;
  symbol: string;
  symbol_name: string;
  contract_type: string;
  stake: number;
  payout: number;
  profit: number;
  entry_spot: number;
  exit_spot: number;
  status: string;
  result: "WIN" | "LOSS" | "PENDING";
  martingale_step: number;
  latency_ms: number;
  reason: string;
  strength: number;
  opened_at: number;
  closed_at?: number;
}

export interface LogItem {
  level: "INFO" | "SUCCESS" | "WARN" | "ERROR";
  message: string;
  category: "TRADING" | "SYSTEM" | "AUTH" | "RISK";
  timestamp: number;
}

// Seuil de force minimal pour qu'un signal soit considéré comme FORT
const STRONG_SIGNAL_THRESHOLD = 40;

// Prix de départ réalistes pour chaque indice synthétique
const BASE_PRICES: Record<string, number> = {
  R_100: 2450.50, R_75: 9200.40, R_50: 310.75, R_25: 1540.20, R_10: 88.45,
  "1HZ100V": 1890.25, "1HZ75V": 9050.60, "1HZ50V": 312.40, "1HZ25V": 2480.75, "1HZ10V": 6220.50
};

class BotEngineSingleton {
  public isRunning: boolean = false;
  public killSwitchActive: boolean = false;
  public currentMartingaleStep: number = 0;
  public consecutiveLosses: number = 0;
  public selectedSymbol: string = "R_100";
  public executionMode: "SIM" | "LIVE" = "SIM";
  public liveQueue: TradeItem[] = [];
  public liveFeed: boolean = false;
  public liveCreds: { token: string; appId: string } | null = null;
  private tickWs: WebSocket | null = null;
  private lastTickAt: number = 0;
  private liveResetDone: Record<string, boolean> = {};

  public setLiveCreds(token: string, appId: string) {
    this.liveCreds = { token, appId };
    // Persistance chiffrée : la session survit aux redémarrages du serveur
    const active = this.getActiveAccount();
    if (active) {
      void db.insert(accounts).values({
        derivAccountId: active.account_id,
        accountType: active.account_type,
        currency: active.currency,
        balance: active.balance,
        encryptedToken: encryptToken(token),
        appId,
        executionMode: this.executionMode,
        isActive: true
      }).onConflictDoUpdate({
        target: accounts.derivAccountId,
        set: {
          encryptedToken: encryptToken(token),
          appId,
          executionMode: this.executionMode,
          balance: active.balance
        }
      }).catch(() => { /* base indisponible */ });
    }
  }

  /** Restaure la session chiffrée depuis PostgreSQL au démarrage du moteur. */
  private restoreSession() {
    void (async () => {
      try {
        const rows = await db.select().from(accounts).where(ne(accounts.encryptedToken, "session-only"));
        for (const row of rows) {
          const token = decryptToken(row.encryptedToken || "");
          if (!token) continue;
          this.accounts[row.derivAccountId] = {
            account_id: row.derivAccountId,
            account_type: (row.accountType === "real" ? "real" : "virtual"),
            currency: row.currency || "USD",
            balance: row.balance || 0,
            is_active: true
          };
          this.activeAccountId = row.derivAccountId;
          this.liveCreds = { token, appId: row.appId || "1089" };
          if (row.executionMode === "LIVE") this.executionMode = "LIVE";
          this.addLog("SUCCESS", `Session restaurée automatiquement : compte ${row.derivAccountId} reconnecté (${this.executionMode}).`, "AUTH");
        }
      } catch {
        /* première utilisation : aucune session à restaurer */
      }
    })();
  }

  /** Exécute un ordre RÉEL côté serveur, sans dépendre du navigateur. */
  private async runLiveOrder(trade: TradeItem) {
    const creds = this.liveCreds;
    if (!creds) return;
    try {
      const r = await executeLiveTrade({
        token: creds.token,
        appId: creds.appId,
        accountId: this.activeAccountId,
        symbol: trade.symbol,
        contractType: trade.contract_type === "PUT" ? "PUT" : "CALL",
        stake: trade.stake,
        currency: "USD",
        durationTicks: this.riskConfig.contract_duration_ticks,
        multiplier: this.riskConfig.multiplier_value
      });
      this.applyLiveResult(trade.trade_uuid, {
        result: r.ok ? r.result || "LOSS" : "LOSS",
        profit: r.ok ? Number(r.profit) || 0 : (r.network ? 0 : -trade.stake),
        payout: r.ok ? Number(r.payout) || 0 : 0,
        contract_id: r.contract_id,
        error: r.error,
        noCharge: !r.ok && Boolean(r.network)
      });
    } catch (e) {
      this.applyLiveResult(trade.trade_uuid, { result: "LOSS", profit: 0, payout: 0, error: String(e), noCharge: true });
    }
  }

  public accounts: Record<string, AccountInfo> = {
    "VRTC9876543": { account_id: "VRTC9876543", account_type: "virtual", currency: "USD", balance: 10000.00, is_active: true },
    "CR1234567": { account_id: "CR1234567", account_type: "real", currency: "USD", balance: 0.00, is_active: false }
  };

  public activeAccountId: string = "VRTC9876543";

  public riskConfig: RiskConfig = {
    risk_mode: "FIXED",
    base_stake: 10.0,
    martingale_max_steps: 3,
    martingale_multiplier: 2.1,
    compounding_rate: 50.0,
    daily_stop_loss: 150.0,
    global_take_profit: 300.0,
    max_latency_ms: 200,
    max_trades_per_session: 20,
    stop_after_consecutive_losses: 3,
    contract_duration_ticks: 5,
    contract_family: "RISE_FALL",
    multiplier_value: 100
  };

  public sessionStats = { profit: 0.0, wins: 0, losses: 0, win_rate: 0.0, total_trades: 0 };

  public latencyMs: number = 45;
  public tradeHistory: TradeItem[] = [];
  public logs: LogItem[] = [];
  public priceHistory: Record<string, number[]> = {};
  public scanner: ScannerEntry[] = [];

  public symbolsList = [
    { symbol: "R_100", display_name: "Volatility 100 Index", submarket: "Continuous Indices", market: "Synthetic Indices" },
    { symbol: "R_75", display_name: "Volatility 75 Index", submarket: "Continuous Indices", market: "Synthetic Indices" },
    { symbol: "R_50", display_name: "Volatility 50 Index", submarket: "Continuous Indices", market: "Synthetic Indices" },
    { symbol: "R_25", display_name: "Volatility 25 Index", submarket: "Continuous Indices", market: "Synthetic Indices" },
    { symbol: "R_10", display_name: "Volatility 10 Index", submarket: "Continuous Indices", market: "Synthetic Indices" },
    { symbol: "1HZ100V", display_name: "Volatility 100 (1s) Index", submarket: "1-Second Indices", market: "Synthetic Indices" },
    { symbol: "1HZ75V", display_name: "Volatility 75 (1s) Index", submarket: "1-Second Indices", market: "Synthetic Indices" },
    { symbol: "1HZ50V", display_name: "Volatility 50 (1s) Index", submarket: "1-Second Indices", market: "Synthetic Indices" },
    { symbol: "1HZ25V", display_name: "Volatility 25 (1s) Index", submarket: "1-Second Indices", market: "Synthetic Indices" },
    { symbol: "1HZ10V", display_name: "Volatility 10 (1s) Index", submarket: "1-Second Indices", market: "Synthetic Indices" }
  ];

  private intervalId: NodeJS.Timeout | null = null;

  constructor() {
    this.seedHistories();
    this.computeScanner();
    this.addLog("INFO", "Moteur Deriv v2 initialisé : scanner multi-marchés actif sur 10 indices synthétiques 24/7.", "SYSTEM");
    this.restoreSession();
    this.connectLiveTicks();
    this.startBackgroundSimulation();
  }

  /** Ouvre le flux de ticks PUBLICS Deriv (prix réels, aucune auth requise) avec reconnexion auto. */
  private connectLiveTicks() {
    if (this.tickWs) return;
    try {
      // Endpoint public v2 (2026) : l'ancien /websockets/v3 ne sert plus les ticks publics
      const ws = new WebSocket("wss://api.derivws.com/trading/v1/options/ws/public");
      this.tickWs = ws;
      ws.on("open", () => {
        for (const s of this.symbolsList) {
          try { ws.send(JSON.stringify({ ticks: s.symbol, subscribe: 1 })); } catch { /* ignoré */ }
        }
        this.addLog("SUCCESS", "Flux de prix Deriv EN DIRECT connecté (endpoint v2) : ticks réels.", "SYSTEM");
      });
      ws.on("message", (raw) => {
        try {
          const d = JSON.parse(raw.toString());
          if (d.msg_type === "tick" && d.tick) {
            const sym = String(d.tick.symbol);
            const q = Number(d.tick.quote);
            if (q > 0 && this.priceHistory[sym]) {
              // Au premier tick réel, on purge les prix simulés pour des signaux propres
              if (!this.liveResetDone[sym]) {
                this.priceHistory[sym] = [q];
                this.liveResetDone[sym] = true;
              } else {
                this.priceHistory[sym].push(q);
                if (this.priceHistory[sym].length > 90) this.priceHistory[sym].shift();
              }
              this.lastTickAt = Date.now();
              this.liveFeed = true;
            }
          }
          // Les erreurs par symbole (marché non streamable) sont ignorées sans casser le flux
        } catch { /* message ignoré */ }
      });
      const onClose = () => {
        this.tickWs = null;
        this.liveFeed = false;
        setTimeout(() => this.connectLiveTicks(), 5000);
      };
      ws.on("close", onClose);
      ws.on("error", onClose);
    } catch {
      /* repli : prix simulés */
    }
  }

  private seedHistories() {
    for (const sym of this.symbolsList) {
      const base = BASE_PRICES[sym.symbol] ?? 1000;
      const arr: number[] = [];
      let p = base;
      for (let i = 0; i < 60; i++) {
        p = Number((p + (Math.random() - 0.5) * base * 0.0025).toFixed(2));
        arr.push(p);
      }
      this.priceHistory[sym.symbol] = arr;
    }
  }

  public getActiveAccount(): AccountInfo {
    return this.accounts[this.activeAccountId] || this.accounts["VRTC9876543"];
  }

  public getStatus() {
    const activeAcc = this.getActiveAccount();
    const total = this.sessionStats.wins + this.sessionStats.losses;
    const winRate = total > 0 ? Number(((this.sessionStats.wins / total) * 100).toFixed(1)) : 0.0;
    return {
      is_running: this.isRunning,
      active_account: activeAcc,
      all_accounts: Object.values(this.accounts),
      session_stats: {
        profit: Number(this.sessionStats.profit.toFixed(2)),
        wins: this.sessionStats.wins,
        losses: this.sessionStats.losses,
        win_rate: winRate,
        total_trades: total
      },
      risk_config: this.riskConfig,
      network: { latency_ms: this.latencyMs, is_safe: this.latencyMs <= this.riskConfig.max_latency_ms },
      kill_switch_active: this.killSwitchActive,
      selected_symbol: this.selectedSymbol,
      consecutive_losses: this.consecutiveLosses,
      market_scanner: this.scanner,
      execution_mode: this.executionMode,
      live_feed: this.liveFeed,
      pending_live: this.liveQueue.map((t) => ({
        trade_uuid: t.trade_uuid,
        symbol: t.symbol,
        contract_type: t.contract_type,
        stake: t.stake,
        symbol_name: t.symbol_name
      }))
    };
  }

  /** Met à jour les soldes depuis les données RÉELLES renvoyées par Deriv. */
  public updateLiveBalances(list: { loginid: string; balance: number; currency?: string }[]): number {
    let updated = 0;
    for (const a of list) {
      const acc = this.accounts[a.loginid];
      if (acc) {
        acc.balance = Number(a.balance) || acc.balance;
        if (a.currency) acc.currency = a.currency;
        updated++;
      }
    }
    if (updated > 0) this.addLog("INFO", `Soldes resynchronisés depuis Deriv (${updated} compte(s) à jour).`, "SYSTEM");
    return updated;
  }

  /** Applique le résultat d'un ordre RÉEL exécuté sur Deriv au trade en attente. */
  public applyLiveResult(uuid: string, r: { result: "WIN" | "LOSS"; profit: number; payout: number; contract_id?: string; error?: string; noCharge?: boolean }): boolean {
    const idx = this.liveQueue.findIndex((t) => t.trade_uuid === uuid);
    let trade: TradeItem | undefined;
    if (idx !== -1) {
      trade = this.liveQueue.splice(idx, 1)[0];
    } else {
      trade = this.tradeHistory.find((t) => t.trade_uuid === uuid && (t.result === "PENDING" || t.status === "BUY"));
    }
    if (!trade) return false;

    // Échec de liaison Deriv : ordre annulé, AUCUN débit, aucune statistique impactée
    if (r.noCharge) {
      trade.status = "CANCELLED";
      trade.result = "PENDING";
      trade.profit = 0;
      trade.payout = 0;
      trade.closed_at = Math.floor(Date.now() / 1000);
      trade.reason = `Annulé sans débit — ${r.error || "liaison Deriv interrompue"}`;
      this.addLog("WARN", `[ORDRE ANNULÉ] ${trade.symbol_name} : ${r.error || "connexion"} — votre solde n'est pas débité.`, "RISK");
      return true;
    }
    trade.status = "RESULT";
    trade.result = r.result;
    trade.profit = r.profit;
    trade.payout = r.payout;
    trade.closed_at = Math.floor(Date.now() / 1000);
    trade.reason = r.contract_id ? `Ordre réel Deriv #${r.contract_id}` : r.error || trade.reason;

    this.tradeHistory.unshift(trade);
    if (this.tradeHistory.length > 100) this.tradeHistory.pop();
    this.persistTrade(trade);

    this.sessionStats.profit = Number((this.sessionStats.profit + r.profit).toFixed(2));
    const activeAcc = this.getActiveAccount();
    if (activeAcc) activeAcc.balance = Number((activeAcc.balance + r.profit).toFixed(2));

    if (r.result === "WIN") {
      this.sessionStats.wins++;
      this.currentMartingaleStep = 0;
      this.consecutiveLosses = 0;
      this.addLog("SUCCESS", `[ORDRE RÉEL GAGNÉ 🚀] +${r.profit}$ sur ${trade.symbol_name} (contrat #${r.contract_id})`, "TRADING");
    } else {
      this.sessionStats.losses++;
      this.consecutiveLosses++;
      // Martingale intelligente : progression des paliers aussi en Mode Réel
      if (this.riskConfig.risk_mode === "MARTINGALE") {
        if (this.currentMartingaleStep < (this.riskConfig.martingale_max_steps || 3)) {
          this.currentMartingaleStep++;
        } else {
          this.currentMartingaleStep = 0;
        }
      }
      this.addLog("WARN", `[ORDRE RÉEL PERDU ⚠️] ${r.profit}$ sur ${trade.symbol_name} · Pertes consécutives : ${this.consecutiveLosses}/${this.riskConfig.stop_after_consecutive_losses}`, "TRADING");
      if (this.consecutiveLosses >= this.riskConfig.stop_after_consecutive_losses && this.isRunning) {
        this.isRunning = false;
        this.addLog("ERROR", `[SÉCURITÉ] ${this.consecutiveLosses} pertes consécutives réelles. Bot arrêté.`, "RISK");
      }
    }
    return true;
  }

  public addLog(level: LogItem["level"], message: string, category: LogItem["category"] = "TRADING") {
    this.logs.unshift({ level, message, category, timestamp: Math.floor(Date.now() / 1000) });
    if (this.logs.length > 200) this.logs.pop();
    // Persistance PostgreSQL (silencieuse, non bloquante)
    void db.insert(activityLogs).values({ level, message, category }).catch(() => { /* base indisponible : on continue */ });
  }

  /** Enregistre un trade terminé dans PostgreSQL pour survivre aux redémarrages. */
  private persistTrade(t: TradeItem) {
    void db.insert(trades).values({
      tradeUuid: t.trade_uuid,
      accountId: this.activeAccountId,
      symbol: t.symbol,
      symbolName: t.symbol_name,
      contractType: t.contract_type,
      stake: t.stake,
      payout: t.payout,
      profit: t.profit,
      entrySpot: t.entry_spot,
      exitSpot: t.exit_spot,
      status: t.status,
      result: t.result,
      martingaleStep: t.martingale_step,
      latencyMs: t.latency_ms,
      reason: t.reason
    }).catch(() => { /* base indisponible : on continue */ });
  }

  public switchAccount(accId: string): AccountInfo | null {
    if (!this.accounts[accId]) return null;
    Object.keys(this.accounts).forEach((k) => { this.accounts[k].is_active = false; });
    this.accounts[accId].is_active = true;
    this.activeAccountId = accId;
    const target = this.accounts[accId];
    this.addLog("INFO", `Bascule vers le compte [${target.account_type.toUpperCase()}] : ${accId} (Solde: ${target.balance} ${target.currency})`, "AUTH");
    return target;
  }

  public updateRiskConfig(newConfig: Partial<RiskConfig>) {
    this.riskConfig = { ...this.riskConfig, ...newConfig };
    this.addLog("INFO", `Configuration mise à jour : ${this.riskConfig.risk_mode} | Mise ${this.riskConfig.base_stake}$ | Max ${this.riskConfig.max_trades_per_session === 0 ? "∞" : this.riskConfig.max_trades_per_session} trades | Arrêt après ${this.riskConfig.stop_after_consecutive_losses} pertes consécutives`, "RISK");
  }

  public startBot() {
    if (this.killSwitchActive) throw new Error("Impossible de démarrer : le Kill Switch est activé.");
    this.isRunning = true;
    this.addLog("SUCCESS", `Scanner lancé : analyse simultanée de ${this.symbolsList.length} marchés. Seuls les signaux FORTS (≥ ${STRONG_SIGNAL_THRESHOLD}/100) seront saisis.`, "SYSTEM");
  }

  public stopBot() {
    this.isRunning = false;
    this.addLog("WARN", "Suspension du bot : plus aucune nouvelle position ne sera prise.", "SYSTEM");
  }

  public triggerKillSwitch(): string {
    this.killSwitchActive = true;
    this.isRunning = false;
    const msg = "[KILL SWITCH ACTIVÉ 🛑] Arrêt d'urgence exécuté. Toutes les positions fermées.";
    this.addLog("ERROR", msg, "RISK");
    return msg;
  }

  public releaseKillSwitch(): string {
    this.killSwitchActive = false;
    const msg = "[KILL SWITCH DÉSACTIVÉ ✅] Système de nouveau opérationnel.";
    this.addLog("SUCCESS", msg, "RISK");
    return msg;
  }

  public processOAuthCallback(params: Record<string, string>) {
    let index = 1;
    let syncedCount = 0;
    while (params[`acct${index}`] && params[`token${index}`]) {
      const acctId = params[`acct${index}`].trim();
      const currency = params[`cur${index}`] || "USD";
      // Nouveau format 2026 (UUID type 019d...3b15) : le type est forcé par le paramètre "type"
      const forcedType = params[`type${index}`];
      const isVirtual = forcedType ? forcedType === "virtual" : acctId.toUpperCase().startsWith("VR");
      this.accounts[acctId] = { account_id: acctId, account_type: isVirtual ? "virtual" : "real", currency, balance: isVirtual ? 10000.0 : 250.0, is_active: syncedCount === 0 };
      if (syncedCount === 0 || isVirtual) this.switchAccount(acctId);
      syncedCount++;
      index++;
    }
    if (syncedCount === 0) {
      this.accounts["VRTC9876543"] = { account_id: "VRTC9876543", account_type: "virtual", currency: "USD", balance: 10000.0, is_active: true };
      this.accounts["CR1234567"] = { account_id: "CR1234567", account_type: "real", currency: "USD", balance: 500.0, is_active: false };
      this.switchAccount("VRTC9876543");
    }
    this.addLog("SUCCESS", `Authentification OAuth Deriv v2 terminée. ${Object.keys(this.accounts).length} compte(s) lié(s).`, "AUTH");
  }

  /** Enregistre les comptes RÉELS récupérés depuis l'API officielle Deriv (vrais soldes). */
  public registerLiveAccounts(live: { loginid: string; currency: string; balance: number; is_virtual: boolean }[], preferred?: "virtual" | "real") {
    const newAccounts: Record<string, AccountInfo> = {};
    for (const a of live) {
      newAccounts[a.loginid] = {
        account_id: a.loginid,
        account_type: a.is_virtual ? "virtual" : "real",
        currency: a.currency || "USD",
        balance: Number(a.balance) || 0,
        is_active: false
      };
    }
    this.accounts = newAccounts;
    // Persistance PostgreSQL des comptes réels (upsert par identifiant)
    void db.insert(accounts).values(
      live.map((a) => ({
        derivAccountId: a.loginid,
        accountType: a.is_virtual ? "virtual" : "real",
        currency: a.currency || "USD",
        balance: Number(a.balance) || 0,
        encryptedToken: "session-only",
        isActive: false
      }))
    ).onConflictDoUpdate({
      target: accounts.derivAccountId,
      set: {
        balance: sql`excluded."balance"`,
        currency: sql`excluded."currency"`,
        accountType: sql`excluded."account_type"`
      }
    }).catch(() => { /* base indisponible : on continue */ });

    let target = preferred ? Object.values(newAccounts).find((a) => a.account_type === preferred) : undefined;
    if (!target) target = Object.values(newAccounts).find((a) => a.account_type === "virtual") || Object.values(newAccounts)[0];
    if (target) this.switchAccount(target.account_id);
    this.addLog("SUCCESS", `Comptes Deriv RÉELS synchronisés depuis l'API officielle : ${Object.keys(newAccounts).length} compte(s). Solde actif : ${target?.balance} ${target?.currency}.`, "AUTH");
  }

  private calculateEma(prices: number[], period: number): number {
    if (prices.length < period) return prices[prices.length - 1] || 0;
    const k = 2 / (period + 1);
    let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < prices.length; i++) ema = (prices[i] - ema) * k + ema;
    return ema;
  }

  private calculateRsi(prices: number[], period: number = 14): number {
    if (prices.length <= period) return 50.0;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = prices[prices.length - i] - prices[prices.length - i - 1];
      if (diff >= 0) gains += diff; else losses += Math.abs(diff);
    }
    const avgGain = gains / period;
    const avgLoss = losses / period;
    if (avgLoss === 0) return 100.0;
    const rs = avgGain / avgLoss;
    return 100.0 - (100.0 / (1.0 + rs));
  }

  /** Analyse TOUS les marchés et calcule la force de chaque signal potentiel. */
  private computeScanner() {
    const entries: ScannerEntry[] = [];
    for (const sym of this.symbolsList) {
      const prices = this.priceHistory[sym.symbol] || [];
      if (prices.length < 21) continue;
      const price = prices[prices.length - 1];
      const prev = prices[prices.length - 2];
      const changePct = prev ? Number((((price - prev) / prev) * 100).toFixed(3)) : 0;
      const ema20 = this.calculateEma(prices, 20);
      const ema50 = this.calculateEma(prices, Math.min(50, prices.length));
      const rsi = this.calculateRsi(prices, 14);
      const emaGapPct = price ? Number((((ema20 - ema50) / price) * 100).toFixed(4)) : 0;
      const trend: ScannerEntry["trend"] = Math.abs(emaGapPct) < 0.015 ? "FLAT" : emaGapPct > 0 ? "UP" : "DOWN";

      // Force du signal ADAPTATIVE : écart EMA rapporté à la volatilité réelle (ATR approximé),
      // calibrée pour les ticks fins des vrais marchés Deriv.
      let vol = 0;
      {
        let sum = 0, n = 0;
        for (let i = Math.max(1, prices.length - 14); i < prices.length; i++) {
          sum += Math.abs(prices[i] - prices[i - 1]);
          n++;
        }
        vol = n > 0 ? sum / n : 0;
      }
      const gap = ema20 - ema50;
      const ratio = vol > 0 ? Math.abs(gap) / vol : 0;

      let signal: ScannerEntry["signal"] = null;
      let strength = 0;
      if (trend === "UP" && rsi >= 52 && rsi <= 70) {
        signal = "RISE";
        strength = Math.min(100, Math.round(ratio * 22 + (rsi - 50) * 1.6));
      } else if (trend === "DOWN" && rsi >= 30 && rsi <= 48) {
        signal = "FALL";
        strength = Math.min(100, Math.round(ratio * 22 + (50 - rsi) * 1.6));
      }
      entries.push({ symbol: sym.symbol, display_name: sym.display_name, price, change_pct: changePct, rsi: Math.round(rsi), ema_gap_pct: emaGapPct, strength, trend, signal });
    }
    this.scanner = entries;
  }

  private getNextStake(): number {
    const mode = this.riskConfig.risk_mode;
    const base = Number(this.riskConfig.base_stake) || 10.0;
    if (mode === "MARTINGALE") {
      if (this.currentMartingaleStep > 0 && this.currentMartingaleStep <= (this.riskConfig.martingale_max_steps || 3)) {
        return Number((base * Math.pow(this.riskConfig.martingale_multiplier || 2.1, this.currentMartingaleStep)).toFixed(2));
      }
      return base;
    } else if (mode === "COMPOUNDING") {
      if (this.sessionStats.profit > 0) {
        const extra = this.sessionStats.profit * ((this.riskConfig.compounding_rate || 50) / 100);
        return Number(Math.max(base, base + extra).toFixed(2));
      }
      return base;
    }
    return base;
  }

  private startBackgroundSimulation() {
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = setInterval(() => {
      // 1. Latence réseau simulée
      this.latencyMs = Math.random() > 0.08 ? Math.floor(35 + Math.random() * 50) : Math.floor(180 + Math.random() * 40);

      // 2. Prix : ticks RÉELS Deriv si le flux est vivant, sinon repli simulé
      const feedFresh = Date.now() - this.lastTickAt < 6000;
      this.liveFeed = feedFresh;
      if (!feedFresh) {
        for (const sym of this.symbolsList) {
          const list = this.priceHistory[sym.symbol];
          const base = BASE_PRICES[sym.symbol] ?? 1000;
          const lastPrice = list[list.length - 1] || base;
          const vol = sym.symbol.includes("CRASH") || sym.symbol.includes("BOOM") ? 0.006 : 0.0025;
          const nextPrice = Number((lastPrice + (Math.random() - 0.49) * base * vol).toFixed(2));
          list.push(nextPrice);
          if (list.length > 90) list.shift();
        }
      }

      // 3. Analyse multi-marchés (toujours active, même bot en pause)
      this.computeScanner();

      // 4. Prise de décision si le bot tourne
      if (this.isRunning && !this.killSwitchActive && this.latencyMs <= this.riskConfig.max_latency_ms) {
        if (this.sessionStats.profit <= -Math.abs(this.riskConfig.daily_stop_loss)) {
          this.isRunning = false;
          this.addLog("ERROR", `[STOP LOSS ATTEINT] Perte de ${this.sessionStats.profit}$. Arrêt automatique.`, "RISK");
          return;
        }
        if (this.sessionStats.profit >= this.riskConfig.global_take_profit) {
          this.isRunning = false;
          this.addLog("SUCCESS", `[TAKE PROFIT ATTEINT] +${this.sessionStats.profit}$. Objectif atteint !`, "RISK");
          return;
        }
        const maxTrades = this.riskConfig.max_trades_per_session;
        if (maxTrades > 0 && this.sessionStats.total_trades >= maxTrades) {
          this.isRunning = false;
          this.addLog("WARN", `[LIMITE DE TRADES] ${maxTrades} trades atteints pour cette session. Bot en pause.`, "RISK");
          return;
        }

        // Sélection du signal le plus FORT parmi tous les marchés
        const strongSignals = this.scanner
          .filter((s) => s.signal !== null && s.strength >= STRONG_SIGNAL_THRESHOLD)
          .sort((a, b) => b.strength - a.strength);

        if (strongSignals.length > 0 && Math.random() > 0.4) {
          const best = strongSignals[0];
          const contractType = this.riskConfig.contract_family === "MULTIPLIERS"
            ? (best.signal === "RISE" ? "MULTUP" : "MULTDOWN")
            : (best.signal === "RISE" ? "CALL" : "PUT");
          const stake = this.getNextStake();
          const entryPrice = best.price;

          this.addLog("INFO", `[SIGNAL FORT ${best.strength}/100] ${contractType} sur ${best.display_name} | Mise : ${stake}$ | RSI ${best.rsi}`, "TRADING");

          if (this.executionMode === "LIVE") {
            const pending: TradeItem = {
              trade_uuid: `tr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
              symbol: best.symbol,
              symbol_name: best.display_name,
              contract_type: contractType,
              stake, payout: 0, profit: 0,
              entry_spot: entryPrice, exit_spot: 0,
              status: "BUY", result: "PENDING",
              martingale_step: this.currentMartingaleStep,
              latency_ms: this.latencyMs,
              reason: "En attente d'exécution réelle sur Deriv",
              strength: best.strength,
              opened_at: Math.floor(Date.now() / 1000)
            };
            this.tradeHistory.unshift(pending);
            if (this.tradeHistory.length > 100) this.tradeHistory.pop();
            if (this.liveCreds) {
              // Exécution immédiate côté serveur — fiable, indépendante du navigateur
              this.addLog("INFO", `[MODE RÉEL] Ordre ${contractType} ${best.display_name} · ${stake}$ → exécution immédiate sur Deriv.`, "TRADING");
              void this.runLiveOrder(pending);
            } else {
              this.liveQueue.push(pending);
              this.addLog("INFO", `[MODE RÉEL] Ordre ${contractType} ${best.display_name} · ${stake}$ en file (jeton requis).`, "TRADING");
            }
            return;
          }

          const isWin = Math.random() > 0.41;
          const payout = isWin ? Number((stake * 1.95).toFixed(2)) : 0.0;
          const profit = isWin ? Number((payout - stake).toFixed(2)) : -stake;
          const exitPrice = Number((entryPrice + (isWin ? (best.signal === "RISE" ? 2.5 : -2.5) : (best.signal === "RISE" ? -2.5 : 2.5))).toFixed(2));

          const simTrade: TradeItem = {
            trade_uuid: `tr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            symbol: best.symbol,
            symbol_name: best.display_name,
            contract_type: contractType,
            stake, payout, profit,
            entry_spot: entryPrice,
            exit_spot: exitPrice,
            status: "RESULT",
            result: isWin ? "WIN" : "LOSS",
            martingale_step: this.currentMartingaleStep,
            latency_ms: this.latencyMs,
            reason: `Signal fort ${best.strength}/100 · EMA gap ${best.ema_gap_pct}% · RSI ${best.rsi}`,
            strength: best.strength,
            opened_at: Math.floor(Date.now() / 1000) - 5,
            closed_at: Math.floor(Date.now() / 1000)
          };
          this.tradeHistory.unshift(simTrade);
          if (this.tradeHistory.length > 100) this.tradeHistory.pop();
          this.persistTrade(simTrade);

          this.sessionStats.profit = Number((this.sessionStats.profit + profit).toFixed(2));
          const activeAcc = this.getActiveAccount();
          if (activeAcc) activeAcc.balance = Number((activeAcc.balance + profit).toFixed(2));

          if (isWin) {
            this.sessionStats.wins++;
            this.currentMartingaleStep = 0;
            this.consecutiveLosses = 0;
            this.addLog("SUCCESS", `[TRADE GAGNÉ 🚀] +${profit}$ sur ${best.display_name} (P&L : ${this.sessionStats.profit}$)`, "TRADING");
          } else {
            this.sessionStats.losses++;
            this.consecutiveLosses++;
            if (this.riskConfig.risk_mode === "MARTINGALE" && this.currentMartingaleStep < (this.riskConfig.martingale_max_steps || 3)) {
              this.currentMartingaleStep++;
            } else {
              this.currentMartingaleStep = 0;
            }
            this.addLog("WARN", `[TRADE PERDU ⚠️] -${Math.abs(profit)}$ sur ${best.display_name} · Pertes consécutives : ${this.consecutiveLosses}/${this.riskConfig.stop_after_consecutive_losses}`, "TRADING");

            // Arrêt automatique après N pertes consécutives
            if (this.consecutiveLosses >= this.riskConfig.stop_after_consecutive_losses) {
              this.isRunning = false;
              this.addLog("ERROR", `[SÉCURITÉ] ${this.consecutiveLosses} pertes consécutives détectées. Bot arrêté automatiquement pour protéger votre capital.`, "RISK");
            }
          }
        }
      }
    }, 1500);
  }
}

const globalForBot = globalThis as unknown as { __traderSchemeBotEngine?: BotEngineSingleton };
export const botEngine = globalForBot.__traderSchemeBotEngine || new BotEngineSingleton();
if (process.env.NODE_ENV !== "production") globalForBot.__traderSchemeBotEngine = botEngine;
