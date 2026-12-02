/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "i.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "yt3.ggpht.com",
      },
      {
        protocol: "https",
        hostname: "yt3.googleusercontent.com",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      // IndexNow verification file at /{INDEXNOW_KEY}.txt. The name has to
      // look like a key (8–128 of [A-Za-z0-9-]). /robots.txt is shorter, so
      // app/robots.ts and any other short .txt route stay where they are.
      // The route itself returns the key only when the name matches the env.
      {
        source: "/:file([A-Za-z0-9-]{8,128}).txt",
        destination: "/api/indexnow-key/:file",
      },
    ];
  },
};

module.exports = nextConfig;
