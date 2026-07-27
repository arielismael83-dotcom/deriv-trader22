import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "TraderScheme — Bot de Trading Deriv v2 (2026)",
  description:
    "Bot de trading professionnel pour les 10 indices Volatility 24/7 (classiques et 1 seconde). Stratégie Trend Confirmation EMA + RSI + ATR, gestion du risque Pro et connexion OAuth Deriv sécurisée AES-256.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body className="bg-slate-950 text-slate-100 antialiased ambient-bg">
        {children}
      </body>
    </html>
  );
}
