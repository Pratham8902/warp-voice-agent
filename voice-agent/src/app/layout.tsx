import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "Warp Support Voice Agent",
  description:
    "A grounded browser voice agent for Warp freight shipment support.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}