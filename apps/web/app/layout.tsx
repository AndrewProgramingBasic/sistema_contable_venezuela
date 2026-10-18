import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Conciliación Fiscal · SENIAT & Alcaldía',
  description: 'Sistema SaaS de conciliación contable, bancaria y tributaria venezolana',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="overflow-x-hidden bg-slate-100 text-slate-800 font-sans antialiased min-h-screen flex flex-col">
        {children}
      </body>
    </html>
  );
}

