import type { NextConfig } from "next";

// Browser protections sent with every page. Scripts, styles and connections are limited to this app itself,
// the app cannot be placed inside another site's frame, and the browser is told not to guess file types.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'", // Next.js needs inline scripts to start pages; outside scripts and eval stay blocked
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:", // remote images are only ever used inside the sandboxed email view
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "25mb" } },
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer", "mammoth", "sanitize-html", "playwright-core"],
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      ],
    }];
  },
};

export default nextConfig;
