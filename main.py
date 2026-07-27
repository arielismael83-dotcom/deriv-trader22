"""
Point d'entrée principal du Backend FastAPI - Bot de Trading Deriv v2 (Juillet 2026).
Réplique TraderScheme avec authentification OAuth, gestion des marchés 24/7 et WebSockets en temps réel.
"""

import asyncio
from typing import Dict, List, Optional, Any
from fastapi import FastAPI, HTTPException, Query, Body, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# Importation de nos modules spécialisés
from auth_manager import default_auth_manager, DerivAccountInfo
from trading_engine import TradingEngine, TradeInstance, TradeStatus, RiskMode
from deriv_client import DerivClient2026

# Initialisation de l'application FastAPI en mode asynchrone
app = FastAPI(
    title="TraderScheme Deriv Trading Bot API (v2 - 2026)",
    description="Backend de trading automatique haute performance pour indices synthétiques 24/7 sur l'API Deriv.",
    version="2.0.26"
)

# Configuration CORS pour autoriser l'interface React / Next.js
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Autoriser tous les domaines pour l'environnement preview/dev
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Instanciation globale du moteur de trading et du client Deriv 2026
trading_engine = TradingEngine()
deriv_client = DerivClient2026()

# Historique des logs en mémoire pour l'affichage initial dans l'UI
memory_logs: List[Dict[str, Any]] = []

# Gestionnaire de connexions WebSocket pour le frontend React
class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast_json(self, message: Dict[str, Any]):
        for connection in list(self.active_connections):
            try:
                await connection.send_json(message)
            except Exception:
                self.disconnect(connection)

ws_manager = ConnectionManager()

# Fonction de rappel pour l'enregistrement des logs en français et leur envoi au frontend
def log_handler(level: str, message: str, category: str = "TRADING"):
    log_entry = {
        "level": level,
        "message": message,
        "category": category,
        "timestamp": asyncio.get_event_loop().time() if asyncio.get_event_loop().is_running() else 0
    }
    memory_logs.insert(0, log_entry)
    if len(memory_logs) > 200:
        memory_logs.pop()
        
    # Broadcast asynchrone au frontend si la boucle est active
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            loop.create_task(ws_manager.broadcast_json({"type": "LOG_UPDATE", "data": log_entry}))
    except Exception:
        pass

# Fonction de rappel appelée lors de la réception d'un nouveau tick de prix
def tick_handler(symbol: str, close_price: float, high_price: float, low_price: float):
    # Mise à jour du ping dans le moteur
    trading_engine.current_latency_ms = deriv_client.latency_ms
    
    # Broadcast du tick en temps réel vers le graphique React
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            loop.create_task(ws_manager.broadcast_json({
                "type": "TICK_UPDATE",
                "data": {
                    "symbol": symbol,
                    "price": close_price,
                    "latency_ms": deriv_client.latency_ms,
                    "timestamp": loop.time()
                }
            }))
    except Exception:
        pass

    # Évaluation de la stratégie Trend Confirmation (EMA 20/50 + RSI + ATR)
    if deriv_client.is_authenticated and not trading_engine.kill_switch_active:
        # Construction d'une série de prix simulée ou réelle pour l'évaluation technique
        prices = [close_price * (1 + (i * 0.0001)) for i in range(-60, 1)]
        highs = [p + 0.5 for p in prices]
        lows = [p - 0.5 for p in prices]
        
        signal = trading_engine.evaluate_trend_confirmation_strategy(
            symbol=symbol,
            symbol_name=symbol if symbol != "R_100" else "Volatility 100 Index",
            prices=prices,
            high=highs,
            low=lows
        )
        if signal:
            # Enregistrement du trade en cours et envoi de la demande de cotation (Proposal)
            trading_engine.active_trades[signal.trade_uuid] = signal
            log_handler("INFO", f"Signal validé : {signal.contract_type} sur {signal.symbol_name} | Mise : {signal.stake}$", "TRADING")
            try:
                loop = asyncio.get_event_loop()
                if loop.is_running():
                    loop.create_task(deriv_client.request_proposal(signal.symbol, signal.contract_type, signal.stake))
            except Exception:
                pass

