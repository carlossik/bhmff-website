import { ACADEMY_PILOT_ORG } from '../../multisport/pilot'
import { PublicVisitorCounter } from '../../components/public/PublicVisitorCounter';
import { PublicMediaItemPage } from './PublicMediaItemPage';
import { PublicGroupStandings } from '../../components/public/PublicGroupStandings'
import { PublicArticlePage } from './PublicArticlePage'
import {
    useEffect,
    useMemo,
    useState,
} from "react";

import {
    useLocation,
} from "react-router-dom";
import { Menu, X } from "lucide-react";

import {
    organisationPublicService,
    type PublicOrganisationData,
} from "../../services/public/organisationPublicService";

import {
    PublicOrganisationProvider,
} from "../../context/PublicOrganisationContext";

import {
    PublicHomePage,
} from "./PublicHomePage";

import {
    ClubPublicHomePage,
} from "./ClubPublicHomePage";

import {
    PublicCompetitionsPage,
} from "./PublicCompetitionsPage";

import {
    PublicSponsorsPage,
} from "./PublicSponsorsPage";

import {
    PublicContactPage,
} from "./PublicContactPage";

import {
    PublicNewsPage,
} from "./PublicNewsPage";

import {
    PublicMediaPage,
} from "./PublicMediaPage";

import {
    PublicTeamsPage,
} from "./PublicTeamsPage";

import {
    PublicFixturesPage,
} from "./PublicFixturesPage";

import {
    PublicResultsPage,
} from "./PublicResultsPage";

import {
    PublicTablesPage,
} from "./PublicTablesPage";

import {
    PublicRulesPage,
} from "./PublicRulesPage";

import {
    applyOrganisationBrowserBranding,
    resetTournamentHQBrowserBranding,
} from "../../services/publicBrandingService";

function getOrganisationSlugFromPath(
    pathname: string,
) {
    const legacyMatch =
        pathname.match(
            /^\/o\/([^/]+)(?:\/.*)?$/,
        );

    if (legacyMatch) {
        return decodeURIComponent(
            legacyMatch[1],
        );
    }

    const cleanMatch =
        pathname.match(
            /^\/([^/]+)(?:\/.*)?$/,
        );

    return cleanMatch
        ? decodeURIComponent(
            cleanMatch[1],
        )
        : "";
}

function createReadableTextColour(
    backgroundColour: string,
) {
    const colour =
        backgroundColour.replace(
            "#",
            "",
        );

    if (colour.length !== 6) {
        return "#ffffff";
    }

    const red =
        parseInt(
            colour.substring(0, 2),
            16,
        );

    const green =
        parseInt(
            colour.substring(2, 4),
            16,
        );

    const blue =
        parseInt(
            colour.substring(4, 6),
            16,
        );

    const brightness =
        red * 0.299 +
        green * 0.587 +
        blue * 0.114;

    return brightness > 160
        ? "#071006"
        : "#ffffff";
}

type PublicOrganisationLayoutProps = {
    organisationSlugOverride?: string
    useRootPath?: boolean
}

