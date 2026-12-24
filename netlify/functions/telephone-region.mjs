export default function telephoneRegion(request, context) {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } })
    const region = context?.geo?.country?.code
    return Response.json({ country: /^[A-Z]{2}$/.test(region ?? '') ? region : null }, {
        headers: { 'Cache-Control': 'private, no-store' },
    })
}
