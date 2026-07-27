# Dockerfile - Moteur de Trading Deriv v2 (2026) - TraderScheme Replica
FROM python:3.12-slim

# Configuration du répertoire de travail
WORKDIR /app

# Variable d'environnement pour désactiver le buffer Python (logs en temps réel)
ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1

# Installation des dépendances système nécessaires à la compilation (si requis pour pandas/cryptography)
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libffi-dev \
    libssl-dev \
    && rm -rf /var/lib/apt/lists/*

# Copie des fichiers de configuration des dépendances
COPY requirements.txt .

# Installation des dépendances Python 2026
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# Copie du code source du backend Python
COPY . .

# Exposition du port API (Railway injecte dynamiquement la variable PORT)
EXPOSE 8000

# Commande de démarrage compatible Railway : écoute sur le port injecté ou 8000 par défaut
CMD sh -c "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"
