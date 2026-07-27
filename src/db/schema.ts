import { pgTable, serial, text, integer, doublePrecision, timestamp, boolean } from "drizzle-orm/pg-core";

// Table des comptes Deriv reliés au bot
export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  derivAccountId: text("deriv_account_id").notNull().unique(), // ex: VRTC1234567 ou CR1234567
  accountType: text("account_type").notNull().default("virtual"), // 'virtual' | 'real'
  currency: text("currency").notNull().default("USD"),
  balance: doublePrecision("balance").notNull().default(10000.00),
  encryptedToken: text("encrypted_token").notNull(), // Stockage chiffré AES-256
  appId: text("app_id"),                              // App ID Deriv lié au jeton
  executionMode: text("execution_mode").default("SIM"), // SIM ou LIVE
  isActive: boolean("is_active").notNull().default(true),
  dailyStopLoss: doublePrecision("daily_stop_loss").notNull().default(150.00),
  globalTakeProfit: doublePrecision("global_take_profit").notNull().default(300.00),
  killSwitchActive: boolean("kill_switch_active").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

// Table des configurations de stratégie (Trend Confirmation par défaut)
export const strategyConfigs = pgTable("strategy_configs", {
  id: serial("id").primaryKey(),
  accountId: text("account_id").notNull(),
  symbol: text("symbol").notNull().default("R_100"), // Volatility 100 Index
  contractType: text("contract_type").notNull().default("RISE_FALL"), // 'RISE_FALL' | 'MULTIPLIERS'
  multiplierValue: integer("multiplier_value").default(100), // Pour les contrats Multipliers
  stakeAmount: doublePrecision("stake_amount").notNull().default(10.00),
  riskMode: text("risk_mode").notNull().default("FIXED"), // 'FIXED' | 'MARTINGALE' | 'COMPOUNDING'
  martingaleMaxSteps: integer("martingale_max_steps").notNull().default(3),
  martingaleMultiplier: doublePrecision("martingale_multiplier").notNull().default(2.1),
  compoundingRate: doublePrecision("compounding_rate").notNull().default(50.0), // % des gains réinvestis
  emaFastPeriod: integer("ema_fast_period").notNull().default(20),
  emaSlowPeriod: integer("ema_slow_period").notNull().default(50),
  rsiPeriod: integer("rsi_period").notNull().default(14),
  rsiOverbought: integer("rsi_overbought").notNull().default(70),
  rsiOversold: integer("rsi_oversold").notNull().default(30),
  atrPeriod: integer("atr_period").notNull().default(14),
  maxLatencyMs: integer("max_latency_ms").notNull().default(200), // Seuil de protection latence
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Table de l'historique et de la machine à états des trades
export const trades = pgTable("trades", {
  id: serial("id").primaryKey(),
  tradeUuid: text("trade_uuid").notNull().unique(),
  accountId: text("account_id").notNull(),
  symbol: text("symbol").notNull(),
  symbolName: text("symbol_name").notNull(),
  contractType: text("contract_type").notNull(), // 'RISE' | 'FALL' | 'MULT_UP' | 'MULT_DOWN'
  stake: doublePrecision("stake").notNull(),
  payout: doublePrecision("payout").default(0),
  profit: doublePrecision("profit").default(0),
  entrySpot: doublePrecision("entry_spot").default(0),
  exitSpot: doublePrecision("exit_spot").default(0),
  status: text("status").notNull().default("SIGNAL"), // 'SIGNAL' | 'PROPOSAL' | 'BUY' | 'MONITORING' | 'RESULT' | 'CANCELLED'
  result: text("result").default("PENDING"), // 'WIN' | 'LOSS' | 'PENDING'
  martingaleStep: integer("martingale_step").default(0),
  latencyMs: integer("latency_ms").default(45),
  reason: text("reason").default("Validation EMA 20/50 + RSI + ATR réussie"),
  openedAt: timestamp("opened_at").defaultNow(),
  closedAt: timestamp("closed_at"),
});

// Table des logs en temps réel (en français)
export const activityLogs = pgTable("activity_logs", {
  id: serial("id").primaryKey(),
  level: text("level").notNull().default("INFO"), // 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR'
  message: text("message").notNull(),
  category: text("category").notNull().default("TRADING"), // 'TRADING' | 'SYSTEM' | 'AUTH' | 'RISK'
  timestamp: timestamp("timestamp").defaultNow(),
});
