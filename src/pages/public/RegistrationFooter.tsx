import { ShieldCheck } from 'lucide-react'
import { TournamentHQBrand } from '../../components/common/TournamentHQBrand'

export function RegistrationFooter() {
    return <footer className="registration-footer">
        <p className="flex items-center justify-center gap-1.5">
            <ShieldCheck aria-hidden="true" size={15} /> Secure player registration
        </p>
        <p>Powered by</p>
        <a href="https://tournamenthq.co.uk" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            className="registration-footer-brand" aria-label="TournamentHQ website (opens in a new tab)">
            <span className="registration-footer-wordmark"><TournamentHQBrand size="md" /></span>
            <span className="registration-footer-tagline">Where Sport Comes Together</span>
            <span className="registration-footer-domain">tournamenthq.co.uk</span>
        </a>
    </footer>
}
