import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Static export: all pages are client-rendered SPA; backend calls go to
  // NEXT_PUBLIC_API_BASE. This makes the site deployable to any static host
  // (devinapps, S3, Netlify, etc.) without a Node.js server.
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
