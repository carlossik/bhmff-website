import { resolveClubBranding } from '../../lib/clubBranding'
export function TeamBrandMark({ name,override,clubName,crest,className }: {
    name:string; override?:string|null; clubName?:string; crest?:string|null; className?:string
}) {
    const {image,initials}=resolveClubBranding({name:clubName || name,override,crest})
    return <span className={'inline-grid shrink-0 place-items-center overflow-hidden rounded-xl border border-[var(--organisation-border)] '+(className ?? 'h-14 w-14')}>
        {image ? <img src={image} alt={(override ? name : clubName || name)+' crest'} className="h-full w-full object-contain" loading="lazy" />
            : <span aria-label={clubName || name} className="font-bold text-[var(--organisation-accent)]">{initials || '–'}</span>}
    </span>
}
