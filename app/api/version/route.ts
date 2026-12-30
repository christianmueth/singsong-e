import { NextResponse } from "next/server";

/** The live deployment's version (its commit), so an open tab can tell a newer one is out. */
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ version: process.env.VERCEL_GIT_COMMIT_SHA ?? "" }, { headers: { "Cache-Control": "no-store" } });
}
