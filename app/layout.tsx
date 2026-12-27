import type { Metadata } from "next";
import { Suspense } from "react";
import { HOME_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";
import { Toaster } from "sonner";
import NavBar from "@/components/NavBar";
import TutorChatPanel from "@/components/TutorChatPanel";

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: HOME_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: { type: "website", siteName: SITE_NAME, images: ["/singsong-elogo.png"] },
  icons: {
    icon: "/singsong-elogo.png",
    shortcut: "/singsong-elogo.png",
    apple: "/apple-touch-icon.png",
  },
};

export const viewport = { width: "device-width", initialScale: 1, themeColor: "#0f766e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const shell = (
    <body className="min-h-screen bg-transparent text-slate-900">
      <Suspense fallback={null}>
        <NavBar />
      </Suspense>
      {children}
      <Suspense fallback={null}>
        <TutorChatPanel />
      </Suspense>
      <Toaster richColors closeButton position="top-right" />
    </body>
  );

  return (
    <html lang="en">
      {hasClerkEnv ? <ClerkProvider>{shell}</ClerkProvider> : shell}
    </html>
  );
}
