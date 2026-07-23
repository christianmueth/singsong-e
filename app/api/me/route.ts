import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ ok: true, signedIn: false, isPremium: false });
    }

    const user: any = await prisma.user.findFirst({ where: { clerkUserId: userId } });

    return NextResponse.json({
      ok: true,
      signedIn: true,
      isPremium: Boolean(user?.isPremium),
    });
  } catch {
    return NextResponse.json({ ok: false, signedIn: false, isPremium: false });
  }
}
