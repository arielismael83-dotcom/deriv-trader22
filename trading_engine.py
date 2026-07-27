"""
Moteur de Trading & Marchés Synthétiques 24/7 - Deriv API v2 (Juillet 2026).
Réplique TraderScheme : Stratégie Trend Confirmation (EMA 20/50 + RSI + ATR) et Gestion Pro du Risque.
"""

import time
import math
import uuid
from typing import Dict, List, Optional, Any, Tuple
from enum import Enum
from pydantic import BaseModel, Field

class TradeStatus(str, Enum):
    """Machine à états gérant le cycle de vie d'un trade."""
    SIGNAL = "SIGNAL"          # Analyse technique validée (signal d'entrée détecté)
    PROPOSAL = "PROPOSAL"      # Demande de cotation (proposal) envoyée à Deriv
    BUY = "BUY"                # Ordre d'achat exécuté
    MONITORING = "MONITORING"  # Suivi en temps réel du tick à tick
    RESULT = "RESULT"          # Trade terminé (Gagné ou Perdu)
    CANCELLED = "CANCELLED"    # Annulé (ex: latence élevée ou kill switch)

class RiskMode(str, Enum):
    """Modes de gestion de mise disponibles dans TraderScheme."""
    FIXED = "FIXED"                  # Mise fixe constante à chaque trade
    MARTINGALE = "MARTINGALE"        # Martingale intelligente avec paliers de sécurité
    COMPOUNDING = "COMPOUNDING"      # Réinvestissement d'un pourcentage des gains

class ContractType(str, Enum):
    """Types de contrats supportés."""
    RISE = "CALL"             # Contrat Rise (Hausse / Call)
    FALL = "PUT"              # Contrat Fall (Baisse / Put)
    MULT_UP = "MULTUP"        # Multiplicateur à la hausse
    MULT_DOWN = "MULTDOWN"    # Multiplicateur à la baisse

class TradeInstance(BaseModel):
    """Modèle représentant une instance de trade active ou archivée."""
    trade_uuid: str = Field(default_factory=lambda: str(uuid.uuid4()))
    contract_id: Optional[str] = None
    symbol: str = "R_100"
    symbol_name: str = "Volatility 100 Index"
    contract_type: str = ContractType.RISE
    stake: float = 10.0
    payout: float = 0.0
    profit: float = 0.0
    entry_spot: float = 0.0
    exit_spot: float = 0.0
    status: TradeStatus = TradeStatus.SIGNAL
    result: str = "PENDING"  # 'WIN' | 'LOSS' | 'PENDING'
    martingale_step: int = 0
    latency_ms: int = 45
    reason: str = "Signal initial détecté par l'algorithme"
    opened_at: float = Field(default_factory=time.time)
    closed_at: Optional[float] = None