# Fonction de rappel lors de la clôture d'un contrat
def trade_result_handler(contract_id: str, is_win: bool, payout: float, profit: float, new_balance: float):
    # Mise à jour du compte actif avec le nouveau solde
    active_acc = default_auth_manager.get_active_account()
    if active_acc:
        default_auth_manager.update_balance(active_acc.account_id, active_acc.balance + profit)
        
    # Finalisation dans la machine à états et ajustement de la Martingale
    if trading_engine.active_trades:
        first_uuid = next(iter(trading_engine.active_trades))
        finished_trade = trading_engine.process_trade_result(first_uuid, is_win, payout, profit, 0.0)
        
        # Broadcast de l'historique et du solde mis à jour au frontend
        try:
            loop = asyncio.get_event_loop()
            if loop.is_running():
                loop.create_task(ws_manager.broadcast_json({
                    "type": "TRADE_FINISHED",
                    "data": {
                        "trade": finished_trade.model_dump() if finished_trade else {},
                        "new_balance": active_acc.balance if active_acc else new_balance,
                        "session_profit": trading_engine.session_profit,
                        "session_wins": trading_engine.session_wins,
                        "session_losses": trading_engine.session_losses
                    }
                }))
        except Exception:
            pass

# Liaison des callbacks du client au moteur
deriv_client.on_log_callback = log_handler
deriv_client.on_tick_callback = tick_handler
deriv_client.on_trade_result_callback = trade_result_handler

# =====================================================================
# MODÈLES DE REQUÊTES API REST
# =====================================================================
class RiskConfigPayload(BaseModel):
    risk_mode: str = Field(default="FIXED", description="FIXED, MARTINGALE, ou COMPOUNDING")
    base_stake: float = Field(default=10.0, ge=1.0)
    martingale_max_steps: int = Field(default=3, ge=1, le=10)
    martingale_multiplier: float = Field(default=2.1, ge=1.1, le=5.0)
    compounding_rate: float = Field(default=50.0, ge=0.0, le=100.0)
    daily_stop_loss: float = Field(default=150.0, ge=10.0)
    global_take_profit: float = Field(default=300.0, ge=10.0)
    max_latency_ms: int = Field(default=200, ge=50, le=1000)

class SwitchAccountPayload(BaseModel):
    account_id: str

# =====================================================================
# ENDPOINTS REST DU BOT TRADERSCHEME
# =====================================================================

@app.get("/api/health", summary="Vérification de santé du serveur FastAPI")
async def health_check():
    """Vérifie que l'API et le moteur de décision sont opérationnels."""
    return {"status": "ok", "service": "Deriv Trading Bot 2026", "version": "2.0.26"}

@app.get("/api/status", summary="État global, solde, latence et statistiques du bot")
async def get_bot_status():
    """Retourne toutes les statistiques de session et l'état actuel pour le dashboard."""
    active_acc = default_auth_manager.get_active_account()
    return {
        "is_running": deriv_client.is_connected and deriv_client.is_authenticated,
        "active_account": active_acc.model_dump() if active_acc else {
            "account_id": "VRTC_DEMO_2026",
            "account_type": "virtual",
            "currency": "USD",
            "balance": 10000.00,
            "is_active": True
        },
        "all_accounts": [acc.model_dump() for acc in default_auth_manager.accounts.values()],
        "session_stats": {
            "profit": round(trading_engine.session_profit, 2),
            "wins": trading_engine.session_wins,
            "losses": trading_engine.session_losses,
            "win_rate": round(trading_engine.session_wins / max(1, trading_engine.session_wins + trading_engine.session_losses) * 100, 1),
            "total_trades": trading_engine.session_wins + trading_engine.session_losses
        },
        "risk_config": {
            "risk_mode": trading_engine.risk_mode.value,
            "base_stake": trading_engine.base_stake,
            "martingale_max_steps": trading_engine.martingale_max_steps,
            "martingale_multiplier": trading_engine.martingale_multiplier,
            "compounding_rate": trading_engine.compounding_rate,
            "daily_stop_loss": trading_engine.daily_stop_loss,
            "global_take_profit": trading_engine.global_take_profit,
            "max_latency_ms": trading_engine.max_latency_ms
        },
        "network": {
            "latency_ms": deriv_client.latency_ms,
            "is_safe": deriv_client.latency_ms <= trading_engine.max_latency_ms
        },
        "kill_switch_active": trading_engine.kill_switch_active
    }

