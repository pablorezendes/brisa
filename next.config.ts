import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // O leitor ZIP do ExcelJS usa módulos opcionais apenas para arquivos remotos.
  serverExternalPackages: ["exceljs"],
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ...(process.env.NODE_ENV === "production"
          ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
          : []),
      ],
    }];
  },
  // O navegador de QA local usa 127.0.0.1; sem esta origem o Next bloqueia
  // os recursos de desenvolvimento e os controles client-side não hidratam.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
