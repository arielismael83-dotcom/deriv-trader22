import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, status: "ok", service: "Deriv Trading Bot 2026", version: "2.0.26" });
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }
}