export function PublicOrganisationLayout({
    organisationSlugOverride,
    useRootPath = false,
}: PublicOrganisationLayoutProps) {
    const location =
        useLocation();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

    useEffect(() => {
        setMobileMenuOpen(false);
    }, [location.pathname, location.hash]);

    useEffect(() => {
        if (!mobileMenuOpen) return;
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape") setMobileMenuOpen(false);
        };
        document.addEventListener("keydown", closeOnEscape);
        return () => document.removeEventListener("keydown", closeOnEscape);
    }, [mobileMenuOpen]);

    const [
        publicData,
        setPublicData,
    ] =
        useState<PublicOrganisationData | null>(
            null,
        );

    const [
        loading,
        setLoading,
    ] =
        useState(true);

    const [error, setError] =
        useState("");

    useEffect(() => {
        async function loadOrganisation() {
            const slug =
                organisationSlugOverride
                    ?.trim()
                    .toLowerCase() ||
                getOrganisationSlugFromPath(
                    location.pathname,
                );

            if (!slug) {
                setPublicData(null);
                setError(
                    "The organisation link is invalid.",
                );
                setLoading(false);
                return;
            }

            try {
                setLoading(true);
                setError("");

                const result =
                    await organisationPublicService
                        .getPublicOrganisationData(
                            slug,
                        );

                setPublicData(
                    result,
                );
            } catch (loadError) {
                console.error(
                    "Unable to load the public organisation:",
                    loadError,
                );

                setPublicData(null);
                setError(
                    "We could not load this organisation right now.",
                );
            } finally {
                setLoading(false);
            }
        }

        void loadOrganisation();
    }, [
        location.pathname,
        organisationSlugOverride,
    ]);

    useEffect(() => {
        if (!location.hash) {
            return;
        }

        const sectionId =
            decodeURIComponent(
                location.hash.slice(1),
            );

        const timeoutId =
            window.setTimeout(() => {
                const section =
                    document.getElementById(
                        sectionId,
                    );

                if (!section) {
                    return;
                }

                const headerOffset = 96;
                const sectionTop =
                    section.getBoundingClientRect()
                        .top +
                    window.scrollY -
                    headerOffset;

                window.scrollTo({
                    top: sectionTop,
                    behavior: "smooth",
                });
            }, 80);

        return () => {
            window.clearTimeout(
                timeoutId,
            );
        };
    }, [
        location.hash,
        location.pathname,
        publicData,
    ]);

    const organisation =
        publicData?.organisation ??
        null;

    const theme =
        useMemo(() => {
            const backgroundColour =
                organisation
                    ?.background_colour ||
                "#071006";

            const surfaceColour =
                organisation
                    ?.surface_colour ||
                "#10190f";

            const textColour =
                organisation
                    ?.text_colour ||
                "#ffffff";

            const primaryColour =
                organisation
                    ?.primary_colour ||
                "#84cc16";

            const secondaryColour =
                organisation
                    ?.secondary_colour ||
                "#0f172a";

            const accentColour =
                organisation
                    ?.accent_colour ||
                primaryColour;

            return {
                backgroundColour,
                surfaceColour,
                textColour,
                primaryColour,
                secondaryColour,
                accentColour,
                accentTextColour:
                    createReadableTextColour(
                        accentColour,
                    ),
            };
        }, [organisation]);

    useEffect(() => {
        if (!organisation) {
            resetTournamentHQBrowserBranding();
            return;
        }

        return applyOrganisationBrowserBranding(
            organisation,
        );
    }, [organisation]);

    if (loading) {
        return (
            <main className="grid min-h-screen place-items-center bg-[#071006] p-8 text-white">
                <p>
                    Loading organisation...
                </p>
            </main>
        );
    }

    if (error) {
        return (
            <main className="grid min-h-screen place-items-center bg-[#071006] p-8 text-center text-white">
                <div>
                    <h1 className="text-3xl font-black">
                        Public site unavailable
                    </h1>

                    <p className="mt-3 text-slate-400">
                        {error}
                    </p>
                </div>
            </main>
        );
    }

    if (
        !organisation ||
        !publicData
    ) {
        return (
            <main className="grid min-h-screen place-items-center bg-[#071006] p-8 text-center text-white">
                <div>
                    <h1 className="text-3xl font-black">
                        Organisation not found
                    </h1>

                    <p className="mt-3 text-slate-400">
                        This public organisation
                        site does not exist or is
                        not currently published.
                    </p>
                </div>
            </main>
        );
    }

    const resolvedOrganisation = organisation;
    const resolvedPublicData = publicData;

    const basePath =
        useRootPath
            ? ""
            : `/${encodeURIComponent(
                  resolvedOrganisation.slug,
              )}`;

    const isBhmff =
        resolvedOrganisation.slug
            .trim()
            .toLowerCase() === "bhmff";

    const isClub =
        resolvedOrganisation.organisation_type === "club";

    const clubTeamPrefix =
        `${basePath}/teams/`;

    const selectedClubTeamId =
        isClub &&
        location.pathname.startsWith(
            clubTeamPrefix,
        )
            ? decodeURIComponent(
                  location.pathname
                      .slice(
                          clubTeamPrefix.length,
                      )
                      .split("/")[0] ?? "",
              ) || null
            : null;

    const clubContentPath =
        selectedClubTeamId
            ? `${basePath}/teams/${encodeURIComponent(
                  selectedClubTeamId,
              )}`
            : basePath || "/";

    const navigationItems = isClub
        ? [
              {
                  label: "Home",
                  href: basePath || "/",
                  sectionId: "",
              },
              {
                  label: "Overview",
                  href: `${clubContentPath}#overview`,
                  sectionId: "overview",
              },
              {
                  label: "Teams",
                  href: `${basePath}/teams#teams`,
                  sectionId: "teams",
              },
              {
                  label: "Fixtures",
                  href: `${clubContentPath}#fixtures`,
                  sectionId: "fixtures",
              },
              {
                  label: "Results",
                  href: `${clubContentPath}#results`,
                  sectionId: "results",
              },
              {
                  label: "Squad",
                  href: selectedClubTeamId
                      ? `${basePath}/teams/${encodeURIComponent(selectedClubTeamId)}/squad`
                      : `${basePath}/squad`,
                  sectionId: "",
              },
              {
                  label: "Statistics",
                  href: `${clubContentPath}#statistics`,
                  sectionId: "statistics",
              },
              {
                  label: "Media",
                  href: `${basePath}#media`,
                  sectionId: "media",
              },
              {
                  label: "News",
                  href: `${basePath}#history`,
                  sectionId: "history",
              },
              {
                  label: "Sponsors",
                  href: `${basePath}#sponsors`,
                  sectionId: "sponsors",
              },
              {
                  label: "Admin Portal",
                  href: "/admin",
                  sectionId: "",
              },
          ]
        : [
              {
                  label: "Home",
                  href: basePath || "/",
                  sectionId: "",
              },
              {
                  label: isBhmff
                      ? "Festival"
                      : "Overview",
                  href: `${basePath}#festival`,
                  sectionId: "festival",
              },
              {
                  label: "Tournament Rules",
                  href: `${basePath}/rules`,
                  sectionId: "",
              },
              {
                  label: "Fixtures",
                  href: `${basePath}#fixtures`,
                  sectionId: "fixtures",
              },
              {
                  label: "Results",
                  href: `${basePath}#results`,
                  sectionId: "results",
              },
              {
                  label: "Teams",
                  href: `${basePath}#teams`,
                  sectionId: "teams",
              },
              {
                  label: "Statistics",
                  href: `${basePath}#statistics`,
                  sectionId: "statistics",
              },
              {
                  label: "Media",
                  href: `${basePath}#media`,
                  sectionId: "media",
              },
              {
                  label: isBhmff
                      ? "Black History"
                      : "News",
                  href: `${basePath}#history`,
                  sectionId: "history",
              },
              {
                  label: "Sponsors",
                  href: `${basePath}#sponsors`,
                  sectionId: "sponsors",
              },
              {
                  label: "Admin Portal",
                  href: "/admin",
                  sectionId: "",
              },
          ];

    const commonPageProps = {
        backgroundColour:
        theme.backgroundColour,
        surfaceColour:
        theme.surfaceColour,
        textColour:
        theme.textColour,
        accentColour:
        theme.accentColour,
        accentTextColour:
        theme.accentTextColour,
        basePath,
    };

    function renderClubHome(
        teamId: string | null = null,
        squadOnly = false,
    ) {
        return (
            <ClubPublicHomePage
                organisationName={
                    resolvedOrganisation.name
                }
                organisationLogoUrl={
                    resolvedOrganisation.logo_url
                }
                selectedTeamId={
                    teamId
                }
                squadOnly={squadOnly}
                articles={
                    resolvedPublicData.articles
                }
                sponsors={
                    resolvedPublicData.sponsors
                }
                media={
                    resolvedPublicData.media
                }
                {...commonPageProps}
            />
        );
    }

    function renderCurrentPage() {
        const mediaPrefix = `${basePath}/media/`;
        if (location.pathname.startsWith(mediaPrefix)) {
            let key = ''; try { key = decodeURIComponent(location.pathname.slice(mediaPrefix.length).replace(/\/$/, '')); } catch { /* unavailable */ }
            return <PublicMediaItemPage item={resolvedPublicData.media.find(item => item.id === key || item.slug === key)} basePath={basePath} />;
        }
        const articlePrefix = `${basePath}/articles/`;
        if (location.pathname.startsWith(articlePrefix)) {
            let articleKey = '';
            try { articleKey = decodeURIComponent(location.pathname.slice(articlePrefix.length).replace(/\/$/, '')); } catch { /* Show unavailable article for malformed URLs. */ }
            return <PublicArticlePage articleKey={articleKey} basePath={basePath} />;
        }
        if (isClub && resolvedOrganisation.id === ACADEMY_PILOT_ORG && location.pathname === basePath + '/competitions') {
            return <PublicCompetitionsPage organisationId={resolvedOrganisation.id} organisationName={resolvedOrganisation.name}
                surfaceColour={theme.surfaceColour} textColour={theme.textColour} accentColour={theme.accentColour} basePath={basePath} />;
        }
        if (isClub) {
            const squadPage =
                location.pathname === `${basePath}/squad` ||
                location.pathname === `${basePath}/squad/` ||
                Boolean(selectedClubTeamId &&
                    /^\/squad\/?$/.test(location.pathname.slice(
                        `${basePath}/teams/${encodeURIComponent(selectedClubTeamId)}`.length
                    )));
            if (
                squadPage ||
                selectedClubTeamId ||
                location.pathname ===
                    `${basePath}/teams` ||
                location.pathname ===
                    `${basePath}/teams/`
            ) {
                return renderClubHome(
                    selectedClubTeamId,
                    squadPage,
                );
            }

            return renderClubHome();
        }

        switch (
            location.pathname
        ) {
            case basePath:
            case `${basePath}/`:
            case "/":
                return (
                    <PublicHomePage
                        organisationName={
                            resolvedOrganisation.name
                        }
                        competitions={
                            resolvedPublicData.competitions
                        }
                        articles={
                            resolvedPublicData.articles
                        }
                        sponsors={
                            resolvedPublicData.sponsors
                        }
                        media={
                            resolvedPublicData.media
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/competitions`:
                return (
                    <PublicCompetitionsPage
                        organisationId={
                            resolvedOrganisation.id
                        }
                        organisationName={
                            resolvedOrganisation.name
                        }
                        surfaceColour={
                            theme.surfaceColour
                        }
                        textColour={
                            theme.textColour
                        }
                        accentColour={
                            theme.accentColour
                        }
                        basePath={
                            basePath
                        }
                    />
                );

            case `${basePath}/rules`:
                return (
                    <PublicRulesPage
                        organisationId={
                            resolvedOrganisation.id
                        }
                        organisationName={
                            resolvedOrganisation.name
                        }
                        competitions={
                            resolvedPublicData.competitions
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/fixtures`:
                return (
                    <PublicFixturesPage
                        organisationId={
                            resolvedOrganisation.id
                        }
                        organisationName={
                            resolvedOrganisation.name
                        }
                        competitions={
                            resolvedPublicData.competitions
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/results`:
                return (
                    <PublicResultsPage
                        organisationId={
                            resolvedOrganisation.id
                        }
                        organisationName={
                            resolvedOrganisation.name
                        }
                        competitions={
                            resolvedPublicData.competitions
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/tables`:
                if (isBhmff) return <main className="container" style={{ paddingTop: '2rem', paddingBottom: '2rem' }}>
                    <h1>Group standings</h1>
                    <p>Calculated from published group-stage results. Updates every 15 seconds.</p>
                    {resolvedPublicData.competitions.map(competition => <section key={competition.id}>
                        <h2>{competition.name}</h2>
                        <PublicGroupStandings competitionId={competition.id} />
                    </section>)}
                </main>;
                return (
                    <PublicTablesPage
                        organisationId={
                            resolvedOrganisation.id
                        }
                        organisationName={
                            resolvedOrganisation.name
                        }
                        competitions={
                            resolvedPublicData.competitions
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/teams`:
                return (
                    <PublicTeamsPage
                        organisationId={
                            resolvedOrganisation.id
                        }
                        organisationName={
                            resolvedOrganisation.name
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/news`:
                return (
                    <PublicNewsPage
                        organisationName={
                            resolvedOrganisation.name
                        }
                        articles={
                            resolvedPublicData.articles
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/media`:
                return (
                    <PublicMediaPage
                        organisationName={
                            resolvedOrganisation.name
                        }
                        media={
                            resolvedPublicData.media
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/sponsors`:
                return (
                    <PublicSponsorsPage
                        organisationName={
                            resolvedOrganisation.name
                        }
                        sponsors={
                            resolvedPublicData.sponsors
                        }
                        {...commonPageProps}
                    />
                );

            case `${basePath}/contact`:
                return (
                    <PublicContactPage
                        organisationId={
                            resolvedOrganisation.id
                        }
                        organisationName={
                            resolvedOrganisation.name
                        }
                        competitions={
                            resolvedPublicData.competitions
                        }
                        {...commonPageProps}
                    />
                );

            default:
                return (
                    <PublicHomePage
                        organisationName={
                            resolvedOrganisation.name
                        }
                        competitions={
                            resolvedPublicData.competitions
                        }
                        articles={
                            resolvedPublicData.articles
                        }
                        sponsors={
                            resolvedPublicData.sponsors
                        }
                        media={
                            resolvedPublicData.media
                        }
                        {...commonPageProps}
                    />
                );
        }
    }

    return (
        <PublicOrganisationProvider
            organisation={
                resolvedOrganisation
            }
            basePath={
                basePath
            }
            publicData={
                resolvedPublicData
            }
        >
            <main
                id="top"
                className={`min-h-screen${isBhmff ? " bhmffPublicSite" : ""}`}
                style={{
                    background:
                    theme.backgroundColour,
                    color:
                    theme.textColour,
                }}
            >
                <header
                    className="sticky top-0 z-20 border-b backdrop-blur-xl"
                    style={{
                        background:
                            `${theme.backgroundColour}f2`,
                        borderColor:
                            `${theme.accentColour}30`,
                    }}
                >
                    <div className="mx-auto flex min-h-[76px] w-full max-w-[1240px] px-4 flex-wrap items-center justify-between gap-3 py-3">
                        <div className="flex min-w-0 flex-1 items-center gap-3 xl:flex-none">
                            <a
                                href={
                                    basePath || "/"
                                }
                                className="flex shrink-0 items-center no-underline"
                                style={{
                                    color:
                                    theme.textColour,
                                }}
                            >
                                {resolvedOrganisation.logo_url ? (
                                    <img
                                        src={
                                            resolvedOrganisation.logo_url
                                        }
                                        alt={`${resolvedOrganisation.name} logo`}
                                        className="h-12 w-12 rounded-xl object-contain"
                                    />
                                ) : (
                                    <div
                                        className="grid h-12 w-12 place-items-center rounded-xl font-black"
                                        style={{
                                            background:
                                            theme.accentColour,
                                            color:
                                            theme.accentTextColour,
                                        }}
                                    >
                                        {resolvedOrganisation.name
                                            .charAt(0)
                                            .toUpperCase()}
                                    </div>
                                )}
                            </a>

                            <div className="min-w-0">
                                <a
                                    href={
                                        basePath || "/"
                                    }
                                    className="block truncate text-base font-black no-underline"
                                    style={{
                                        color:
                                        theme.textColour,
                                    }}
                                >
                                    {resolvedOrganisation.name}
                                </a>

                                <a
                                    href="https://tournamenthq.co.uk"
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label="Visit TournamentHQ"
                                    className="mt-1 hidden w-fit items-center gap-2 text-xs font-semibold no-underline opacity-60 transition hover:opacity-100 sm:flex"
                                    style={{
                                        color:
                                        theme.textColour,
                                    }}
                                >
                                    <span>Powered By</span>
                                    <img
                                        src="/assets/tournamenthq-logo.png"
                                        alt="TournamentHQ"
                                        className="block object-contain"
                                        style={{
                                            width: "110px",
                                            maxWidth: "110px",
                                            height: "auto",
                                            maxHeight: "30px",
                                            flexShrink: 0,
                                        }}
                                    />
                                </a>
                            </div>
                        </div>

                        {(isClub || isBhmff) && (
                            <button
                                type="button"
                                className="ml-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border xl:hidden"
                                style={{ borderColor: `${theme.accentColour}50` }}
                                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                                aria-expanded={mobileMenuOpen}
                                aria-controls="public-site-navigation"
                                onClick={() => setMobileMenuOpen(open => !open)}
                            >
                                {mobileMenuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
                            </button>
                        )}
                        <nav
                            id="public-site-navigation"
                            aria-label="Public site navigation"
                            className={isClub || isBhmff
                                ? `${mobileMenuOpen ? "grid" : "hidden"} max-h-[calc(100dvh-95px)] w-full grid-cols-1 gap-2 min-[360px]:grid-cols-2 overflow-y-auto pb-3 sm:grid-cols-3 xl:flex xl:w-auto xl:flex-wrap xl:items-center xl:justify-end xl:gap-1 xl:overflow-visible xl:pb-0`
                                : "flex flex-wrap items-center justify-end gap-1"}
                        >
                            {navigationItems.map(
                                ({
                                     label,
                                     href,
                                     sectionId,
                                 }) => {
                                    const targetPath =
                                        href.split("#")[0] ||
                                        basePath ||
                                        "/";

                                    const currentPageMatches =
                                        location.pathname ===
                                            targetPath ||
                                        (targetPath !== "/" &&
                                            location.pathname ===
                                                `${targetPath}/`);

                                    const active =
                                        label === "Home"
                                            ? currentPageMatches &&
                                              !location.hash
                                            : sectionId
                                              ? currentPageMatches &&
                                                location.hash ===
                                                    `#${sectionId}`
                                              : currentPageMatches;

                                    return (
                                        <a
                                            key={
                                                label
                                            }
                                            href={
                                                href
                                            }
                                            aria-current={
                                                active
                                                    ? "page"
                                                    : undefined
                                            }
                                            onClick={(
                                                event,
                                            ) => {
                                                setMobileMenuOpen(false);
                                                if (
                                                    !sectionId ||
                                                    !currentPageMatches
                                                ) {
                                                    return;
                                                }

                                                const section =
                                                    document.getElementById(
                                                        sectionId,
                                                    );

                                                if (!section) {
                                                    return;
                                                }

                                                event.preventDefault();

                                                window.history.pushState(
                                                    null,
                                                    "",
                                                    href,
                                                );

                                                const headerOffset =
                                                    96;

                                                const sectionTop =
                                                    section.getBoundingClientRect()
                                                        .top +
                                                    window.scrollY -
                                                    headerOffset;

                                                window.scrollTo({
                                                    top: sectionTop,
                                                    behavior:
                                                        "smooth",
                                                });
                                            }}
                                            className="inline-flex min-h-10 items-center rounded-full px-3 py-2 text-sm font-bold no-underline transition"
                                            style={{
                                                color:
                                                    active
                                                        ? theme.accentTextColour
                                                        : theme.textColour,
                                                background:
                                                    active
                                                        ? theme.accentColour
                                                        : "transparent",
                                                opacity:
                                                    active
                                                        ? 1
                                                        : 0.82,
                                            }}
                                        >
                                            {
                                                label
                                            }
                                        </a>
                                    );
                                },
                            )}
                        </nav>
                    </div>
                </header>

                {renderCurrentPage()}
                <PublicVisitorCounter organisationId={resolvedOrganisation.id} path={location.pathname.slice(basePath.length) || '/'} navigationKey={location.key} showCount={location.pathname === (basePath || '/') || location.pathname === `${basePath}/`} />

                <footer
                    className="border-t"
                    style={{
                        borderColor:
                            `${theme.accentColour}20`,
                        background:
                        theme.surfaceColour,
                    }}
                >
                    <div className="mx-auto flex min-h-[150px] w-full max-w-[1240px] px-4 flex-wrap items-center justify-between gap-6 py-8">
                        <div>
                            <strong>
                                {
                                    resolvedOrganisation.name
                                }
                            </strong>

                            <p className="mt-2 opacity-60">
                                {isClub
                                    ? "Official club website"
                                    : "Official competition website"}
                            </p>
                        </div>

                        <div className="flex flex-wrap gap-4 text-sm">
                            <a href="https://tournamenthq.co.uk/privacy-policy" target="_blank" rel="noreferrer" className="underline">Privacy Policy</a>
                            <a href="https://tournamenthq.co.uk/data-deletion" target="_blank" rel="noreferrer" className="underline">Data Deletion</a>
                        </div>
                        <a
                            href="https://tournamenthq.co.uk"
                            target="_blank"
                            rel="noreferrer"
                            aria-label="Visit TournamentHQ"
                            className="inline-flex flex-col items-end gap-2 no-underline"
                            style={{
                                color:
                                theme.textColour,
                            }}
                        >
                            <span className="text-xs font-bold uppercase tracking-wider opacity-60">
                                Powered by
                            </span>

                            <img
                                src="/assets/tournamenthq-logo.png"
                                alt="TournamentHQ"
                                className="block object-contain"
                                style={{
                                    width: "120px",
                                    maxWidth: "120px",
                                    height: "auto",
                                    maxHeight: "36px",
                                    flexShrink: 0,
                                }}
                            />
                        </a>
                    </div>
                </footer>
            </main>
        </PublicOrganisationProvider>
    );
}
