import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "25mb" } },
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer"],
};

export default nextConfig;
