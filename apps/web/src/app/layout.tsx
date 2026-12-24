import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@screen-buddy/ui/styles.css";
import "@screen-buddy/ui/study.css";
import "./styles.css";

export const metadata: Metadata = {
  title: "Screen Buddy · Your on-screen study buddy",
  description:
    "Ask a question about your screen. Get annotated explanations, read-aloud answers and 3D models you can rotate. Try a free lesson without a key.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
