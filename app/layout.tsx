import "./globals.css";
import "./tour.css";
export const metadata = {
  title: "Plenum · Agent spending controls",
  description:
    "Control what purchasing agents can do, review exceptions, and verify every handoff.",
  icons: { icon: "/favicon.svg" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
