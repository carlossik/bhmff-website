export function RegistrationClubCrest({ src }: { src: string }) {
    if (!/^https:\/\//i.test(src)) return null

    return <img src={src} alt="" referrerPolicy="no-referrer"
        className="mx-auto h-auto max-h-[100px] w-[140px] max-w-full object-contain sm:max-h-[120px] sm:w-[180px]" />
}
