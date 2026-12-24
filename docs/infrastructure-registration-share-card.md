# Infrastructure modernisation handoff — registration share cards

The existing edge metadata route serves reusable registration links at /r/<public reference>. It reads the existing anonymous get_registration_share_preview RPC, whose scope excludes inactive, expired, revoked, individual and correction invitations. It supplies an absolute OG image URL with a version derived from public branding. Registration tokens stay in the browser URL fragment. Neither metadata nor the card endpoint accepts a private token.

The Node route /.netlify/functions/registration-share-card renders 1200 × 630 PNGs with Resvg and the bundled Inter font. It uses the same public RPC and Supabase URL and anonymous key as the edge metadata endpoint. Supported crests are public PNG, JPEG or WebP assets on the configured Supabase origin, with bounded fetch and render input. The image falls back to club initials. The response uses a short HTTP cache, and metadata carries a different image URL when branding changes. Social clients may retain their own cached preview.

For a container deployment, mount the existing metadata and PNG handlers at the same public paths, bundle the Resvg binary for the target architecture and its Inter font, and pass the existing public Supabase configuration. Verify crawler GET, image content type, crest/fallback, revocation and fragment isolation. No provider API, scheduled task or persistent image store is required.

The branding contract uses organisations.logo_url as the club crest and teams.logo_url as the optional explicit override. Team Setup and public club team cards use the shared resolver. Fixtures, standings, Match Centre, reports and communications should consume that resolver in their own release.
