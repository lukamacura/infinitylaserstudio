import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/kartoni", "/upiti", "/finances", "/cekanje", "/fnl", "/obavestenja", "/api/"],
      },
    ],
    sitemap: "https://www.infinitylaserstudio.com/sitemap.xml",
  };
}
