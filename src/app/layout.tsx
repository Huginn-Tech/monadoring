import type { Metadata } from "next"
import { Hanken_Grotesk } from "next/font/google"
import { ThemeProvider } from "@/components/validator-dashboard"
import "./globals.css"

// Downloaded at build time and served from here, not from Google
const font = Hanken_Grotesk({ subsets: ["latin"], variable: "--font" })

export const metadata: Metadata = {
  title: "Monadoring - Validator Dashboard",
  description: "Real-time monitoring for Monad network",
  icons: {
    icon: "/icon.png",
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={font.variable} suppressHydrationWarning>
      <body>
        <ThemeProvider
          attribute="data-theme"
          defaultTheme="dark"
          enableSystem={false}
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  )
}
