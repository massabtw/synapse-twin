import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SYNAPSE // Architecture Digital Twin & Blast-Radius Simulator",
  description:
    "Real-time software architecture digital twin, schema blast-radius simulator, and zero-downtime Expand & Contract migration planner.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-synapse-grid text-slate-100 antialiased selection:bg-indigo-500/30 selection:text-cyan-200">
        {children}
      </body>
    </html>
  );
}
