import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/db";
import { hasGrantedPremium } from "@/lib/premium";

export async function GET() {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ ok: true, signedIn: false, isPremium: false });
    }

    const user = await prisma.user.findFirst({ where: { clerkUserId: userId }, select: { isPremium: true } }).catch(() => null);

    return NextResponse.json({
      ok: true,
      signedIn: true,
      isPremium: Boolean(user?.isPremium) || (await hasGrantedPremium()),
    });
  } catch {
    return NextResponse.json({ ok: false, signedIn: false, isPremium: false });
  }
}
