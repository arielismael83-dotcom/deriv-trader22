import { db } from "@/db";
import { sql } from "drizzle-orm";
import TraderSchemeClient from "@/components/TraderSchemeClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  // Vérification de la connectivité de la base de données PostgreSQL Drizzle ORM
  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    console.warn("Remarque : Base de données en cours de synchronisation...", error);
  }

  return <TraderSchemeClient />;
}
