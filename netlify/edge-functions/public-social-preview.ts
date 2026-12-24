import type {
    Config,
    Context,
} from '@netlify/edge-functions'

type PublicOrganisation = {
    id: string
    name: string
    slug: string
    logo_url: string | null
    primary_colour: string | null
    background_colour: string | null
    organisation_type: string | null
}

type NetlifyEnvironment = {
    env?: {
        get?: (
            name: string,
        ) => string | undefined
    }
}

const RESERVED_PUBLIC_PATHS =
    new Set([
        'admin',
        'api',
        'assets',
        'auth',
        'favicon.ico',
        'login',
        'logout',
        'onboarding',
        'request-demo',
        'robots.txt',
        'set-password',
        'signup',
        'site.webmanifest',
        'sitemap.xml',
    ])

const APP_HOSTS =
    new Set([
        'app.tournamenthq.co.uk',
    ])

const MARKETING_HOSTS =
    new Set([
        'tournamenthq.co.uk',
        'www.tournamenthq.co.uk',
    ])

function getEnvironmentVariable(
    name: string,
): string {
    const runtime =
        globalThis as typeof globalThis & {
            Netlify?: NetlifyEnvironment
        }

    return runtime.Netlify
        ?.env
        ?.get?.(name)
        ?.trim() ?? ''
}

function getSupabaseCredentials(): {
    url: string
    anonKey: string
} | null {
    const url =
        getEnvironmentVariable(
            'THQ_SUPABASE_URL',
        ) ||
        getEnvironmentVariable(
            'VITE_SUPABASE_URL',
        )

    const anonKey =
        getEnvironmentVariable(
            'THQ_SUPABASE_ANON_KEY',
        ) ||
        getEnvironmentVariable(
            'VITE_SUPABASE_ANON_KEY',
        )

    if (!url || !anonKey) {
        return null
    }

    return {
        url: url.replace(/\/+$/, ''),
        anonKey,
    }
}

function decodePathSegment(
    value: string,
): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

function getAppOrganisationRoute(
    pathname: string,
): {
    slug: string
    canonicalPath: string
} | null {
    const legacyMatch =
        pathname.match(
            /^\/o\/([^/]+)(\/.*)?$/,
        )

    if (legacyMatch) {
        const slug =
            decodePathSegment(
                legacyMatch[1],
            )
                .trim()
                .toLowerCase()

        if (!slug) {
            return null
        }

        return {
            slug,
            canonicalPath:
                `/${encodeURIComponent(slug)}${legacyMatch[2] ?? ''}`,
        }
    }

    const cleanMatch =
        pathname.match(
            /^\/([^/]+)(\/.*)?$/,
        )

    if (!cleanMatch) {
        return null
    }

    const slug =
        decodePathSegment(
            cleanMatch[1],
        )
            .trim()
            .toLowerCase()

    if (
        !slug ||
        RESERVED_PUBLIC_PATHS.has(slug)
    ) {
        return null
    }

    return {
        slug,
        canonicalPath:
            `/${encodeURIComponent(slug)}${cleanMatch[2] ?? ''}`,
    }
}

function getOrganisationRoute(
    url: URL,
): {
    slug: string
    canonicalUrl: string
} | null {
    const hostname =
        url.hostname
            .trim()
            .toLowerCase()

    if (hostname === 'bhmff.co.uk' || hostname === 'www.bhmff.co.uk') {
        return { slug: 'bhmff', canonicalUrl: `${url.protocol}//${url.host}${url.pathname}` }
    }
    if (MARKETING_HOSTS.has(hostname)) {
        return null
    }

    const isPreviewHost =
        hostname.endsWith(
            '.netlify.app',
        )

    const isLocalHost =
        hostname === 'localhost' ||
        hostname === '127.0.0.1'

    if (
        !APP_HOSTS.has(hostname) &&
        !isPreviewHost &&
        !isLocalHost
    ) {
        return null
    }

    const route =
        getAppOrganisationRoute(
            url.pathname,
        )

    if (!route) {
        return null
    }

    return {
        slug: route.slug,
        canonicalUrl:
            `${url.protocol}//${url.host}${route.canonicalPath}`,
    }
}

function isPublicOrganisation(
    value: unknown,
): value is PublicOrganisation {
    if (
        typeof value !== 'object' ||
        value === null
    ) {
        return false
    }

    const row =
        value as Record<string, unknown>

    return (
        typeof row.id === 'string' &&
        typeof row.name === 'string' &&
        typeof row.slug === 'string' &&
        (
            row.logo_url === null ||
            typeof row.logo_url === 'string'
        ) &&
        (
            row.primary_colour === null ||
            typeof row.primary_colour === 'string'
        ) &&
        (
            row.background_colour === null ||
            typeof row.background_colour === 'string'
        ) &&
        (
            row.organisation_type === null ||
            typeof row.organisation_type === 'string'
        )
    )
}

