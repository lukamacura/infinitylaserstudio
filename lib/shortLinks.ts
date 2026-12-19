/**
 * Short links for the organic channels (docs/utm.md). infinitylaserstudio.com/ig
 * in the Instagram bio lands on the home page with full UTM tags, so GA4 and our
 * own record (lib/attribution.ts) see which channel brought the visit - apart
 * from the Meta ads, which carry utm_medium=paid_social.
 *
 *   /ig                          → /?utm_source=instagram&utm_medium=social&utm_campaign=organic&utm_content=bio
 *   /ytv?c=rano-otvaranje-poklona → the same, with utm_campaign=rano-otvaranje-poklona
 *
 * Served by redirects() in next.config.ts: on Vercel they run in the routing
 * layer, before any page or function. 302, never 301 - a browser keeps a 301
 * for good, so a changed tag would never reach someone who already clicked.
 * c must be [a-z0-9-]{1,60}, anything else gives "organic". Every other query
 * parameter (fbclid, igshid) is passed on as it came. /IG works too (Vercel
 * matches redirects case-insensitively); /ig/ first loses its slash (308).
 *
 * A new channel is one line below. Its path must not be a page (app/<path>).
 */
export const SHORT_LINKS: Record<string, { source: string; medium: string; content: string }> = {
  ig:    { source: "instagram",    medium: "social", content: "bio" },
  tt:    { source: "tiktok",       medium: "social", content: "bio" },
  yt:    { source: "youtube",      medium: "social", content: "channel" },
  ytv:   { source: "youtube",      medium: "social", content: "video" },
  story: { source: "instagram",    medium: "social", content: "story" },
  igdm:  { source: "instagram",    medium: "social", content: "dm" },
  fb:    { source: "facebook",     medium: "social", content: "page" },
  viber: { source: "viber",        medium: "social", content: "community" },
  app:   { source: "infinity_app", medium: "push",   content: "push" },
};

/** utm_campaign when the link has no (valid) ?c=. */
export const SHORT_LINK_CAMPAIGN = "organic";

// Not lib/seo.ts: next.config.ts loads this file, keep it free of app imports.
const SITE = "https://www.infinitylaserstudio.com";

/** Two rules per link: with a valid ?c= first, then the plain one. */
export function shortLinkRedirects() {
  return Object.entries(SHORT_LINKS).flatMap(([path, tag]) => {
    const to = (campaign: string) =>
      `${SITE}/?utm_source=${tag.source}&utm_medium=${tag.medium}&utm_campaign=${campaign}&utm_content=${tag.content}`;
    return [
      {
        source: `/${path}`,
        has: [{ type: "query" as const, key: "c", value: "^(?<c>[a-z0-9-]{1,60})$" }],
        destination: to(":c"),
        statusCode: 302 as const,
      },
      { source: `/${path}`, destination: to(SHORT_LINK_CAMPAIGN), statusCode: 302 as const },
    ];
  });
}
