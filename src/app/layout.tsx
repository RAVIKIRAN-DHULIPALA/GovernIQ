import type { Metadata } from "next";
import "./globals.css";
import { NavLinks } from "@/components/NavLinks";
import { UserMenu } from "@/components/UserMenu";
import { RESPONSIBLE_AI_NOTICE } from "@/lib/types";

export const metadata: Metadata = {
  title: "GovernIQ — ISO 42001 Compliance Intelligence",
  description:
    "Continuous ISO/IEC 42001 compliance intelligence for AI product portfolios, built on Microsoft Foundry."
};

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,400;0,600;1,400;1,600&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <div className="shell">
          <header className="masthead">
            <a href="/" className="wordmark">
              Govern<em>IQ</em>
            </a>
            <span className="masthead-sub">
              ISO/IEC 42001 · Continuous Compliance Intelligence
              <UserMenu />
            </span>
          </header>
          <NavLinks />
          <main>{children}</main>
          <footer className="colophon">
            <span>AXIOM-DEMO · Synthetic data — hackathon demonstration</span>
            <span style={{ maxWidth: "52ch", textAlign: "right" }}>
              {RESPONSIBLE_AI_NOTICE}
            </span>
          </footer>
        </div>
      </body>
    </html>
  );
}