async function loadPublicOrganisation(
    slug: string,
): Promise<PublicOrganisation | null> {
    const credentials =
        getSupabaseCredentials()

    if (!credentials) {
        return null
    }

    const query =
        new URLSearchParams({
            select:
                'id,name,slug,logo_url,primary_colour,background_colour,organisation_type',
            slug: `eq.${slug}`,
            public_site_enabled:
                'eq.true',
            status: 'eq.active',
            limit: '1',
        })

    const controller =
        new AbortController()

    const timeout =
        setTimeout(
            () => controller.abort(),
            2500,
        )

    try {
        const response =
            await fetch(
                `${credentials.url}/rest/v1/organisations?${query.toString()}`,
                {
                    headers: {
                        apikey:
                            credentials.anonKey,
                        Authorization:
                            `Bearer ${credentials.anonKey}`,
                        Accept:
                            'application/json',
                    },
                    signal:
                        controller.signal,
                },
            )

        if (!response.ok) {
            return null
        }

        const payload: unknown =
            await response.json()

        if (!Array.isArray(payload)) {
            return null
        }

        const first = payload[0]

        return isPublicOrganisation(first)
            ? first
            : null
    } catch {
        return null
    } finally {
        clearTimeout(timeout)
    }
}

function escapeHtmlAttribute(
    value: string,
): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function escapeHtmlText(
    value: string,
): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function replaceOrInsertTag(
    html: string,
    pattern: RegExp,
    tag: string,
): string {
    if (pattern.test(html)) {
        return html.replace(
            pattern,
            tag,
        )
    }

    return html.replace(
        /<\/head>/i,
        `    ${tag}\n</head>`,
    )
}

function setTitle(
    html: string,
    title: string,
): string {
    const tag =
        `<title>${escapeHtmlText(title)}</title>`

    return replaceOrInsertTag(
        html,
        /<title[^>]*>[\s\S]*?<\/title>/i,
        tag,
    )
}

function setMeta(
    html: string,
    attributeName: 'name' | 'property',
    attributeValue: string,
    content: string,
): string {
    const escapedContent =
        escapeHtmlAttribute(content)

    const tag =
        `<meta ${attributeName}="${attributeValue}" content="${escapedContent}" />`

    const pattern =
        new RegExp(
            `<meta\\s+[^>]*${attributeName}=["']${attributeValue.replace(':', '\\:')}["'][^>]*>`,
            'i',
        )

    return replaceOrInsertTag(
        html,
        pattern,
        tag,
    )
}

function setCanonical(
    html: string,
    canonicalUrl: string,
): string {
    const tag =
        `<link rel="canonical" href="${escapeHtmlAttribute(canonicalUrl)}" />`

    return replaceOrInsertTag(
        html,
        /<link\s+[^>]*rel=["']canonical["'][^>]*>/i,
        tag,
    )
}

function resolveImageUrl(
    organisation: PublicOrganisation,
    requestUrl: URL,
    article: ArticleMetadata | null = null,
): string {
    const logoUrl =
        organisation.logo_url?.trim() ?? ''

    if (logoUrl) {
        try {
            const parsed =
                new URL(logoUrl)

            if (
                parsed.protocol === 'https:' ||
                parsed.protocol === 'http:'
            ) {
                return parsed.href
            }
        } catch {
            // Use the TournamentHQ fallback below.
        }
    }

    return new URL(
        '/assets/tournamenthq-social-preview.png',
        requestUrl.origin,
    ).href
}

function createDescription(
    organisation: PublicOrganisation,
): string {
    const organisationName =
        organisation.name.trim()

    if (
        organisation.organisation_type ===
        'club'
    ) {
        return `Official club website for ${organisationName}, powered by TournamentHQ.`
    }

    return `Official competition website for ${organisationName}, powered by TournamentHQ.`
}

type ArticleMetadata = { title: string; summary: string | null; hero: string | null; image_url: string | null; image_alt: string | null }

async function loadArticleMetadata(url: URL, organisation: PublicOrganisation): Promise<ArticleMetadata | null> {
    const match = url.pathname.match(/\/(articles|media)\/([^/]+)\/?$/)
    const credentials = getSupabaseCredentials()
    if (!match || !credentials || !organisation.id) return null
    try {
        const isMedia = match[1] === 'media'
        const key = decodeURIComponent(match[2])
        const query = new URLSearchParams({
            select: isMedia ? 'title,description,thumbnail_url,thumbnail_alt' : 'title,summary,hero,image_url,image_alt',
            organisation_id: `eq.${organisation.id}`, status: 'eq.published', limit: '1',
        })
        // UUID paths remain valid even if an editor changes the article slug.
        query.set(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key) ? 'id' : 'slug', `eq.${key}`)
        const response = await fetch(`${credentials.url}/rest/v1/${isMedia ? 'media' : 'articles'}?${query}`, {
            headers: { apikey: credentials.anonKey, Authorization: `Bearer ${credentials.anonKey}` },
            signal: AbortSignal.timeout(2500),
        })
        if (!response.ok) return null
        const rows = await response.json()
        if (!Array.isArray(rows) || typeof rows[0]?.title !== 'string') return null
        return isMedia ? { title: rows[0].title, summary: rows[0].description, hero: null, image_url: rows[0].thumbnail_url, image_alt: rows[0].thumbnail_alt } : rows[0]
    } catch { return null }
}

