import { Suspense } from "react";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";
import { Toaster } from "sonner";
import NavBar from "@/components/NavBar";
import TutorChatPanel from "@/components/TutorChatPanel";

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export const metadata = {
  title: "Singsong-E",
  description: "Music-production workspace for idea capture, planning, and session continuity.",
  icons: {
    icon: "/singsong-elogo.png",
    shortcut: "/singsong-elogo.png",
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const shell = (
    <body className="min-h-screen bg-white text-gray-900">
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
