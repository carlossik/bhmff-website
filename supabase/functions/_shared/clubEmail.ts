export type ClubEmailBranding = {
    name: string
    logo?: string | null
    primaryColour?: string | null
    accentColour?: string | null
}

type EmailContent = {
    heading: string
    context: string
    greeting: string
    paragraphs: string[]
    detailsHeading?: string
    details?: { label: string; value: string }[]
    decision?: { label: string; value: string }
    action?: { label: string; url: string }
    closing?: string
}

const escape = (text: string) => text.replace(/[&<>"']/g, char =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char] ?? char)
const hex = (value: string | null | undefined, fallback: string) =>
    value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback

function colourInk(colour: string) {
    const intensity = [1,3,5].map(offset => {
        const value = parseInt(colour.slice(offset,offset+2),16)/255
        return value <= 0.04045 ? value/12.92 : ((value+0.055)/1.055)**2.4
    })
    return intensity[0]*0.2126+intensity[1]*0.7152+intensity[2]*0.0722 > 0.179 ? '#000000' : '#ffffff'
}

function httpsUrl(value: string | null | undefined) {
    try {
        const url = new URL(value ?? '')
        return url.protocol === 'https:' && !url.username && !url.password ? url : null
    } catch { return null }
}

export function publicClubEmailLogo(value: string | null | undefined, storageOrigin: string, organisationId: string) {
    const url = httpsUrl(value)
    if (!url || url.origin !== httpsUrl(storageOrigin)?.origin || url.search || url.hash ||
        !/^[0-9a-f-]{36}$/i.test(organisationId)) return null
    // Only the organisation's public uploaded crest can appear in an Email.
    const crestPath = '/storage/v1/object/public/organisation-assets/' + organisationId + '/organisation-branding/'
    if (!url.pathname.startsWith(crestPath) ||
        !/^[a-z0-9_-]+\.(png|jpe?g|gif|webp)$/i.test(url.pathname.slice(crestPath.length))) return null
    return url.href
}

export function renderClubEmail(branding: ClubEmailBranding, content: EmailContent) {
    const name = escape(branding.name)
    const primary = hex(branding.primaryColour, '#15291d')
    const accent = hex(branding.accentColour, primary)
    const logo = httpsUrl(branding.logo)
    const action = httpsUrl(content.action?.url)
    const paragraph = (text: string) => '<p style="margin:0 0 16px;line-height:1.55">' + escape(text) + '</p>'
    const rows = (content.details ?? []).map(item => '<tr><th scope="row" align="left" style="font-weight:normal;padding:5px 12px 5px 0">' +
        escape(item.label) + '</th><td align="right" style="font-weight:bold;padding:5px 0">' + escape(item.value) + '</td></tr>').join('')
    const details = rows || content.decision ? '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">' +
        '<tr><td class="panel" bgcolor="#f1f5f7" style="background:#f1f5f7;color:#172b38;padding:16px;border-radius:10px">' +
        (rows ? '<p style="font-size:13px;margin:0 0 6px">' + escape(content.detailsHeading ?? 'Application details') + '</p><table width="100%" cellspacing="0" cellpadding="0" border="0">' + rows + '</table>' : '') +
        (content.decision ? '<p class="rule" style="margin:14px 0 6px;padding-top:14px;border-top:1px solid #d2dce1"><strong>' +
            escape(content.decision.label) + '</strong></p><p style="margin:0;line-height:1.5">' + escape(content.decision.value) + '</p>' : '') +
        '</td></tr></table>' : ''
    const crest = logo ? '<img src="' + escape(logo.href) + '" alt="' + name + ' crest" width="96" ' +
        'style="display:block;width:96px;max-width:100%;height:auto;background:#ffffff;border:0;border-radius:10px;margin:0 auto 14px;color:#142018;font-size:11px">' : ''

    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark"><title>${escape(content.heading)}</title>
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media(prefers-color-scheme:dark){
  .canvas{background:#0c151b!important}.paper{background:#15232c!important;color:#eef5f7!important}
  .panel,.footer{background:#203541!important;color:#eef5f7!important}.rule{border-color:#637781!important}
}
@media(max-width:480px){.body-pad{padding:20px!important}.frame{padding:8px!important}}
</style></head>
<body class="canvas" style="margin:0;background:#eaf0f2;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" class="frame" style="padding:20px 12px">
<!--[if mso]><table role="presentation" width="620" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;border-radius:14px;overflow:hidden">
<tr><td align="center" bgcolor="${primary}" style="padding:24px 18px;background:${primary};color:${colourInk(primary)};border-bottom:4px solid ${accent}">
${crest}<p style="margin:0 0 6px;font-size:19px;font-weight:bold">${name}</p><p style="margin:0;font-size:13px">Official club communications</p></td></tr>
<tr><td class="paper body-pad" bgcolor="#ffffff" style="padding:26px;background:#ffffff;color:#172b38;font-size:15px;overflow-wrap:anywhere">
<p style="margin:0 0 14px;font-size:13px">${escape(content.context)}</p>
<h1 style="margin:0 0 17px;font-size:23px;line-height:1.25;color:inherit">${escape(content.heading)}</h1>
${paragraph(content.greeting)}${content.paragraphs.map(paragraph).join('')}${details}
${action && content.action ? '<p style="margin:18px 0"><a href="'+escape(action.href)+'" style="display:inline-block;padding:12px 16px;border-radius:6px;background:'+primary+';color:'+colourInk(primary)+';text-decoration:underline">'+escape(content.action.label)+'</a></p>' : ''}
${content.closing ? '<p style="margin:16px 0 0;line-height:1.55">'+escape(content.closing)+'</p>' : ''}
<p style="margin:18px 0 0;line-height:1.55">Kind regards,<br><strong>Club Administration</strong><br>${name}</p></td></tr>
<tr><td class="footer" align="center" bgcolor="#f1f5f7" style="padding:18px;background:#f1f5f7;color:#334956;font-size:12px;line-height:1.5">Powered by TournamentHQ</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`
}