function applySocialMetadata(
    html: string,
    organisation: PublicOrganisation,
    canonicalUrl: string,
    requestUrl: URL,
    article: ArticleMetadata | null = null,
): string {
    const organisationName =
        organisation.name.trim()

    const title =
        article ? `${article.title} | ${organisationName}` : `${organisationName} | TournamentHQ`

    const description =
        (article?.summary || article?.hero)?.trim() || createDescription(
            organisation,
        )

    const imageUrl =
        article?.image_url ? new URL(article.image_url, requestUrl.origin).href : resolveImageUrl(
            organisation,
            requestUrl,
        )

    const usesTournamentHQFallbackImage =
        imageUrl ===
        new URL(
            '/assets/tournamenthq-social-preview.png',
            requestUrl.origin,
        ).href

    const themeColour =
        organisation.primary_colour
            ?.trim() ||
        organisation.background_colour
            ?.trim() ||
        '#0b1220'

    let nextHtml =
        setTitle(
            html,
            title,
        )

    nextHtml =
        setCanonical(
            nextHtml,
            canonicalUrl,
        )

    const metas: Array<{
        attributeName:
            'name' | 'property'
        attributeValue: string
        content: string
    }> = [
        {
            attributeName: 'name',
            attributeValue:
                'description',
            content: description,
        },
        {
            attributeName: 'name',
            attributeValue:
                'application-name',
            content: organisationName,
        },
        {
            attributeName: 'name',
            attributeValue:
                'theme-color',
            content: themeColour,
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:site_name',
            content: 'TournamentHQ',
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:title',
            content: title,
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:description',
            content: description,
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:type',
            content: article ? 'article' : 'website',
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:url',
            content: canonicalUrl,
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:image',
            content: imageUrl,
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:image:secure_url',
            content: imageUrl,
        },
        {
            attributeName: 'property',
            attributeValue:
                'og:image:alt',
            content:
                article ? (article.image_alt || article.title) : `${organisationName} logo`,
        },
        {
            attributeName: 'name',
            attributeValue:
                'twitter:card',
            content:
                'summary_large_image',
        },
        {
            attributeName: 'name',
            attributeValue:
                'twitter:title',
            content: title,
        },
        {
            attributeName: 'name',
            attributeValue:
                'twitter:description',
            content: description,
        },
        {
            attributeName: 'name',
            attributeValue:
                'twitter:image',
            content: imageUrl,
        },
        {
            attributeName: 'name',
            attributeValue:
                'twitter:image:alt',
            content:
                article ? (article.image_alt || article.title) : `${organisationName} logo`,
        },
    ]

    if (usesTournamentHQFallbackImage) {
        metas.push(
            {
                attributeName: 'property',
                attributeValue:
                    'og:image:type',
                content: 'image/png',
            },
            {
                attributeName: 'property',
                attributeValue:
                    'og:image:width',
                content: '1200',
            },
            {
                attributeName: 'property',
                attributeValue:
                    'og:image:height',
                content: '630',
            },
        )
    }

    for (const meta of metas) {
        nextHtml =
            setMeta(
                nextHtml,
                meta.attributeName,
                meta.attributeValue,
                meta.content,
            )
    }

    return nextHtml
}

type RegistrationShare = {
    club: string; team: string; season: string; crest?: string; primaryColour?: string; secondaryColour?: string; sport?: string
}

export function registrationSharePath(pathname: string): string | null {
    return pathname.match(/^\/r\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i)?.[1] ?? null
}

