import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  devIndicators: false,
  turbopack: { root: process.cwd() },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: { useTypeScriptCli: false },
};

export default nextConfig;
