/**
 * App.js - Point d'entrée de l'interface React pour TraderScheme Deriv Bot (Juillet 2026).
 * Gère le cycle de vie, les appels API REST vers le backend FastAPI / Next.js et
 * la connexion WebSocket bidirectionnelle pour la réception des ticks et des logs en français.
 */

import React, { useState, useEffect, useRef } from 'react';
import Dashboard from './Dashboard';
import { Shield, Lock, CheckCircle2, Globe, AlertTriangle, X } from 'lucide-react';

export default function App() {
  const [botStatus, setBotStatus] = useState(null);
  const [symbolsList, setSymbolsList] = useState([]);
  const [selectedSymbol, setSelectedSymbol] = useState('R_100');
  const [priceHistory, setPriceHistory] = useState([]);
  const [tradeHistory, setTradeHistory] = useState([]);
  const [logs, setLogs] = useState([]);
  const [isOAuthModalOpen, setIsOAuthModalOpen] = useState(false);
  const [customToken, setCustomToken] = useState('');
  const [customAccountId, setCustomAccountId] = useState('VRTC9876543');
  const [accountType, setAccountType] = useState('virtual');

  const wsRef = useRef(null);

  // Initialisation et chargement des données depuis le serveur
  useEffect(() => {
    fetchInitialData();
    connectWebSocket();

    const interval = setInterval(fetchInitialData, 5000);
    return () => {
      clearInterval(interval);
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const fetchInitialData = async () => {
    try {
      // Appel API pour l'état global
      const statusRes = await fetch('/api/status');
      if (statusRes.ok) {
        const data = await statusRes.json();
        setBotStatus(data);
      } else {
        // Fallback de démonstration si le backend est en cours de démarrage
        if (!botStatus) {
          setBotStatus({
            is_running: false,
            active_account: { account_id: 'VRTC_DEMO', account_type: 'virtual', currency: 'USD', balance: 10000.00 },
            session_stats: { profit: 0.0, wins: 0, losses: 0, win_rate: 0.0, total_trades: 0 },
            network: { latency_ms: 45, is_safe: true },
            kill_switch_active: false,
            risk_config: { risk_mode: 'FIXED', base_stake: 10.0, martingale_max_steps: 3, martingale_multiplier: 2.1, compounding_rate: 50.0, daily_stop_loss: 150.0, global_take_profit: 300.0, max_latency_ms: 200 }
          });
        }
      }

      // Appel API pour les symboles synthétiques 24/7
      const symRes = await fetch('/api/symbols/active');
      if (symRes.ok) {
        const symData = await symRes.json();
        setSymbolsList(symData.symbols || []);
      }

      // Appel API pour l'historique des trades
      const tradesRes = await fetch('/api/trades/history');
      if (tradesRes.ok) {
        const tradesData = await tradesRes.json();
        setTradeHistory(tradesData.trades || []);
      }

      // Appel API pour les logs d'activité
      const logsRes = await fetch('/api/logs');
      if (logsRes.ok) {
        const logsData = await logsRes.json();
        setLogs(logsData.logs || []);
      }
    } catch (err) {
      console.warn("Connexion API en attente de synchronisation...", err);
    }
  };

  const connectWebSocket = () => {
    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/stream`;
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        console.log("WebSocket Dashboard connecté.");
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'TICK_UPDATE') {
            const tick = msg.data;
            setPriceHistory((prev) => {
              const updated = [...prev, { time: new Date().toLocaleTimeString('fr-FR'), price: tick.price, latency: tick.latency_ms }];
              return updated.slice(-30); // Garder les 30 derniers ticks
            });
            setBotStatus((prev) => prev ? ({ ...prev, network: { latency_ms: tick.latency_ms, is_safe: tick.latency_ms <= (prev.risk_config?.max_latency_ms || 200) } }) : null);
          } else if (msg.type === 'LOG_UPDATE') {
            setLogs((prev) => [msg.data, ...prev].slice(0, 100));
          } else if (msg.type === 'TRADE_FINISHED') {
            fetchInitialData();
          }
        } catch (e) {
          console.error("Erreur de décodage WebSocket :", e);
        }
      };

      ws.onclose = () => {
        setTimeout(connectWebSocket, 3000);
      };

      wsRef.current = ws;
    } catch (e) {
      console.warn("WebSocket non disponible : fallback API de polling activé.");
    }
  };

  // Actions de contrôle du Bot
  const handleStartBot = async () => {
    try {
      await fetch('/api/bot/start', { method: 'POST' });
      fetchInitialData();
    } catch (e) {
      console.error("Erreur de démarrage :", e);
    }
  };

  const handleStopBot = async () => {
    try {
      await fetch('/api/bot/stop', { method: 'POST' });
      fetchInitialData();
    } catch (e) {
      console.error("Erreur d'arrêt :", e);
    }
  };

  const handleTriggerKillSwitch = async () => {
    try {
      await fetch('/api/bot/kill-switch', { method: 'POST' });
      fetchInitialData();
    } catch (e) {
      console.error("Erreur Kill Switch :", e);
    }
  };

  const handleReleaseKillSwitch = async () => {
    try {
      await fetch('/api/bot/release-kill-switch', { method: 'POST' });
      fetchInitialData();
    } catch (e) {
      console.error("Erreur réactivation :", e);
    }
  };

  const handleSwitchAccount = async (targetType) => {
    const accId = targetType === 'virtual' ? 'VRTC9876543' : 'CR1234567';
    try {
      await fetch('/api/account/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: accId })
      });
      fetchInitialData();
    } catch (e) {
      console.error("Erreur bascule de compte :", e);
    }
  };

  const handleUpdateConfig = async (newConfig) => {
    try {
      await fetch('/api/config/risk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newConfig)
      });
      fetchInitialData();
    } catch (e) {
      console.error("Erreur de configuration :", e);
    }
  };

  const handleOAuthSimulateSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`/api/oauth/callback?acct1=${customAccountId}&token1=${customToken || 'SIM_TOKEN_2026'}&cur1=USD`);
      if (res.ok) {
        setIsOAuthModalOpen(false);
        fetchInitialData();
      }
    } catch (e) {
      console.error("Erreur OAuth simulation :", e);
    }
  };

  return (
    <>
      <Dashboard
        botStatus={botStatus}
        onStartBot={handleStartBot}
        onStopBot={handleStopBot}
        onTriggerKillSwitch={handleTriggerKillSwitch}
        onReleaseKillSwitch={handleReleaseKillSwitch}
        onSwitchAccount={handleSwitchAccount}
        onUpdateConfig={handleUpdateConfig}
        onSelectSymbol={setSelectedSymbol}
        selectedSymbol={selectedSymbol}
        symbolsList={symbolsList}
        priceHistory={priceHistory}
        tradeHistory={tradeHistory}
        logs={logs}
        onOpenOAuthModal={() => setIsOAuthModalOpen(true)}
      />

      {/* Boîte de Dialogue OAuth Deriv 2026 */}
      {isOAuthModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-md w-full shadow-2xl relative">
            <button
              onClick={() => setIsOAuthModalOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white transition"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center space-x-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-500 flex items-center justify-center text-slate-950 font-black">
                <Globe className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-black text-lg text-white">Connexion Deriv API v2</h3>
                <p className="text-xs text-slate-400">Authentification OAuth 2.0 (Juillet 2026)</p>
              </div>
            </div>

            <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 text-xs text-slate-300 mb-5 space-y-2 font-mono">
              <p className="text-emerald-400 font-bold flex items-center space-x-1.5 font-sans">
                <Shield className="w-4 h-4 shrink-0" />
                <span>Sécurité Maximale : Cryptage AES-256</span>
              </p>
              <p className="font-sans">
                Dans le flux officiel, vous serez redirigé vers le portail Deriv (App ID #1089) pour autoriser vos comptes Virtual et Real en toute sécurité.
              </p>
            </div>

            <form onSubmit={handleOAuthSimulateSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Type de Compte à Lier</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => { setAccountType('virtual'); setCustomAccountId('VRTC9876543'); }}
                    className={`py-2 rounded-lg text-xs font-bold border transition ${
                      accountType === 'virtual' ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300' : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    Virtuel (VRTC)
                  </button>
                  <button
                    type="button"
                    onClick={() => { setAccountType('real'); setCustomAccountId('CR1234567'); }}
                    className={`py-2 rounded-lg text-xs font-bold border transition ${
                      accountType === 'real' ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300' : 'bg-slate-950 border-slate-800 text-slate-400'
                    }`}
                  >
                    Réel (CR / MLT)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Identifiant Deriv Account ID</label>
                <input
                  type="text"
                  value={customAccountId}
                  onChange={(e) => setCustomAccountId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">API Token (Optionnel en Démo)</label>
                <input
                  type="password"
                  value={customToken}
                  onChange={(e) => setCustomToken(e.target.value)}
                  placeholder="Laissez vide pour générer un token virtuel"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  className="w-full bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-black text-xs uppercase tracking-wide py-3 rounded-xl shadow-lg transition flex items-center justify-center space-x-2"
                >
                  <Lock className="w-4 h-4" />
                  <span>Synchroniser avec TraderScheme (AES-256)</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