export function registrationShareMetadata(html: string, preview: RegistrationShare, url: URL): string {
    const canonical = new URL(url.pathname, url.origin).href
    const title = preview.club + ' · Player registration'
    const description = [preview.sport, preview.team, preview.season, 'Complete the club registration form on TournamentHQ.'].filter(Boolean).join(' · ')
    const colour = preview.primaryColour && /^#[0-9a-f]{6}$/i.test(preview.primaryColour) ? preview.primaryColour : '#0b140e'
    const image = new URL('/.netlify/functions/registration-share-card',url.origin)
    image.searchParams.set('ref',registrationSharePath(url.pathname) ?? '')
    const branding=JSON.stringify([preview.club,preview.team,preview.season,preview.crest,preview.primaryColour,preview.secondaryColour])
    // The version is a cache key based only on public branding and never uses the registration token.
    let version=2166136261
    for (const character of branding) version=Math.imul(version ^ (character.codePointAt(0) ?? 0),16777619)
    image.searchParams.set('v',(version>>>0).toString(16))
    const imageUrl=image.href
    html = setCanonical(setTitle(html,title),canonical)
    for (const [attribute,name,content] of [
        ['name','description',description], ['name','theme-color',colour], ['name','robots','noindex, nofollow'],
        ['property','og:title',title], ['property','og:description',description], ['property','og:site_name','TournamentHQ'],
        ['property','og:type','website'], ['property','og:url',canonical], ['property','og:image',imageUrl],
        ['property','og:image:secure_url',imageUrl], ['property','og:image:alt',preview.club+' player registration preview'],
        ['name','twitter:card','summary_large_image'], ['name','twitter:title',title], ['name','twitter:description',description],
        ['name','twitter:image',imageUrl], ['property','og:image:type','image/png'],
        ['property','og:image:width','1200'], ['property','og:image:height','630'],
    ] as const) html=setMeta(html,attribute,name,content)
    return html
}

async function registrationShareResponse(requestUrl: URL, reference: string, context: Context) {
    const response = await context.next()
    const credentials = getSupabaseCredentials()
    if (!response.ok || !credentials || !response.headers.get('content-type')?.includes('text/html')) return response
    const result = await fetch(credentials.url+'/rest/v1/rpc/get_registration_share_preview', {
        method:'POST',signal:AbortSignal.timeout(2500),
        headers:{apikey:credentials.anonKey,Authorization:'Bearer '+credentials.anonKey,'Content-Type':'application/json'},
        body:JSON.stringify({p_link:reference}),
    }).catch(()=>null)
    const preview: RegistrationShare | null = result?.ok ? await result.json().catch(()=>null) : null
    if (!preview?.club) return response
    const html = registrationShareMetadata(await response.text(),preview,requestUrl)
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    headers.delete('content-encoding')
    headers.set('Cache-Control','no-store')
    headers.set('Referrer-Policy','no-referrer')
    return new Response(html,{status:response.status,headers})
}

export default async function handler(
    request: Request,
    context: Context,
): Promise<Response> {
    const requestUrl =
        new URL(request.url)

    const reference = registrationSharePath(requestUrl.pathname)
    if (reference && APP_HOSTS.has(requestUrl.hostname)) return registrationShareResponse(requestUrl,reference,context)

    const route =
        getOrganisationRoute(
            requestUrl,
        )

    if (!route) {
        return context.next()
    }

    const [response, organisation] =
        await Promise.all([
            context.next(),
            loadPublicOrganisation(
                route.slug,
            ),
        ])

    if (!organisation) {
        return response
    }

    const contentType =
        response.headers
            .get('content-type') ?? ''

    if (
        !response.ok ||
        !contentType
            .toLowerCase()
            .includes('text/html')
    ) {
        return response
    }

    const html =
        await response.text()

    const transformedHtml =
        applySocialMetadata(
            html,
            organisation,
            route.canonicalUrl,
            requestUrl,
            await loadArticleMetadata(requestUrl, organisation),
        )

    const headers =
        new Headers(
            response.headers,
        )

    headers.delete(
        'content-length',
    )
    headers.delete(
        'content-encoding',
    )
    headers.set(
        'x-tournamenthq-social-preview',
        route.slug,
    )

    return new Response(
        transformedHtml,
        {
            status: response.status,
            statusText:
                response.statusText,
            headers,
        },
    )
}

export const config: Config = {
    path: '/*',
    excludedPath: [
        '/assets/*',
        '/favicon.ico',
        '/favicon-16x16.png',
        '/favicon-32x32.png',
        '/apple-touch-icon.png',
        '/site.webmanifest',
    ],
    method: ['GET'],
    onError: 'bypass',
}
