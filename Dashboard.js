/**
 * Dashboard.js - Interface Dashboard TraderScheme (Deriv API v2 - Juillet 2026)
 * Conçu avec React 18+, Tailwind CSS et Lucide React.
 * Affiche les graphiques temps réel, l'historique des trades, le monitoring de latence et les contrôles de sécurité.
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  Activity, TrendingUp, TrendingDown, ShieldAlert, Zap, DollarSign, 
  RefreshCw, Play, Square, AlertTriangle, CheckCircle2, Sliders, 
  Terminal, Globe, Cpu, Award, ArrowUpRight, ArrowDownRight, Layers
} from 'lucide-react';
import { 
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, ReferenceLine 
} from 'recharts';

export default function Dashboard({
  botStatus,
  onStartBot,
  onStopBot,
  onTriggerKillSwitch,
  onReleaseKillSwitch,
  onSwitchAccount,
  onUpdateConfig,
  onSelectSymbol,
  selectedSymbol,
  symbolsList,
  priceHistory,
  tradeHistory,
  logs,
  onOpenOAuthModal
}) {
  const [activeTab, setActiveTab] = useState('chart'); // 'chart' | 'config' | 'logs'
  const [isSubmittingConfig, setIsSubmittingConfig] = useState(false);

  // Valeurs locales pour le formulaire de configuration du risque à chaud
  const [riskConfig, setRiskConfig] = useState({
    risk_mode: 'FIXED',
    base_stake: 10.0,
    martingale_max_steps: 3,
    martingale_multiplier: 2.1,
    compounding_rate: 50.0,
    daily_stop_loss: 150.0,
    global_take_profit: 300.0,
    max_latency_ms: 200
  });

  useEffect(() => {
    if (botStatus && botStatus.risk_config) {
      setRiskConfig(botStatus.risk_config);
    }
  }, [botStatus]);

  const handleConfigSubmit = async (e) => {
    e.preventDefault();
    setIsSubmittingConfig(true);
    await onUpdateConfig(riskConfig);
    setIsSubmittingConfig(false);
  };

  const currentAccount = botStatus?.active_account || {
    account_id: 'VRTC9876543',
    account_type: 'virtual',
    currency: 'USD',
    balance: 10000.00
  };

  const sessionStats = botStatus?.session_stats || {
    profit: 0.0,
    wins: 0,
    losses: 0,
    win_rate: 0.0,
    total_trades: 0
  };

  const networkInfo = botStatus?.network || {
    latency_ms: 45,
    is_safe: true
  };

  const isRunning = botStatus?.is_running || false;
  const isKillSwitchActive = botStatus?.kill_switch_active || false;
  const currentPrice = priceHistory && priceHistory.length > 0 ? priceHistory[priceHistory.length - 1].price : 2450.50;
  const prevPrice = priceHistory && priceHistory.length > 1 ? priceHistory[priceHistory.length - 2].price : currentPrice;
  const isPriceUp = currentPrice >= prevPrice;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans pb-12">
      {/* Barre de navigation supérieure style TraderScheme */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-md sticky top-0 z-40 px-4 lg:px-8 py-3.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Zap className="w-6 h-6 text-slate-950 fill-current" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="font-black text-lg tracking-tight bg-gradient-to-r from-white via-slate-200 to-slate-400 bg-clip-text text-transparent">
                  TraderScheme
                </span>
                <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Deriv v2 (2026)
                </span>
              </div>
              <p className="text-xs text-slate-400 font-medium">Marchés Synthétiques 24/7 & Stratégie IA</p>
            </div>
          </div>

          {/* Sélecteur de Compte (Virtual / Real) & Solde */}
          <div className="flex items-center space-x-3 bg-slate-950/80 p-1.5 rounded-xl border border-slate-800">
            <div className="flex bg-slate-900 rounded-lg p-1">
              <button
                onClick={() => onSwitchAccount('virtual')}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                  currentAccount.account_type === 'virtual'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                <span>Virtuel (Démo)</span>
              </button>
              <button
                onClick={() => onSwitchAccount('real')}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                  currentAccount.account_type === 'real'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Réel (Live)</span>
              </button>
            </div>

            <div className="px-3 border-l border-slate-800 flex flex-col justify-center">
              <span className="text-[10px] text-slate-400 uppercase font-bold">Solde Actuel</span>
              <span className="text-sm font-black tracking-tight text-white flex items-center">
                {currentAccount.balance.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span className="ml-1 text-xs text-emerald-400 font-bold">{currentAccount.currency}</span>
              </span>
            </div>

            <button
              onClick={onOpenOAuthModal}
              className="ml-2 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-bold text-xs px-3.5 py-2 rounded-lg shadow transition-all flex items-center space-x-1.5"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Se Connecter avec Deriv</span>
            </button>
          </div>
        </div>
      </header>

      {/* Alerte latence réseau ou Kill Switch actif */}
      {(isKillSwitchActive || !networkInfo.is_safe) && (
        <div className={`max-w-7xl mx-auto mt-4 px-4 lg:px-8`}>
          <div className={`p-3 rounded-xl border flex items-center justify-between shadow-lg animate-pulse ${
            isKillSwitchActive 
              ? 'bg-red-950/80 border-red-500/50 text-red-200' 
              : 'bg-amber-950/80 border-amber-500/50 text-amber-200'
          }`}>
            <div className="flex items-center space-x-3">
              <ShieldAlert className="w-6 h-6 text-red-400 shrink-0" />
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider">
                  {isKillSwitchActive ? "STOP D'URGENCE ACTIVÉ (KILL SWITCH)" : "ALERTE SÉCURITÉ : LATENCE ÉLEVÉE"}
                </h4>
                <p className="text-xs opacity-90">
                  {isKillSwitchActive 
                    ? "Toutes les positions ont été clôturées. Le trading automatique est totalement verrouillé."
                    : `Le ping de ligne actuelle (${networkInfo.latency_ms}ms) dépasse le seuil de sécurité (${riskConfig.max_latency_ms}ms). Nouveaux trades suspendus pour éviter les slippages.`}
                </p>
              </div>
            </div>
            {isKillSwitchActive && (
              <button
                onClick={onReleaseKillSwitch}
                className="bg-red-600 hover:bg-red-500 text-white text-xs font-black px-4 py-2 rounded-lg transition shadow"
              >
                RÉACTIVER LE TRADING
              </button>
            )}
          </div>
        </div>
      )}

      {/* Dashboard Contenu Principal */}
      <main className="max-w-7xl mx-auto mt-6 px-4 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Colonne Gauche : KPIs & Contrôle Rapide (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          {/* Carte Contrôle Principal du Bot */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl backdrop-blur-sm">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-black uppercase text-slate-400 tracking-wider flex items-center space-x-2">
                <Cpu className="w-4 h-4 text-emerald-400" />
                <span>État du Moteur de Trading</span>
              </h3>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wide border flex items-center space-x-1.5 ${
                isRunning
                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}>
                <span className={`w-2 h-2 rounded-full ${isRunning ? 'bg-emerald-400 animate-ping' : 'bg-slate-500'}`} />
                <span>{isRunning ? 'EN LIGNE (ACTIF)' : 'EN ATTENTE'}</span>
              </span>
            </div>

            {/* Boutons d'Action (Start / Stop / Kill Switch) */}
            <div className="grid grid-cols-2 gap-3 mb-4">
              <button
                onClick={isRunning ? onStopBot : onStartBot}
                disabled={isKillSwitchActive && !isRunning}
                className={`col-span-2 py-3 rounded-xl font-black text-sm uppercase tracking-wide transition-all shadow-lg flex items-center justify-center space-x-2 ${
                  isRunning
                    ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-amber-600/20'
                    : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-emerald-500/20'
                } ${isKillSwitchActive ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                {isRunning ? (
                  <>
                    <Square className="w-4 h-4 fill-current" />
                    <span>Mettre le Bot en Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>Démarrer le Trading 24/7</span>
                  </>
                )}
              </button>

              <button
                onClick={onTriggerKillSwitch}
                disabled={isKillSwitchActive}
                className={`col-span-2 py-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center space-x-2 border ${
                  isKillSwitchActive
                    ? 'bg-red-950/40 border-red-800 text-red-500 cursor-not-allowed'
                    : 'bg-red-600/10 hover:bg-red-600 border-red-500/30 hover:border-red-600 text-red-400 hover:text-white shadow-lg shadow-red-600/10'
                }`}
              >
                <ShieldAlert className="w-4 h-4" />
                <span>KILL SWITCH D'URGENCE (FERMER TOUT)</span>
              </button>
            </div>

            {/* Sélecteur de Marché Synthétique 24/7 */}
            <div className="space-y-2 pt-3 border-t border-slate-800">
              <label className="text-xs font-bold text-slate-300 flex items-center justify-between">
                <span>Marché Synthétique (Actif 24/7)</span>
                <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded font-mono font-bold">100% Volatilité</span>
              </label>
              <select
                value={selectedSymbol}
                onChange={(e) => onSelectSymbol(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 transition shadow-inner"
              >
                {symbolsList && symbolsList.map((sym) => (
                  <option key={sym.symbol} value={sym.symbol}>
                    {sym.display_name} ({sym.submarket})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* KPI P&L et Statistiques En Temps Réel */}
          <div className="grid grid-cols-2 gap-4">
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 shadow-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 flex items-center space-x-1">
                <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
                <span>P&L Session</span>
              </span>
              <div className={`text-xl font-black mt-1 flex items-baseline ${
                sessionStats.profit >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}>
                <span>{sessionStats.profit >= 0 ? '+' : ''}{sessionStats.profit.toFixed(2)}$</span>
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                Objectif Global : +{riskConfig.global_take_profit}$
              </p>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 shadow-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 flex items-center space-x-1">
                <Award className="w-3.5 h-3.5 text-indigo-400" />
                <span>Taux de Réussite</span>
              </span>
              <div className="text-xl font-black text-white mt-1">
                {sessionStats.win_rate}%
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                {sessionStats.wins} Victoires / {sessionStats.losses} Pertes
              </p>
            </div>
          </div>

          {/* Protection contre la Latence & Ping */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 shadow-xl">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase text-slate-400 flex items-center space-x-1.5">
                <Activity className="w-4 h-4 text-emerald-400" />
                <span>Moniteur de Latence (Ping)</span>
              </span>
              <span className={`text-xs font-mono font-bold px-2 py-0.5 rounded ${
                networkInfo.latency_ms <= 100 ? 'bg-emerald-500/10 text-emerald-400' :
                networkInfo.latency_ms <= 200 ? 'bg-amber-500/10 text-amber-400' :
                'bg-red-500/10 text-red-400'
              }`}>
                {networkInfo.latency_ms} ms
              </span>
            </div>
            <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden border border-slate-800">
              <div 
                className={`h-full transition-all duration-300 ${
                  networkInfo.latency_ms <= 100 ? 'bg-emerald-500' :
                  networkInfo.latency_ms <= 200 ? 'bg-amber-500' : 'bg-red-500'
                }`}
                style={{ width: `${Math.min(100, (networkInfo.latency_ms / riskConfig.max_latency_ms) * 100)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400 mt-2 flex items-center justify-between">
              <span>Seuil de sécurité : {riskConfig.max_latency_ms} ms</span>
              <span className={networkInfo.is_safe ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold'}>
                {networkInfo.is_safe ? '✓ Sécurisé' : '⚠ Suspicion Ligne'}
              </span>
            </p>
          </div>
        </div>

        {/* Colonne Droite : Graphique & Onglets de Stratégie (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {/* Navigation par Onglets */}
          <div className="flex space-x-2 border-b border-slate-800 pb-2">
            <button
              onClick={() => setActiveTab('chart')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center space-x-2 ${
                activeTab === 'chart'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:bg-slate-900'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span>Graphique Temps Réel (TradingView-Like)</span>
            </button>
            <button
              onClick={() => setActiveTab('config')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center space-x-2 ${
                activeTab === 'config'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:bg-slate-900'
              }`}
            >
              <Sliders className="w-4 h-4" />
              <span>Configuration & Gestion Risque (Pro)</span>
            </button>
            <button
              onClick={() => setActiveTab('logs')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center space-x-2 ${
                activeTab === 'logs'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:bg-slate-900'
              }`}
            >
              <Terminal className="w-4 h-4" />
              <span>Journal d'Activité (Français)</span>
            </button>
          </div>

          {/* ONGLET 1 : GRAPHIQUE TEMPS RÉEL */}
          {activeTab === 'chart' && (
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-lg font-black text-white flex items-center space-x-2">
                    <span>{selectedSymbol}</span>
                    <span className="text-xs text-slate-400 font-normal">| Indices Synthétiques Deriv (Tick à Tick)</span>
                  </h4>
                  <div className="flex items-center space-x-3 mt-1">
                    <span className={`text-2xl font-black tracking-tight ${isPriceUp ? 'text-emerald-400' : 'text-red-400'}`}>
                      {currentPrice.toFixed(2)}
                    </span>
                    <span className={`flex items-center text-xs font-bold px-1.5 py-0.5 rounded ${
                      isPriceUp ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                    }`}>
                      {isPriceUp ? <ArrowUpRight className="w-3.5 h-3.5 mr-0.5" /> : <ArrowDownRight className="w-3.5 h-3.5 mr-0.5" />}
                      {Math.abs(currentPrice - prevPrice).toFixed(2)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center space-x-2 text-xs font-mono bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800">
                  <span className="text-slate-400">Stratégie active:</span>
                  <span className="text-emerald-400 font-bold">Trend Confirmation (EMA 20/50 + RSI)</span>
                </div>
              </div>

              {/* Zone du Graphique Recharts */}
              <div className="h-72 w-full bg-slate-950/80 rounded-xl p-2 border border-slate-800/80">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={priceHistory || []} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorPrice" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.3}/>
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <XAxis 
                      dataKey="time" 
                      stroke="#475569" 
                      fontSize={10} 
                      tickFormatter={(val) => val ? val.toString().slice(-8) : ''}
                    />
                    <YAxis 
                      domain={['auto', 'auto']} 
                      stroke="#475569" 
                      fontSize={10}
                      orientation="right"
                    />
                    <Tooltip 
                      contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.5rem', color: '#fff', fontSize: '12px' }}
                      itemStyle={{ color: '#10b981' }}
                    />
                    <Area type="monotone" dataKey="price" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorPrice)" />
                    {priceHistory && priceHistory.length > 0 && (
                      <ReferenceLine y={currentPrice} stroke="#10b981" strokeDasharray="3 3" />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Historique Rapide des Derniers Trades */}
              <div className="pt-2">
                <h5 className="text-xs font-bold uppercase text-slate-400 mb-3 flex items-center space-x-1.5">
                  <Layers className="w-4 h-4 text-indigo-400" />
                  <span>Dernières Exécutions et P&L</span>
                </h5>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 uppercase font-bold">
                        <th className="py-2.5 px-3">Marché</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3">Mise</th>
                        <th className="py-2.5 px-3">Résultat</th>
                        <th className="py-2.5 px-3">Raison (Analyse Technique)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-medium">
                      {tradeHistory && tradeHistory.length > 0 ? (
                        tradeHistory.slice(0, 5).map((t, idx) => (
                          <tr key={idx} className="hover:bg-slate-800/30 transition">
                            <td className="py-2.5 px-3 font-bold text-white">{t.symbol_name || t.symbol}</td>
                            <td className="py-2.5 px-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                                t.contract_type === 'CALL' || t.contract_type === 'RISE' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                              }`}>
                                {t.contract_type === 'CALL' || t.contract_type === 'RISE' ? 'RISE (HAUSSÉ)' : 'FALL (BAISSÉ)'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono">{t.stake.toFixed(2)}$</td>
                            <td className="py-2.5 px-3">
                              <span className={`font-black font-mono ${
                                t.result === 'WIN' ? 'text-emerald-400' : t.result === 'LOSS' ? 'text-red-400' : 'text-amber-400'
                              }`}>
                                {t.result === 'WIN' ? `+${t.profit.toFixed(2)}$` : t.result === 'LOSS' ? `${t.profit.toFixed(2)}$` : 'EN COURS...'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-300 text-[11px] max-w-xs truncate">{t.reason}</td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-500 font-medium">
                            Aucun trade exécuté dans cette session. Démarrez le bot pour voir les prises de positions automatiques.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ONGLET 2 : PANNEAU DE CONFIGURATION DU RISQUE (PRO) */}
          {activeTab === 'config' && (
            <form onSubmit={handleConfigSubmit} className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-6">
              <div className="border-b border-slate-800 pb-4">
                <h4 className="text-base font-black text-white flex items-center space-x-2">
                  <Sliders className="w-5 h-5 text-emerald-400" />
                  <span>Gestion des Mises et Risques (Application instantanée sans redémarrage)</span>
                </h4>
                <p className="text-xs text-slate-400 mt-1">
                  Modifiez à chaud la méthode de staking (Fixe, Martingale Intelligente, Compounding) et vos limites de sécurité.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Mode de Gestion des Mises</label>
                  <select
                    value={riskConfig.risk_mode}
                    onChange={(e) => setRiskConfig({ ...riskConfig, risk_mode: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="FIXED">Mise Fixe (Sécurité Constante)</option>
                    <option value="MARTINGALE">Martingale Intelligente (Paliers Max protégés)</option>
                    <option value="COMPOUNDING">Compounding (Réinvestissement % des gains)</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Mise de Base ($ USD)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    value={riskConfig.base_stake}
                    onChange={(e) => setRiskConfig({ ...riskConfig, base_stake: parseFloat(e.target.value) || 1 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono"
                  />
                </div>

                {riskConfig.risk_mode === 'MARTINGALE' && (
                  <>
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-300">Nombre de Paliers Martingale Max</label>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={riskConfig.martingale_max_steps}
                        onChange={(e) => setRiskConfig({ ...riskConfig, martingale_max_steps: parseInt(e.target.value) || 3 })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono"
                      />
                      <p className="text-[10px] text-slate-500">Au-delà de X pertes, la mise est réinitialisée pour préserver le capital.</p>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-300">Multiplicateur de Martingale</label>
                      <input
                        type="number"
                        step="0.1"
                        min="1.1"
                        max="5"
                        value={riskConfig.martingale_multiplier}
                        onChange={(e) => setRiskConfig({ ...riskConfig, martingale_multiplier: parseFloat(e.target.value) || 2.1 })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono"
                      />
                    </div>
                  </>
                )}

                {riskConfig.risk_mode === 'COMPOUNDING' && (
                  <div className="space-y-2 md:col-span-2">
                    <label className="text-xs font-bold text-slate-300">Taux de Réinvestissement (% des gains globaux)</label>
                    <input
                      type="number"
                      min="5"
                      max="100"
                      value={riskConfig.compounding_rate}
                      onChange={(e) => setRiskConfig({ ...riskConfig, compounding_rate: parseFloat(e.target.value) || 50 })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Stop Loss Journalier Max ($ USD)</label>
                  <input
                    type="number"
                    min="10"
                    value={riskConfig.daily_stop_loss}
                    onChange={(e) => setRiskConfig({ ...riskConfig, daily_stop_loss: parseFloat(e.target.value) || 150 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-red-400 focus:outline-none focus:border-red-500 font-mono"
                  />
                  <p className="text-[10px] text-slate-500">Le bot s'arrête automatiquement si cette perte est atteinte.</p>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-300">Take Profit Global Cible ($ USD)</label>
                  <input
                    type="number"
                    min="10"
                    value={riskConfig.global_take_profit}
                    onChange={(e) => setRiskConfig({ ...riskConfig, global_take_profit: parseFloat(e.target.value) || 300 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-emerald-400 focus:outline-none focus:border-emerald-500 font-mono"
                  />
                  <p className="text-[10px] text-slate-500">Objectif de gain pour valider et fermer la session.</p>
                </div>

                <div className="space-y-2 md:col-span-2">
                  <label className="text-xs font-bold text-slate-300">Seuil de Protection Latence Ligne (ms)</label>
                  <input
                    type="number"
                    min="50"
                    max="1000"
                    value={riskConfig.max_latency_ms}
                    onChange={(e) => setRiskConfig({ ...riskConfig, max_latency_ms: parseInt(e.target.value) || 200 })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm font-bold text-white focus:outline-none focus:border-emerald-500 font-mono"
                  />
                  <p className="text-[10px] text-slate-500">Si le ping réseau vers wss://api.derivws.com dépasse ce seuil (par ex: 200ms), aucun trade ne sera ouvert.</p>
                </div>
              </div>

              <div className="pt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={isSubmittingConfig}
                  className="bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-black text-xs uppercase tracking-wider px-6 py-3 rounded-xl shadow-lg transition-all flex items-center space-x-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSubmittingConfig ? 'Enregistrement en cours...' : 'Enregistrer et Appliquer Immédiatement'}</span>
                </button>
              </div>
            </form>
          )}

          {/* ONGLET 3 : JOURNAL D'ACTIVITÉ EN FRANÇAIS */}
          {activeTab === 'logs' && (
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h4 className="text-sm font-black text-white flex items-center space-x-2">
                  <Terminal className="w-4 h-4 text-emerald-400" />
                  <span>Journal d'Activité en Temps Réel (Français)</span>
                </h4>
                <span className="text-[11px] text-slate-400 font-mono">
                  Flux direct depuis le moteur de décision Python / API
                </span>
              </div>

              <div className="h-96 overflow-y-auto space-y-2 bg-slate-950 p-4 rounded-xl border border-slate-800 font-mono text-xs">
                {logs && logs.length > 0 ? (
                  logs.map((log, index) => {
                    const levelColors = {
                      SUCCESS: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
                      ERROR: 'text-red-400 bg-red-500/10 border-red-500/20',
                      WARN: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
                      INFO: 'text-sky-400 bg-sky-500/10 border-sky-500/20'
                    };
                    const badgeColor = levelColors[log.level] || levelColors.INFO;

                    return (
                      <div key={index} className="flex items-start space-x-3 py-1.5 border-b border-slate-900 last:border-0">
                        <span className="text-slate-500 text-[10px] shrink-0">
                          {log.timestamp ? new Date(log.timestamp * 1000).toLocaleTimeString('fr-FR') : 'Actuel'}
                        </span>
                        <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${badgeColor} shrink-0`}>
                          {log.category || 'TRADING'}
                        </span>
                        <span className="text-slate-200 break-words font-sans">
                          {log.message}
                        </span>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-12 text-slate-500 font-sans">
                    En attente de messages... Les événements de trading en français apparaîtront ici dès le démarrage.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
