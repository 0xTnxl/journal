import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "journal",
  description: "A quiet place to write.",
  // run full-screen like an app when added to the iPhone home screen
  appleWebApp: { capable: true, title: "journal", statusBarStyle: "default" },
  formatDetection: { telephone: false, date: false, address: false, email: false },
};

export const viewport: Viewport = {
  // fixed scale: no pinch or double-tap zoom
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  // draw under the notch / home bar; the shell pads itself with the safe-area insets
  viewportFit: "cover",
  // the on-screen keyboard shrinks the app instead of covering it (Android)
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0c0c" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="h-full">{children}</body>
    </html>
  );
}
