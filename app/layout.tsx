import { Suspense } from "react";
import "./globals.css";
import { Toaster } from "sonner";
import NavBar from "@/components/NavBar";

export const metadata = {
  title: "Singsong-E",
  description: "Music-production workspace for idea capture, planning, and session continuity.",
  icons: {
    icon: "/singsong-elogo.png",
    shortcut: "/singsong-elogo.png",
    apple: "/singsong-elogo.png",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-gray-900">
        <Suspense fallback={null}>
          <NavBar />
        </Suspense>
        {children}
        <Toaster richColors closeButton position="top-right" />
      </body>
    </html>
  );
}
