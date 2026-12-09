/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Production builds must not depend on ESLint being installed
  eslint: { ignoreDuringBuilds: true },
  // The admin page must never be indexed or cached
  async headers() {
    return [{ source: "/admin", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }, { key: "Cache-Control", value: "no-store" }] }];
  },
};
module.exports = nextConfig;