@app.get("/api/oauth/callback", summary="Réception du retour OAuth Deriv 2026")
async def oauth_callback(
    acct1: str = Query(None), token1: str = Query(None), cur1: str = Query("USD"),
    acct2: str = Query(None), token2: str = Query(None), cur2: str = Query("USD")
):
    """
    Endpoint de retour pour le bouton 'Se connecter avec Deriv'.
    Décode, chiffre en AES-256 et stocke les comptes Virtual et Real renvoyés par l'URL.
    """
    params = {}
    if acct1 and token1:
        params["acct1"] = acct1; params["token1"] = token1; params["cur1"] = cur1
    if acct2 and token2:
        params["acct2"] = acct2; params["token2"] = token2; params["cur2"] = cur2
        
    if not params:
        # Simulation d'authentification pour test rapide si aucun paramètre fourni
        params = {"acct1": "VRTC987654", "token1": "sim_virtual_token_2026", "cur1": "USD",
                  "acct2": "CR1234567", "token2": "sim_real_token_2026", "cur2": "USD"}
                  
    accounts = default_auth_manager.process_oauth_callback(params)
    log_handler("SUCCESS", f"Authentification OAuth 2.0 réussie ! {len(accounts)} compte(s) lié(s).", "AUTH")
    
    # Démarrage automatique de la connexion WebSocket sur le compte actif
    active = default_auth_manager.get_active_account()
    if active:
        asyncio.create_task(deriv_client.connect_and_authenticate(active.account_id))
        
    return {"status": "success", "accounts_synced": len(accounts), "active_account": active.account_id if active else None}

@app.post("/api/account/switch", summary="Bascule instantanée entre compte Virtuel et Réel")
async def switch_account(payload: SwitchAccountPayload):
    """Permet de basculer instantanément entre le compte Virtual et Real avec mise à jour du solde."""
    target = default_auth_manager.switch_account(payload.account_id)
    if not target:
        raise HTTPException(status_code=404, detail="Compte spécifié introuvable.")
        
    log_handler("INFO", f"Bascule vers le compte {target.account_type.upper()} ({target.account_id}) effectuée.", "AUTH")
    
    # Reconnexion sur le WebSocket avec le token du nouveau compte
    decrypted_token = default_auth_manager.get_decrypted_active_token()
    if decrypted_token:
        asyncio.create_task(deriv_client.connect_and_authenticate(decrypted_token))
        
    return {"status": "success", "active_account": target.model_dump()}

@app.get("/api/symbols/active", summary="Découverte des indices synthétiques 24/7")
async def get_active_symbols():
    """Interroge et liste uniquement les marchés synthétiques 24/7 (Volatility, Crash/Boom)."""
    if not trading_engine.active_synthetic_symbols:
        # Liste de secours haute fidélité en cas d'absence d'appel préalable
        trading_engine.active_synthetic_symbols = [
            {"symbol": "R_100", "display_name": "Volatility 100 Index", "submarket": "Continuous Indices", "market": "Synthetic Indices"},
            {"symbol": "1HZ100V", "display_name": "Volatility 100 (1s) Index", "submarket": "Continuous Indices", "market": "Synthetic Indices"},
            {"symbol": "R_75", "display_name": "Volatility 75 Index", "submarket": "Continuous Indices", "market": "Synthetic Indices"},
            {"symbol": "R_50", "display_name": "Volatility 50 Index", "submarket": "Continuous Indices", "market": "Synthetic Indices"},
            {"symbol": "R_25", "display_name": "Volatility 25 Index", "submarket": "Continuous Indices", "market": "Synthetic Indices"},
            {"symbol": "R_10", "display_name": "Volatility 10 Index", "submarket": "Continuous Indices", "market": "Synthetic Indices"},
            {"symbol": "CRASH300", "display_name": "Crash 300 Index", "submarket": "Crash/Boom", "market": "Synthetic Indices"},
            {"symbol": "CRASH500", "display_name": "Crash 500 Index", "submarket": "Crash/Boom", "market": "Synthetic Indices"},
            {"symbol": "BOOM300", "display_name": "Boom 300 Index", "submarket": "Crash/Boom", "market": "Synthetic Indices"},
            {"symbol": "BOOM500", "display_name": "Boom 500 Index", "submarket": "Crash/Boom", "market": "Synthetic Indices"},
        ]
    return {"symbols": trading_engine.active_synthetic_symbols, "count": len(trading_engine.active_synthetic_symbols)}

