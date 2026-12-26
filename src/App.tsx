import { PrivateFinanceRequest } from './components/admin/ClubFinance/PrivateFinanceRequest'
import { ParentRegistrationPage } from './pages/public/ParentRegistrationPage'

import {
    Navigate,
    useLocation,
} from 'react-router-dom'
import { CalendarResponsePage } from './pages/public/CalendarResponsePage'
import { SetupWizard } from './pages/onboarding/SetupWizard'
import { AdminPage } from './pages/AdminPage'
import { SetPasswordPage } from './pages/Auth/SetPasswordPage'
import { ForgotPasswordPage } from './pages/Auth/ForgotPasswordPage'
import { ResetPasswordPage } from './pages/Auth/ResetPasswordPage'
import { SignupPage } from './pages/Auth/SignupPage'
import { HomePage } from './pages/Home/HomePage'
import { PublicOrganisationLayout } from './pages/public/PublicOrganisationLayout'
import { TournamentHqSupportLink } from './components/support/TournamentHqSupportLink'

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
    'calendar',
        'sitemap.xml',
    ])

function isBhmffCustomDomain() {
    if (typeof window === 'undefined') {
        return false
    }

    const hostname =
        window.location.hostname
            .trim()
            .toLowerCase()

    return (
        hostname === 'bhmff.co.uk' ||
        hostname ===
            'www.bhmff.co.uk'
    )
}

function getLegacyOrganisationPath(
    pathname: string,
) {
    const match =
        pathname.match(
            /^\/o\/([^/]+)(\/.*)?$/,
        )

    if (!match) {
        return null
    }

    const slug =
        decodeURIComponent(
            match[1],
        )

    const remainder =
        match[2] ?? ''

    return `/${encodeURIComponent(
        slug,
    )}${remainder}`
}

function isCleanOrganisationPath(
    pathname: string,
) {
    const match =
        pathname.match(
            /^\/([^/]+)(?:\/.*)?$/,
        )

    if (!match) {
        return false
    }

    const firstSegment =
        decodeURIComponent(
            match[1],
        )
            .trim()
            .toLowerCase()

    return (
        firstSegment.length > 0 &&
        !RESERVED_PUBLIC_PATHS.has(
            firstSegment,
        )
    )
}

function App() {
    const location =
        useLocation()


    if (import.meta.env.VITE_PARENT_REGISTRATION_PREVIEW === 'true' && (location.pathname === '/register/player' || /^\/r\/[0-9a-f-]{36}\/?$/i.test(location.pathname))) return <ParentRegistrationPage />

    if (location.pathname === '/finance/request') return <PrivateFinanceRequest />
    if (location.pathname === '/calendar/respond') return <CalendarResponsePage />

    if (
        location.pathname ===
        '/signup'
    ) {
        return (
            <>
                <TournamentHqSupportLink context="signup" />
                <SignupPage />
            </>
        )
    }

    if (
        location.pathname ===
        '/onboarding' ||
        location.pathname.startsWith(
            '/onboarding/',
        )
    ) {
        return (
            <>
                <TournamentHqSupportLink context="onboarding" />
                <SetupWizard />
            </>
        )
    }

    if (
        location.pathname ===
        '/admin/forgot-password'
    ) {
        return (
            <>
                <TournamentHqSupportLink context="admin" />
                <ForgotPasswordPage />
            </>
        )
    }

    if (
        location.pathname ===
        '/admin/reset-password'
    ) {
        return (
            <>
                <TournamentHqSupportLink context="admin" />
                <ResetPasswordPage />
            </>
        )
    }

    if (
        location.pathname ===
        '/admin/set-password'
    ) {
        return (
            <>
                <TournamentHqSupportLink context="admin" />
                <SetPasswordPage />
            </>
        )
    }

    if (
        location.pathname ===
            '/admin' ||
        location.pathname.startsWith(
            '/admin/',
        )
    ) {
        return (
            <>
                <TournamentHqSupportLink context="admin" />
                <AdminPage />
            </>
        )
    }

    const legacyOrganisationPath =
        getLegacyOrganisationPath(
            location.pathname,
        )

    if (legacyOrganisationPath) {
        return (
            <Navigate
                replace
                to={`${legacyOrganisationPath}${location.search}${location.hash}`}
            />
        )
    }

    if (isBhmffCustomDomain()) {
        return (
            <PublicOrganisationLayout
                organisationSlugOverride="bhmff"
                useRootPath
            />
        )
    }

    if (
        location.pathname === '/'
    ) {
        return (
            <Navigate
                replace
                to="/admin"
            />
        )
    }

    if (
        isCleanOrganisationPath(
            location.pathname,
        )
    ) {
        return (
            <PublicOrganisationLayout />
        )
    }

    return (
        <HomePage>
            {null}
        </HomePage>
    )
}

export default App