class TradingEngine:
    """
    Moteur de décision algorithmique et de gestion du risque pour TraderScheme 2026.
    Calcule les indicateurs techniques sur des listes de prix et gère l'état global.
    """
    def __init__(self):
        # Paramètres de la stratégie Trend Confirmation par défaut
        self.ema_fast_period = 20
        self.ema_slow_period = 50
        self.rsi_period = 14
        self.rsi_overbought = 70
        self.rsi_oversold = 30
        self.atr_period = 14
        
        # Gestion du risque (Risk Management)
        self.risk_mode: RiskMode = RiskMode.FIXED
        self.base_stake: float = 10.0
        self.current_stake: float = 10.0
        self.martingale_max_steps: int = 3
        self.martingale_multiplier: float = 2.1
        self.current_martingale_step: int = 0
        self.compounding_rate: float = 50.0  # % de réinvestissement
        
        # Protections du compte (Stop Loss, Take Profit, Latency, Kill Switch)
        self.daily_stop_loss: float = 150.00
        self.global_take_profit: float = 300.00
        self.max_latency_ms: int = 200
        self.current_latency_ms: int = 45
        self.kill_switch_active: bool = False
        
        # Statistiques en temps réel de la session de trading
        self.session_profit: float = 0.0
        self.session_wins: int = 0
        self.session_losses: int = 0
        self.active_trades: Dict[str, TradeInstance] = {}
        self.trade_history: List[TradeInstance] = []
        
        # Liste filtrée des marchés synthétiques 24/7 disponibles
        self.active_synthetic_symbols: List[Dict[str, Any]] = []

    def set_risk_parameters(self, mode: str, base_stake: float, max_steps: int = 3, 
                            multiplier: float = 2.1, compounding: float = 50.0,
                            stop_loss: float = 150.0, take_profit: float = 300.0,
                            max_latency: int = 200) -> None:
        """Met à jour les paramètres de gestion du risque à chaud sans redémarrer le bot."""
        try:
            self.risk_mode = RiskMode(mode.upper())
        except ValueError:
            self.risk_mode = RiskMode.FIXED
            
        self.base_stake = base_stake
        self.current_stake = base_stake
        self.martingale_max_steps = max_steps
        self.martingale_multiplier = multiplier
        self.compounding_rate = compounding
        self.daily_stop_loss = stop_loss
        self.global_take_profit = take_profit
        self.max_latency_ms = max_latency
        print(f"[CONFIG RISQUE] Mode: {self.risk_mode.value} | Mise de base: {self.base_stake}$ | Stop Loss: -{self.daily_stop_loss}$ | Take Profit: +{self.global_take_profit}$")

    def filter_24_7_synthetic_symbols(self, active_symbols_list: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Découverte dynamique : filtre les symboles renvoyés par 'active_symbols' de Deriv
        pour ne conserver que les indices synthétiques 24/7 (Volatility, Crash/Boom, Jump, etc.).
        """
        synthetics = []
        for sym in active_symbols_list:
            market = sym.get("market", "").lower()
            submarket = sym.get("submarket", "").lower()
            exchange_is_open = sym.get("exchange_is_open", 1)
            
            # Les indices synthétiques Deriv se trouvent dans 'synthetic_index' et sont ouverts 24/7
            if (market in ["synthetic_index", "synthetic"] or "volatility" in submarket or "crash" in submarket or "boom" in submarket) and exchange_is_open == 1:
                synthetics.append({
                    "symbol": sym.get("symbol"),
                    "display_name": sym.get("display_name"),
                    "submarket": sym.get("submarket_display_name", sym.get("submarket")),
                    "market": sym.get("market_display_name", sym.get("market"))
                })
                
        self.active_synthetic_symbols = synthetics
        print(f"[DÉCOUVERTE SYMBOLES] {len(synthetics)} indices synthétiques 24/7 identifiés pour le trading.")
        return synthetics

    def calculate_ema(self, prices: List[float], period: int) -> float:
        """Calcule la Moyenne Mobile Exponentielle (EMA) sur la dernière bougie/tick."""
        if len(prices) < period:
            return prices[-1] if prices else 0.0
        multiplier = 2 / (period + 1)
        ema = sum(prices[:period]) / period  # Simple moving average comme valeur de départ
        for price in prices[period:]:
            ema = (price - ema) * multiplier + ema
        return ema

    def calculate_rsi(self, prices: List[float], period: int = 14) -> float:
        """Calcule l'indice de force relative (RSI) pour évaluer les zones de surachat/survente."""
        if len(prices) <= period:
            return 50.0  # Valeur neutre par défaut si pas assez de données
        gains = []
        losses = []
        for i in range(1, len(prices)):
            change = prices[i] - prices[i-1]
            if change > 0:
                gains.append(change)
                losses.append(0.0)
            else:
                gains.append(0.0)
                losses.append(abs(change))
                
        avg_gain = sum(gains[-period:]) / period
        avg_loss = sum(losses[-period:]) / period
        
        if avg_loss == 0:
            return 100.0
        rs = avg_gain / avg_loss
        rsi = 100.0 - (100.0 / (1.0 + rs))
        return rsi

    def calculate_atr(self, high: List[float], low: List[float], close: List[float], period: int = 14) -> float:
        """Calcule l'Average True Range (ATR) pour la mesure de volatilité dynamique."""
        if len(high) < 2 or len(low) < 2 or len(close) < 2:
            return 1.0
        true_ranges = []
        for i in range(1, len(high)):
            tr1 = high[i] - low[i]
            tr2 = abs(high[i] - close[i-1])
            tr3 = abs(low[i] - close[i-1])
            true_ranges.append(max(tr1, tr2, tr3))
            
        if not true_ranges:
            return 1.0
        return sum(true_ranges[-period:]) / min(len(true_ranges), period)

    def evaluate_trend_confirmation_strategy(self, symbol: str, symbol_name: str, prices: List[float], 
                                            high: List[float], low: List[float]) -> Optional[TradeInstance]:
        """
        Génère un signal de trade basé sur la stratégie par défaut TraderScheme :
        1. Confirmation de tendance par croisement EMA 20 et EMA 50.
        2. Validation par le RSI 14 (zone de momentum favorable sans surachat/survente extrême).
        3. Volatilité validée par l'ATR.
        """
        # Vérification de sécurité : Kill switch ou seuils de pertes/gains atteints
        if self.kill_switch_active:
            print("[SÉCURITÉ] Kill Switch actif : aucun signal d'entrée ne sera validé.")
            return None
            
        if self.session_profit <= -abs(self.daily_stop_loss):
            print(f"[STOP LOSS JOURNALIER ATTEINT] Perte globale ({self.session_profit}$) dépasse le seuil (-{self.daily_stop_loss}$). Arrêt du trading.")
            return None
            
        if self.session_profit >= self.global_take_profit:
            print(f"[TAKE PROFIT GLOBAL ATTEINT] Gain global ({self.session_profit}$) dépasse l'objectif (+{self.global_take_profit}$). Objectif atteint !")
            return None

        # Protection contre la latence réseau : Si ping > 200ms, on suspend les nouveaux trades
        if self.current_latency_ms > self.max_latency_ms:
            print(f"[PROTECTION LATENCE] Ping actuel ({self.current_latency_ms}ms) supérieur à la limite ({self.max_latency_ms}ms). Trade suspendu pour éviter les slippages.")
            return None

        if len(prices) < self.ema_slow_period:
            return None  # En attente de suffisamment de bougies/ticks

        # Calcul des indicateurs de la stratégie Trend Confirmation
        ema_20 = self.calculate_ema(prices, self.ema_fast_period)
        ema_50 = self.calculate_ema(prices, self.ema_slow_period)
        rsi_value = self.calculate_rsi(prices, self.rsi_period)
        atr_value = self.calculate_atr(high, low, prices, self.atr_period)

        # Détermination du montant de mise selon le mode de risque choisi (Fixe, Martingale, Compounding)
        stake_to_use = self.calculate_next_stake()

        # RÈGLE D'ACHAT (HAUSSE / RISE) : EMA 20 > EMA 50 ET RSI entre 52 et 68 (Momentum haussier sain)
        if ema_20 > ema_50 and 52.0 <= rsi_value <= self.rsi_overbought:
            signal = TradeInstance(
                symbol=symbol,
                symbol_name=symbol_name,
                contract_type=ContractType.RISE.value,
                stake=round(stake_to_use, 2),
                status=TradeStatus.SIGNAL,
                martingale_step=self.current_martingale_step,
                latency_ms=self.current_latency_ms,
                reason=f"EMA 20 ({ema_20:.2f}) > EMA 50 ({ema_50:.2f}) | RSI haussier ({rsi_value:.1f}) | ATR ({atr_value:.2f})"
            )
            print(f"[SIGNAL HAUSSIER DÉTECTÉ] {symbol_name} -> Contrat RISE avec mise de {signal.stake}$")
            return signal

        # RÈGLE DE VENTE (BAISSE / FALL) : EMA 20 < EMA 50 ET RSI entre 32 et 48 (Momentum baissier sain)
        elif ema_20 < ema_50 and self.rsi_oversold <= rsi_value <= 48.0:
            signal = TradeInstance(
                symbol=symbol,
                symbol_name=symbol_name,
                contract_type=ContractType.FALL.value,
                stake=round(stake_to_use, 2),
                status=TradeStatus.SIGNAL,
                martingale_step=self.current_martingale_step,
                latency_ms=self.current_latency_ms,
                reason=f"EMA 20 ({ema_20:.2f}) < EMA 50 ({ema_50:.2f}) | RSI baissier ({rsi_value:.1f}) | ATR ({atr_value:.2f})"
            )
            print(f"[SIGNAL BAISSIER DÉTECTÉ] {symbol_name} -> Contrat FALL avec mise de {signal.stake}$")
            return signal

        return None

    def calculate_next_stake(self) -> float:
        """Calcule la mise suivante selon le mode de gestion du risque sélectionné."""
        if self.risk_mode == RiskMode.FIXED:
            return self.base_stake

        elif self.risk_mode == RiskMode.MARTINGALE:
            if self.current_martingale_step > 0 and self.current_martingale_step <= self.martingale_max_steps:
                return self.base_stake * math.pow(self.martingale_multiplier, self.current_martingale_step)
            else:
                return self.base_stake

        elif self.risk_mode == RiskMode.COMPOUNDING:
            # Réinvestit un pourcentage du profit global de session si positif
            if self.session_profit > 0:
                reinvestment = self.session_profit * (self.compounding_rate / 100.0)
                return max(self.base_stake, round(self.base_stake + reinvestment, 2))
            return self.base_stake

        return self.base_stake

    def process_trade_result(self, trade_uuid: str, is_win: bool, payout: float, profit: float, exit_spot: float) -> Optional[TradeInstance]:
        """
        Met à jour la machine à états lors de la clôture d'un trade et ajuste la Martingale/Compounding.
        """
        if trade_uuid in self.active_trades:
            trade = self.active_trades.pop(trade_uuid)
            trade.status = TradeStatus.RESULT
            trade.result = "WIN" if is_win else "LOSS"
            trade.payout = payout
            trade.profit = profit
            trade.exit_spot = exit_spot
            trade.closed_at = time.time()
            
            # Mise à jour des statistiques de session
            self.session_profit += profit
            if is_win:
                self.session_wins += 1
                self.current_martingale_step = 0  # Réinitialisation du palier Martingale après un gain
                print(f"[TRADE GAGNÉ 🚀] +{profit:.2f}$ sur {trade.symbol_name} (Total session: {self.session_profit:.2f}$)")
            else:
                self.session_losses += 1
                # Incrémentation du palier Martingale intelligente
                if self.risk_mode == RiskMode.MARTINGALE:
                    if self.current_martingale_step < self.martingale_max_steps:
                        self.current_martingale_step += 1
                        print(f"[TRADE PERDU ⚠️] -{abs(profit):.2f}$. Passage au palier Martingale #{self.current_martingale_step}")
                    else:
                        print(f"[MAX MARTINGALE ATTEINT] Réinitialisation après {self.martingale_max_steps} paliers perdants.")
                        self.current_martingale_step = 0
                else:
                    print(f"[TRADE PERDU ⚠️] -{abs(profit):.2f}$ sur {trade.symbol_name} (Total session: {self.session_profit:.2f}$)")
                    
            self.trade_history.insert(0, trade)
            return trade
        return None

    def trigger_kill_switch(self) -> str:
        """
        Bouton d'urgence (Kill Switch) : Ferme toutes les positions actives dans l'état,
        stoppe la génération de nouveaux trades et sécurise le compte.
        """
        self.kill_switch_active = True
        cancelled_count = len(self.active_trades)
        for t_id, trade in list(self.active_trades.items()):
            trade.status = TradeStatus.CANCELLED
            trade.reason = "Annulé par le Kill Switch d'urgence"
            self.trade_history.insert(0, trade)
        self.active_trades.clear()
        
        msg = f"[KILL SWITCH ACTIVÉ 🛑] Arrêt d'urgence du bot exécuté. {cancelled_count} position(s) en cours annulée(s)."
        print(msg)
        return msg

    def release_kill_switch(self) -> str:
        """Désactive le Kill Switch et autorise à nouveau le trading."""
        self.kill_switch_active = False
        msg = "[KILL SWITCH DÉSACTIVÉ ✅] Le bot de trading est de nouveau opérationnel."
        print(msg)
        return msg
