import type { NextConfig } from "next";
import { shortLinkRedirects } from "./lib/shortLinks";

const PRIVATE_PAGES = ["/admin", "/kartoni", "/finances", "/stats", "/fnl"];

const nextConfig: NextConfig = {
  // The gift card picture (lib/server/giftCard.tsx) reads its fonts from disk.
  outputFileTracingIncludes: {
    "/poklon/[code]/slika": ["./lib/server/fonts/*.ttf"],
    "/api/paketici": ["./lib/server/fonts/*.ttf"],
  },
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [65, 70, 75],
    minimumCacheTTL: 60 * 60 * 24 * 365,
    // The video's poster on /paketici is its YouTube thumbnail.
    remotePatterns: [{ protocol: "https", hostname: "i.ytimg.com", pathname: "/vi/**" }],
  },
  experimental: {
    optimizePackageImports: ["framer-motion", "lucide-react"],
  },
  async redirects() {
    return [
      // Obaveštenja na telefone se šalju iz /zajednica (uz poruku u Zajednici).
      { source: "/obavestenja", destination: "/zajednica", permanent: false },
      // /ig, /tt, /yt… → početna sa UTM oznakama (lib/shortLinks.ts, docs/utm.md).
      ...shortLinkRedirects(),
    ];
  },
  async headers() {
    return [
      {
        source: "/:all*(webp|avif|jpg|jpeg|png|svg|ico)",
        headers: [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=86400" }],
      },
      {
        // Basic browser protections on every page.
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // The site may not be shown inside another site's frame (clickjacking).
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      // The admin pages must never show up in Google.
      ...PRIVATE_PAGES.flatMap((page) =>
        [page, `${page}/:path*`].map((source) => ({
          source,
          headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
        })),
      ),
    ];
  },
};

export default nextConfig;
