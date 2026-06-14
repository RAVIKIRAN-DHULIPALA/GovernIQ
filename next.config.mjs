/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: "standalone",
  experimental: {
    serverComponentsExternalPackages: ["@azure/search-documents", "@azure/storage-blob"]
  }
};

export default nextConfig;
