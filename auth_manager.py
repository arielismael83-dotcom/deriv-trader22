"""
Module de gestion de l'authentification OAuth 2.0 Deriv et de la sécurité (AES-256).
Mise à jour Juillet 2026 - Spécialisation TraderScheme Bot de Trading.
"""

import os
import base64
import hashlib
from typing import Dict, List, Optional, Any
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from pydantic import BaseModel, Field

class DerivAccountInfo(BaseModel):
    """Modèle de données représentant un compte Deriv relié par OAuth."""
    account_id: str = Field(..., description="Identifiant du compte Deriv (ex: VRTC12345 ou CR12345)")
    account_type: str = Field(..., description="Type de compte : 'virtual' ou 'real'")
    currency: str = Field(..., description="Devise du compte (ex: USD, EUR, BTC)")
    encrypted_token: str = Field(..., description="Token d'accès chiffré avec AES-256")
    balance: float = Field(default=10000.0, description="Solde actuel du compte en temps réel")
    is_active: bool = Field(default=False, description="Indique si ce compte est actuellement sélectionné pour le trading")

class AuthManager:
    """
    Gestionnaire d'authentification et de chiffrement AES-256.
    Assure l'extraction des tokens du callback Deriv OAuth et leur sécurisation.
    """
    def __init__(self, secret_key: Optional[str] = None):
        # Récupération de la clé secrète depuis l'environnement ou utilisation de la clé fournie
        raw_key = secret_key or os.getenv("ENCRYPTION_KEY", "DerivTraderScheme2026SecretKeyAES256Key32B")
        self.fernet = self._initialize_cipher(raw_key)
        self.accounts: Dict[str, DerivAccountInfo] = {}
        self.active_account_id: Optional[str] = None

    def _initialize_cipher(self, secret: str) -> Fernet:
        """
        Génère une clé AES-256 (Fernet 32 octets base64) à partir d'une phrase secrète
        en utilisant PBKDF2 avec SHA-256.
        """
        salt = b"DerivTraderSchemeSalt2026" # Sel fixe ou configurable pour la dérivation
        kdf = PBKDF2HMAC(
            algorithm=hashes.SHA256(),
            length=32,
            salt=salt,
            iterations=100000,
        )
        key = base64.urlsafe_b64encode(kdf.derive(secret.encode("utf-8")))
        return Fernet(key)

    def encrypt_token(self, plain_token: str) -> str:
        """Chiffre un token API Deriv en AES-256."""
        if not plain_token:
            return ""
        encrypted_bytes = self.fernet.encrypt(plain_token.encode("utf-8"))
        return encrypted_bytes.decode("utf-8")

    def decrypt_token(self, encrypted_token: str) -> str:
        """Déchiffre un token API Deriv chiffré en AES-256."""
        if not encrypted_token:
            return ""
        try:
            decrypted_bytes = self.fernet.decrypt(encrypted_token.encode("utf-8"))
            return decrypted_bytes.decode("utf-8")
        except Exception as e:
            print(f"[ERREUR SÉCURITÉ] Échec du déchiffrement AES-256 : {str(e)}")
            return ""

    def process_oauth_callback(self, query_params: Dict[str, str]) -> List[DerivAccountInfo]:
        """
        Traite les paramètres d'URL renvoyés par la redirection OAuth de Deriv.
        Deriv renvoie des paires : acct1, token1, cur1, acct2, token2, cur2...
        """
        processed_accounts: List[DerivAccountInfo] = []
        index = 1

        while f"acct{index}" in query_params and f"token{index}" in query_params:
            acct_id = query_params[f"acct{index}"].strip()
            token = query_params[f"token{index}"].strip()
            currency = query_params.get(f"cur{index}", "USD").strip()

            # Détermination du type de compte : VRTC = Virtuel, CR/MLT/MF = Réel
            acc_type = "virtual" if acct_id.upper().startswith("VR") else "real"

            # Chiffrement AES-256 du token
            enc_token = self.encrypt_token(token)

            # Attribution d'un solde initial par défaut (sera mis à jour par appel WebSocket)
            initial_balance = 10000.0 if acc_type == "virtual" else 0.0

            account_info = DerivAccountInfo(
                account_id=acct_id,
                account_type=acc_type,
                currency=currency,
                encrypted_token=enc_token,
                balance=initial_balance,
                is_active=(len(processed_accounts) == 0) # Le premier est actif par défaut
            )

            self.accounts[acct_id] = account_info
            processed_accounts.append(account_info)

            # Si c'est le premier compte ou un compte virtuel, on le sélectionne par défaut
            if self.active_account_id is None or acc_type == "virtual":
                self.switch_account(acct_id)

            index += 1

        print(f"[SUCCESS OAUTH] {len(processed_accounts)} compte(s) Deriv synchronisé(s) avec succès via OAuth.")
        return processed_accounts

    def switch_account(self, target_account_id: str) -> Optional[DerivAccountInfo]:
        """
        Bascule le bot sur un autre compte (ex: de Virtuel à Réel).
        Désactive l'ancien compte et active le nouveau dans la mémoire de session.
        """
        if target_account_id not in self.accounts:
            print(f"[ERREUR AUTH] Le compte {target_account_id} est introuvable.")
            return None

        # Désactivation de tous les comptes dans l'état local
        for acc in self.accounts.values():
            acc.is_active = False

        # Activation du compte cible
        self.accounts[target_account_id].is_active = True
        self.active_account_id = target_account_id
        
        target = self.accounts[target_account_id]
        print(f"[ACCOUNT SWITCH] Bascule réussie vers le compte [{target.account_type.upper()}] : {target_account_id} (Solde : {target.balance} {target.currency})")
        return target

    def get_active_account(self) -> Optional[DerivAccountInfo]:
        """Retourne le compte actuellement sélectionné pour le trading."""
        if self.active_account_id and self.active_account_id in self.accounts:
            return self.accounts[self.active_account_id]
        return None

    def get_decrypted_active_token(self) -> Optional[str]:
        """Récupère le token en clair (déchiffré) pour le compte actif (nécessaire pour l'OTP Deriv 2026)."""
        active = self.get_active_account()
        if not active:
            return None
        return self.decrypt_token(active.encrypted_token)

    def update_balance(self, account_id: str, new_balance: float) -> bool:
        """Met à jour le solde d'un compte suite aux informations reçues via WebSocket."""
        if account_id in self.accounts:
            self.accounts[account_id].balance = new_balance
            print(f"[SOLDE MIS À JOUR] Compte {account_id} -> Nouveau solde : {new_balance:,.2f} {self.accounts[account_id].currency}")
            return True
        return False

# Instance singleton par défaut pour l'application
default_auth_manager = AuthManager()