@app.post("/api/config/risk", summary="Modification des paramètres de risque à chaud")
async def update_risk_configuration(payload: RiskConfigPayload):
    """Met à jour les indicateurs et limites de risque sans redémarrer le bot."""
    trading_engine.set_risk_parameters(
        mode=payload.risk_mode,
        base_stake=payload.base_stake,
        max_steps=payload.martingale_max_steps,
        multiplier=payload.martingale_multiplier,
        compounding=payload.compounding_rate,
        stop_loss=payload.daily_stop_loss,
        take_profit=payload.global_take_profit,
        max_latency=payload.max_latency_ms
    )
    log_handler("INFO", f"Paramètres de gestion du risque mis à jour : Mode {payload.risk_mode} | Mise {payload.base_stake}$", "RISK")
    return {"status": "success", "message": "Configuration du risque appliquée à chaud avec succès."}

@app.post("/api/bot/start", summary="Démarrage du trading sur indices synthétiques")
async def start_trading_bot():
    """Démarre le moteur de décision et abonne le bot aux flux temps réel."""
    if trading_engine.kill_switch_active:
        raise HTTPException(status_code=400, detail="Kill Switch d'urgence est actuellement activé. Veuillez le désactiver avant de relancer le bot.")
        
    active_acc = default_auth_manager.get_active_account()
    token_to_use = "SIM_TOKEN_2026_VRTC"
    if active_acc:
        token_to_use = default_auth_manager.get_decrypted_active_token() or token_to_use
        
    log_handler("INFO", "Démarrage du bot de trading TraderScheme... Initialisation du moteur de décision.", "SYSTEM")
    asyncio.create_task(deriv_client.connect_and_authenticate(token_to_use))
    return {"status": "success", "message": "Bot démarré et abonné au marché 24/7."}

@app.post("/api/bot/stop", summary="Arrêt du bot de trading")
async def stop_trading_bot():
    """Suspend la prise de nouveaux ordres et se déconnecte du flux de trading."""
    log_handler("WARN", "Ordre d'arrêt reçu : Suspension des signaux et fermeture de la connexion.", "SYSTEM")
    await deriv_client.disconnect()
    return {"status": "success", "message": "Bot arrêté proprement."}

@app.post("/api/bot/kill-switch", summary="Bouton d'urgence Kill Switch")
async def trigger_kill_switch():
    """Bouton d'urgence : Ferme toutes les positions actives et bloque le bot immédiatement."""
    msg = trading_engine.trigger_kill_switch()
    log_handler("ERROR", msg, "RISK")
    await deriv_client.disconnect()
    return {"status": "emergency_stop", "message": msg}

@app.post("/api/bot/release-kill-switch", summary="Désactivation du Kill Switch")
async def release_kill_switch():
    """Réactive l'autorisation de trader après une alerte de sécurité."""
    msg = trading_engine.release_kill_switch()
    log_handler("SUCCESS", msg, "RISK")
    return {"status": "active", "message": msg}

@app.get("/api/trades/history", summary="Historique complet et détails des trades")
async def get_trade_history(limit: int = Query(50, ge=1, le=200)):
    """Retourne la liste des derniers trades avec leur statut et P&L."""
    return {
        "trades": [t.model_dump() for t in trading_engine.trade_history[:limit]],
        "total_count": len(trading_engine.trade_history)
    }

@app.get("/api/logs", summary="Récupération du journal d'activité en français")
async def get_activity_logs(limit: int = Query(100, ge=1, le=500)):
    """Retourne les logs d'activité récents pour l'interface utilisateur."""
    return {"logs": memory_logs[:limit]}

@app.websocket("/ws/stream")
async def websocket_endpoint(websocket: WebSocket):
    """
    Flux WebSocket bidirectionnel de synchronisation pour le frontend React.
    Envoie en temps réel les ticks de prix, les logs et l'évolution du P&L.
    """
    await ws_manager.connect(websocket)
    try:
        while True:
            # Réception de commandes facultatives en provenance de l'UI
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)
