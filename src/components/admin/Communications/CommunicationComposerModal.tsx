import { FinanceComposerPreview, type FinancePreviewProps } from './FinanceComposerPreview'
import { ConfirmDialog } from '../../common/ConfirmDialog'
import type { RegistrationCommunication } from '../Registrations/registrationCommunication'
import { InternationalTelephoneInput } from '../../common/InternationalTelephoneInput'
import { parseTelephone } from '../../../lib/telephone'
import { supabase } from '../../../lib/supabaseClient'
import { registrationCorrectionMessage, registrationCorrectionTemplate, registrationInvitationMessage, registrationInvitationTemplate } from '../../../../supabase/functions/_shared/registrationInvitation'
import {
    type ReactNode,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react'
import {
    Mail,
    MessageCircle,
    MessagesSquare,
    Send,
    Smartphone,
    X,
} from 'lucide-react'

import { whatsAppConnectionService, whatsAppTemplateFields, previewWhatsAppTemplate, type WhatsAppTemplate } from '../../../services/whatsAppConnectionService'
import { loadWhatsAppFixtures, fixtureUpdateTemplate, fixtureParameters, type WhatsAppFixture } from '../../../services/whatsAppFixtureService'
import { communicationsService } from '../../../services/communicationsService'
import type {
    CommunicationChannel,
    CommunicationProviderStatus,
    CommunicationRecipientDraft,
    CommunicationTemplate,
    SendCommunicationResult,
} from '../../../types/communicationTypes'

export type CommunicationComposerModalProps = {
    open: boolean
    organisationId: string
    competitionId?: string
    organisationName: string
    recipients: CommunicationRecipientDraft[]
    defaultTemplateCode?: string | null
    sourceType?: string | null
    sourceId?: string | null
    title?: string
    registrationDraft?: RegistrationCommunication
    inline?: boolean
    recipientControls?: ReactNode
    initialMessageBody?: string
    fixedChannel?: CommunicationChannel
    initialWhatsAppSenderModel?: 'dedicated' | 'managed_shared'
    onClose: () => void
    onSent?: (result: SendCommunicationResult) => void
}

const channelOrder: readonly CommunicationChannel[] = [
    'email',
    'whatsapp',
    'sms',
]

const channelMeta: Record<
    CommunicationChannel,
    {
        label: string
        icon: typeof Mail
        contactLabel: string
    }
> = {
    email: {
        label: 'Email',
        icon: Mail,
        contactLabel: 'email address',
    },
    whatsapp: {
        label: 'WhatsApp',
        icon: MessageCircle,
        contactLabel: 'mobile number',
    },
    sms: {
        label: 'SMS',
        icon: Smartphone,
        contactLabel: 'mobile number',
    },
}

function renderTemplate(
    template: string | null,
    variables: Record<string, string>,
): string {
    if (!template) return ''

    return template.replace(
        /{{\s*([a-zA-Z0-9_]+)\s*}}/g,
        (_match, key: string) =>
            variables[key] ?? '',
    )
}

function firstName(value: string): string {
    return value.trim().split(/\s+/)[0] ?? value.trim()
}

function variableStrings(
    recipient: CommunicationRecipientDraft,
    organisationName: string,
    messageBody: string,
): Record<string, string> {
    const extra = Object.fromEntries(
        Object.entries(recipient.variables ?? {}).map(
            ([key, value]) => [
                key,
                value === null || value === undefined
                    ? ''
                    : String(value),
            ],
        ),
    )

    return {
        organisation_name: organisationName,
        recipient_name: recipient.recipientName,
        recipient_first_name:
            firstName(recipient.recipientName),
        message_body: messageBody,
        ...extra,
    }
}

function recipientHasChannel(
    channel: CommunicationChannel,
    recipient: CommunicationRecipientDraft,
): boolean {
    if (channel === 'email') {
        return Boolean(recipient.email?.trim())
    }

    if (channel === 'whatsapp') {
        return Boolean(
            recipient.whatsappPhone?.trim() ||
            recipient.phone?.trim(),
        )
    }

    return Boolean(recipient.phone?.trim())
}

function coverageCount(
    channel: CommunicationChannel,
    recipients: CommunicationRecipientDraft[],
): number {
    return recipients.filter((recipient) =>
        recipientHasChannel(channel, recipient),
    ).length
}

function isSelectableProvider(
    provider: CommunicationProviderStatus | undefined,
): boolean {
    return Boolean(
        provider?.configured &&
        provider.provider !== 'unconfigured' &&
        (provider.dryRun || provider.provider !== 'mock'),
    )
}

function templateDisplayName(
    template: CommunicationTemplate,
): string {
    if (template.code === 'general_operational_message') {
        return 'General message'
    }

    return template.name
}

export function CommunicationComposerModal(props: CommunicationComposerModalProps | FinancePreviewProps) {
    if ('mode' in props) return <FinanceComposerPreview key={[props.organisationId,props.chargeId,props.issueId].join('/')} {...props}/>
    return <DeliveryComposer {...props}/>
}

function DeliveryComposer({
    open,
    organisationId,
    competitionId,
    organisationName,
    recipients: suppliedRecipients,
    registrationDraft,
    inline = false,
    recipientControls,
    defaultTemplateCode = null,
    sourceType = null,
    sourceId = null,
    title = 'Send message',
    initialMessageBody = '',
    fixedChannel,
    initialWhatsAppSenderModel = 'dedicated',
    onClose,
    onSent,
}: CommunicationComposerModalProps) {
    const [templates, setTemplates] =
        useState<CommunicationTemplate[]>([])
    const [providers, setProviders] =
        useState<CommunicationProviderStatus[]>([])
    const [templateCode, setTemplateCode] =
        useState(defaultTemplateCode ?? '')
    const [messageBody, setMessageBody] =
        useState(initialMessageBody)
    const invitation = useMemo(() => registrationDraft
        ? registrationDraft.correction ? registrationCorrectionMessage(registrationDraft)
            : registrationInvitationMessage({ ...registrationDraft, individual: Boolean(registrationDraft.recipient) })
        : null, [registrationDraft])
    const [recipientAddress, setRecipientAddress] = useState((fixedChannel === 'whatsapp' ? registrationDraft?.correction?.whatsapp : registrationDraft?.recipient) ?? '')
    const [registrationConsent, setRegistrationConsent] = useState(false)
    const [discard, setDiscard] = useState(false)
    const [emailSubject, setEmailSubject] = useState(invitation?.subject ?? '')
    const registrationPhone = parseTelephone(recipientAddress)?.number
    const registrationEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipientAddress.trim()) ? recipientAddress.trim() : null
    const recipients = registrationDraft ? [{
        recipientName: 'Parent or player',
        email: fixedChannel === 'email' ? registrationEmail : null,
        phone: fixedChannel === 'whatsapp' ? registrationPhone : null,
        whatsappPhone: fixedChannel === 'whatsapp' ? registrationPhone : null,
    }] : suppliedRecipients
    const [selectedChannel, setSelectedChannel] =
        useState<CommunicationChannel | null>(null)
    const [loading, setLoading] = useState(false)
    const [sending, setSending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [success, setSuccess] = useState<string | null>(null)
    const [whatsAppFixtures, setWhatsAppFixtures] = useState<WhatsAppFixture[]>([])
    const [whatsAppFixtureId, setWhatsAppFixtureId] = useState('')
    const [whatsAppTemplates, setWhatsAppTemplates] = useState<WhatsAppTemplate[]>([])
    const [whatsAppTemplateKey, setWhatsAppTemplateKey] = useState('')
    const [whatsAppParameters, setWhatsAppParameters] = useState<Record<string, string>>({})
    const [whatsAppConsent, setWhatsAppConsent] = useState(false)
    const [whatsAppLoading, setWhatsAppLoading] = useState(false)
    const [senderModel, setSenderModel] = useState(initialWhatsAppSenderModel)
    const sharedOperation = useRef<string | null>(null)
    const pilot = providers.find(item => item.channel === 'whatsapp')?.academyPilot
    const sharedAvailable = (!pilot || suppliedRecipients[0]?.contactId === pilot.contactId) && !registrationDraft && !competitionId && (!sourceType || ['manual_message','general_operational_message'].includes(sourceType)) &&
        suppliedRecipients.length === 1 && Boolean(suppliedRecipients[0].contactId) &&
        providers.some(item => item.channel === 'whatsapp' && item.sharedAvailable)
    const sharedRequested = selectedChannel === 'whatsapp' && senderModel === 'managed_shared'
    const usesSharedWhatsApp = sharedRequested && sharedAvailable
    const selectedWhatsAppTemplate = whatsAppTemplates.find((item) => `${item.name}|${item.language}` === whatsAppTemplateKey) ?? null
    const expectedRegistrationTemplate = registrationDraft?.correction ? registrationCorrectionTemplate : registrationInvitationTemplate
    const usesClubWhatsApp = selectedChannel === 'whatsapp' && (sharedRequested ? usesSharedWhatsApp :
        providers.some((item) => item.channel === 'whatsapp' && item.provider === 'meta'))
    const sharedFixture = usesSharedWhatsApp && selectedWhatsAppTemplate?.name === 'fixture_update'
    const clubFixtureReview = usesClubWhatsApp && !competitionId && !registrationDraft &&
        selectedWhatsAppTemplate?.name === 'fixture_update'
    const fixtureContact = suppliedRecipients[0]?.contactId
    const fixturePlayer = suppliedRecipients[0]?.playerId ?? null
    const fixturePhone = parseTelephone(suppliedRecipients[0]?.whatsappPhone ?? suppliedRecipients[0]?.phone ?? '')?.number
    const fixtureReviewKey = clubFixtureReview && suppliedRecipients.length === 1 && whatsAppFixtureId && fixtureContact && fixturePhone
        ? JSON.stringify([organisationId, whatsAppFixtureId, fixtureContact, fixturePlayer, fixturePhone, usesSharedWhatsApp]) : ''
    const [fixtureReview, setFixtureReview] = useState<{ key: string; eligible: boolean } | null>(null)
    const fixtureEligible = Boolean(fixtureReviewKey && fixtureReview?.key === fixtureReviewKey && fixtureReview.eligible)
    const managedReviewIncomplete = usesSharedWhatsApp && (
        (pilot && (whatsAppFixtureId !== pilot.fixtureId || !sharedFixture || Date.parse(pilot.expiresAt) <= Date.now())) || whatsAppLoading || !selectedWhatsAppTemplate || !whatsAppConsent ||
        (sharedFixture && !fixtureEligible) ||
        whatsAppTemplateFields(selectedWhatsAppTemplate).some(field => !whatsAppParameters[field]?.trim()))

    useEffect(() => {
        if (!open || !fixtureReviewKey) return
        let active = true
        setFixtureReview(null)
        void supabase.rpc('review_adult_operational_fixture', {
            p_org: organisationId, p_fixture: whatsAppFixtureId, p_contact: fixtureContact,
            p_player: fixturePlayer, p_destination: fixturePhone, p_shared: usesSharedWhatsApp,
        }).then(({ data, error }) => {
            if (active) setFixtureReview({ key: fixtureReviewKey, eligible: !error && data === true })
        })
        return () => { active = false }
    }, [open, fixtureReviewKey, organisationId, whatsAppFixtureId, fixtureContact, fixturePlayer, fixturePhone, usesSharedWhatsApp])

    useEffect(() => {
        if (!open || !sharedFixture) return
        let active=true
        void loadWhatsAppFixtures(organisationId,undefined,true).then(items=>{
            if (active) setWhatsAppFixtures(items)
        }).catch(()=>{
            if (active) setError('Unable to load published club fixtures.')
        })
        return ()=>{ active=false }
    },[open,organisationId,sharedFixture])

    useEffect(() => {
        setSenderModel(initialWhatsAppSenderModel)
        sharedOperation.current = null
    }, [open, organisationId, competitionId, initialWhatsAppSenderModel])

    useEffect(() => {
        if (!open || !usesClubWhatsApp) return
        let active = true
        setWhatsAppLoading(true)
        setWhatsAppTemplates([])
        setWhatsAppTemplateKey('')
        setWhatsAppParameters({})
        setWhatsAppConsent(false)
        setWhatsAppFixtures([])
        setWhatsAppFixtureId('')
        void Promise.all([
            whatsAppConnectionService.templates(organisationId, competitionId, usesSharedWhatsApp ? 'managed_shared' : undefined),
            registrationDraft || usesSharedWhatsApp ? Promise.resolve([]) : loadWhatsAppFixtures(organisationId, competitionId),
        ]).then(([items, fixtures]) => {
            if (active) {
                setWhatsAppTemplates(items)
                const template = registrationDraft ? items.find(item =>
                    item.name === expectedRegistrationTemplate.name && item.language === expectedRegistrationTemplate.language &&
                    item.category === 'UTILITY' && item.components.filter(part => part.type.toUpperCase() === 'BODY').length === 1 &&
                    item.components.find(part => part.type.toUpperCase() === 'BODY')?.text === expectedRegistrationTemplate.components[0].text)
                    : usesSharedWhatsApp ? null : fixtureUpdateTemplate(items)
                if (template && invitation && registrationDraft) setWhatsAppParameters({
                    ...invitation.whatsappParameters, 'body:3': registrationDraft.team + ' (' + registrationDraft.season + ')',
                })
                setWhatsAppTemplateKey(template ? `${template.name}|${template.language}` : '')
                setWhatsAppFixtures(fixtures)
            }
        }).catch((caught) => {
            if (active) setError(caught instanceof Error ? caught.message : 'Unable to load approved WhatsApp templates.')
        }).finally(() => { if (active) setWhatsAppLoading(false) })
        return () => { active = false }
    }, [open, organisationId, competitionId, usesClubWhatsApp, usesSharedWhatsApp, registrationDraft, invitation, expectedRegistrationTemplate])

    useEffect(() => {
        if (!open) return
        let active = true

        setTemplateCode(defaultTemplateCode ?? '')
        setMessageBody(invitation?.text ?? initialMessageBody)
        setSelectedChannel(fixedChannel ?? null)
        setEmailSubject(invitation?.subject ?? '')
        setError(null)
        setSuccess(null)
        setLoading(true)

        void Promise.allSettled([
            communicationsService.getTemplates(
                organisationId,
            ),
            communicationsService.getProviderStatus(
                organisationId,
                competitionId,
            ),
        ]).then(([templateResult, providerResult]) => {
            if (!active) return
            if (templateResult.status === 'fulfilled') {
                setTemplates(templateResult.value)
            } else {
                setTemplates([])
            }

            if (providerResult.status === 'fulfilled') {
                setProviders(providerResult.value)
            } else {
                setProviders([])
                setError(providerResult.reason instanceof Error ? providerResult.reason.message : 'Unable to check delivery channels. Refresh Communications and try again.')
            }
        }).finally(() => {
            if (active) setLoading(false)
        })
        return () => { active = false }
    }, [
        defaultTemplateCode,
        initialMessageBody,
        invitation,
        fixedChannel,
        open,
        organisationId,
        competitionId,
    ])

    const selectedTemplate = useMemo(
        () => templates.find(
            (template) => template.code === templateCode,
        ) ?? null,
        [templateCode, templates],
    )

    const isGeneralMessage = Boolean(registrationDraft) ||
        defaultTemplateCode === 'general_operational_message' ||
        templateCode === 'general_operational_message'

    const previewVariables = useMemo(
        () => recipients.length > 0
            ? variableStrings(
                recipients[0],
                organisationName,
                messageBody || 'Your message will appear here.',
            )
            : {
                organisation_name: organisationName,
                recipient_name: 'Recipient',
                recipient_first_name: 'Recipient',
                message_body:
                    messageBody || 'Your message will appear here.',
            },
        [messageBody, organisationName, recipients],
    )

    const previewSubject = fixedChannel === 'email' && emailSubject.trim() ? emailSubject.trim() : usesClubWhatsApp ? null : renderTemplate(
        selectedTemplate?.subjectTemplate ?? null,
        previewVariables,
    )

    const previewBody = usesClubWhatsApp
        ? selectedWhatsAppTemplate ? previewWhatsAppTemplate(selectedWhatsAppTemplate, whatsAppParameters) : registrationDraft ? messageBody.trim() : usesSharedWhatsApp ? 'Choose an approved template to preview.' : 'Select a fixture to preview its update.'
        : selectedTemplate
        ? renderTemplate(
            selectedTemplate.bodyTemplate,
            previewVariables,
        )
        : messageBody.trim()

    function providerFor(
        channel: CommunicationChannel,
    ): CommunicationProviderStatus | undefined {
        const provider = providers.find(
            (provider) => provider.channel === channel,
        )
        if (channel === 'whatsapp' && usesSharedWhatsApp && provider) {
            return { ...provider, dryRun:pilot ? false : provider.dryRun, provider:'meta', configured:true, activationRequired:false, detail:'TournamentHQ-managed shared sender' }
        }
        return provider
    }

    function channelIsSelectable(
        channel: CommunicationChannel,
    ): boolean {
        const covered = coverageCount(
            channel,
            recipients,
        )

        if (channel === 'sms' || covered === 0) return false
        if (channel === 'whatsapp' && sharedAvailable) return true

        const provider = providerFor(channel)

        // Email is already the proven live TournamentHQ channel. If the
        // status lookup is temporarily unavailable, keep Email usable but
        // do not expose SMS/WhatsApp until their provider is configured.
        if (!provider) return channel === 'email'

        return isSelectableProvider(provider)
    }

    function channelStatusText(
        channel: CommunicationChannel,
    ): string {
        const covered = coverageCount(
            channel,
            recipients,
        )
        const provider = providerFor(channel)
        const meta = channelMeta[channel]
        if (channel === 'sms') return 'Currently unavailable'

        if (covered === 0) {
            return recipients.length === 1
                ? `No ${meta.contactLabel}`
                : `0/${recipients.length} players`
        }

        if (!provider && channel !== 'email') {
            return 'Not available yet'
        }

        if (provider && !isSelectableProvider(provider)) {
            return provider.detail || 'Not available yet'
        }

        if (provider?.dryRun) return `Delivery paused · ${covered}/${recipients.length} recipients`

        if (recipients.length === 1) {
            return `${meta.contactLabel} available`
        }

        return `${covered}/${recipients.length} players`
    }

    const selectedCoverage = selectedChannel
        ? coverageCount(selectedChannel, recipients)
        : 0

    const registrationProvider = registrationDraft ? providerFor(registrationDraft.channel) : undefined
    const registrationProblem = !registrationDraft ? null
        : loading ? 'Checking invitation delivery availability.'
        : !registrationProvider?.configured || registrationProvider.dryRun || registrationProvider.activationRequired ||
            (registrationDraft.channel === 'whatsapp' && registrationProvider.provider !== 'meta') ||
            (registrationDraft.channel === 'email' && registrationProvider.provider !== 'resend')
            ? 'Live ' + (registrationDraft.channel === 'email' ? 'Email' : 'WhatsApp') + ' delivery is unavailable for this club.'
        : registrationProvider.registrationInvitationsEnabled !== true
            ? 'Registration invitation sending is disabled for this release. You can still copy the link.'
        : registrationDraft.channel === 'email' && !registrationEmail ? 'Enter a valid recipient email.'
        : registrationDraft.channel === 'whatsapp' && !registrationPhone ? 'Enter a valid recipient mobile number.'
        : !registrationConsent ? 'Confirm that the recipient agreed to receive this invitation.'
        : registrationDraft.channel === 'email' && !emailSubject.trim() ? 'Enter an email subject.'
        : registrationDraft.channel === 'email' && !messageBody.includes(registrationDraft.url) ? 'Keep the secure registration link in the message.'
        : registrationDraft.channel === 'whatsapp' && (whatsAppLoading || !selectedWhatsAppTemplate)
            ? 'The approved registration invitation template is unavailable for this club.' : null

    async function send(): Promise<void> {
        if (sharedRequested && !sharedAvailable) {
            setError('The reviewed shared sender is unavailable.')
            return
        }
        if (registrationProblem) {
            setError(registrationProblem)
            return
        }
        if (recipients.length === 0) {
            setError('Add at least one recipient.')
            return
        }

        if (!selectedChannel) {
            setError('Choose how you want to send the message.')
            return
        }

        if (selectedCoverage === 0) {
            setError(
                `None of the selected recipients has the contact details required for ${channelMeta[selectedChannel].label}.`,
            )
            return
        }

        const selectedProvider = providerFor(selectedChannel)
        if (
            selectedProvider &&
            !isSelectableProvider(selectedProvider)
        ) {
            setError(
                `${channelMeta[selectedChannel].label} is not available yet. Choose another method.`,
            )
            return
        }

        if (!usesClubWhatsApp && isGeneralMessage && !messageBody.trim()) {
            setError('Enter the message you want to send.')
            return
        }

        if (
            !isGeneralMessage &&
            templateCode &&
            !selectedTemplate
        ) {
            setError('The selected message template is unavailable.')
            return
        }

        if (usesClubWhatsApp) {
            if (!selectedWhatsAppTemplate || whatsAppLoading) { setError('Choose an available WhatsApp template.'); return }
            if (!(registrationDraft ? registrationConsent : whatsAppConsent)) { setError('Confirm that recipients have agreed to receive WhatsApp service messages.'); return }
            if (whatsAppTemplateFields(selectedWhatsAppTemplate).some((field) => !whatsAppParameters[field]?.trim())) {
                setError(usesSharedWhatsApp ? 'Complete the template fields before sending.'
                    : 'This fixture needs both team names, a date, kickoff time and venue. Update its details in Fixtures, then reopen this message.'); return
            }
        }
        setSending(true)
        setError(null)
        setSuccess(null)

        try {
            if (usesSharedWhatsApp && pilot && (pilot.fixtureId !== whatsAppFixtureId || Date.parse(pilot.expiresAt) <= Date.now())) {
                setError('The Academy pilot is unavailable. Refresh before continuing.')
                return
            }
            if (usesSharedWhatsApp && !sharedOperation.current) sharedOperation.current = pilot?.operationId ?? crypto.randomUUID()
            const result = await communicationsService.send({
                organisationId,
                competitionId,
                ...((competitionId && usesClubWhatsApp) || clubFixtureReview ? { fixtureId: whatsAppFixtureId } : {}),
                templateCode:
                    selectedTemplate?.code ?? null,
                messageClass: 'service',
                sourceType,
                ...(registrationDraft ? { registrationUrl: registrationDraft.url, registrationConsentConfirmed: registrationConsent, registrationLinkId: registrationDraft.linkId } : {}),
                sourceId,
                routingMode: 'explicit',
                channels: [selectedChannel],
                ...(usesSharedWhatsApp && sharedOperation.current ? { whatsappSenderModel:'managed_shared', whatsappOperationId:sharedOperation.current } : {}),
                ...(usesClubWhatsApp && selectedWhatsAppTemplate ? { whatsappConsentConfirmed: registrationDraft ? registrationConsent : whatsAppConsent, whatsappTemplate: { name: selectedWhatsAppTemplate.name, language: selectedWhatsAppTemplate.language, parameters: whatsAppParameters } } : {}),
                recipients: recipients.map((recipient) => ({
                    ...recipient,
                    variables: {
                        ...(recipient.variables ?? {}),
                        ...(!registrationDraft && isGeneralMessage
                            ? { message_body: messageBody.trim() }
                            : {}),
                    },
                })),
                ...(fixedChannel === 'email' && emailSubject.trim() ? { subject: emailSubject.trim() } : {}),
                body: usesSharedWhatsApp ? previewBody :
                    (registrationDraft || competitionId || !selectedTemplate) && isGeneralMessage
                        ? messageBody.trim()
                        : null,
            })

            const unsuccessful =
                result.skipped + result.failed

            if (result.accepted === 0) {
                setError('No message was accepted for delivery. Check Message history for the recorded delivery status.')
                return
            }

            setSuccess(
                providerFor(selectedChannel)?.dryRun
                    ? `Workflow checked: ${result.accepted} accepted, ${result.skipped} skipped, ${result.failed} failed. No message was delivered. Check the test entry in Message history.`
                    : unsuccessful > 0
                    ? `${result.accepted} message${result.accepted === 1 ? '' : 's'} submitted by ${channelMeta[selectedChannel].label}. ${unsuccessful} recipient${unsuccessful === 1 ? '' : 's'} could not be sent. Delivery status will update in Message history.`
                    : `${result.accepted} message${result.accepted === 1 ? '' : 's'} submitted by ${channelMeta[selectedChannel].label}. Delivery status will update in Message history.`,
            )

            onSent?.(result)
        } catch (caughtError) {
            setError(
                caughtError instanceof Error
                    ? caughtError.message
                    : 'Unable to send the message.',
            )
        } finally {
            setSending(false)
        }
    }

    function closeComposer() {
        const initialRecipient=(fixedChannel==='whatsapp'?registrationDraft?.correction?.whatsapp:registrationDraft?.recipient) ?? ''
        if ((registrationDraft || inline) && (recipientAddress!==initialRecipient || registrationConsent ||
            Boolean(inline && !registrationDraft && suppliedRecipients.length) ||
            emailSubject!==(invitation?.subject ?? '') || messageBody!==(invitation?.text ?? initialMessageBody))) {
            setDiscard(true)
        } else onClose()
    }

    if (!open) return null

    return (
        <div className={inline ? 'min-w-0' : 'fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm'}>
            <div
                role={inline ? 'region' : 'dialog'}
                aria-modal={inline ? undefined : true}
                aria-label={title}
                className={inline ? 'min-w-0 rounded-2xl border border-white/10 bg-[var(--thq-admin-background)]' :
                    'max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/10 bg-[#07110b] shadow-2xl'}
            >
                <header className="flex items-start justify-between gap-4 border-b border-white/10 p-5 sm:p-6">
                    <div className="flex items-start gap-3">
                        <div className="rounded-xl bg-[#8cf566]/10 p-2.5 text-[#8cf566]">
                            <MessagesSquare className="h-5 w-5" />
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#8cf566]">
                                TournamentHQ Communications
                            </p>
                            <h2 className="mt-1 font-['Space_Grotesk'] text-2xl font-black text-white">
                                {title}
                            </h2>
                            <p className="mt-2 text-xs text-slate-400">
                                {recipients.length} recipient{recipients.length === 1 ? '' : 's'} · {organisationName}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={closeComposer}
                        disabled={sending}
                        className="rounded-xl border border-white/10 p-2 text-slate-400 transition hover:bg-white/5 hover:text-white disabled:opacity-50"
                        aria-label="Close"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </header>

                <div className="space-y-5 p-5 sm:p-6">
                    {inline && fixedChannel === 'email' && <p className="text-sm"><strong>From</strong> {organisationName}</p>}
                    {recipientControls}
                    {error && (
                        <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm font-semibold text-red-200">
                            {error}
                        </div>
                    )}

                    {success && (
                        <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm font-semibold text-emerald-200">
                            {success}
                        </div>
                    )}

                    {loading ? (
                        <div className="py-10 text-center text-sm font-semibold text-slate-400">
                            Preparing your message…
                        </div>
                    ) : (
                        <>
                            {!usesClubWhatsApp && !isGeneralMessage && (
                                <section>
                                    <label className="text-xs font-black uppercase tracking-[0.14em] text-slate-400">
                                        Message template
                                    </label>
                                    <select
                                        value={templateCode}
                                        onChange={(event) => {
                                            setTemplateCode(event.target.value)
                                            setError(null)
                                        }}
                                        className="mt-2 w-full rounded-xl border border-white/10 bg-[#0b1710] px-4 py-3 text-sm font-semibold text-white outline-none focus:border-[#8cf566]/60"
                                    >
                                        <option value="">
                                            Select template
                                        </option>
                                        {templates.map((template) => (
                                            <option
                                                key={template.id}
                                                value={template.code}
                                            >
                                                {templateDisplayName(template)}
                                            </option>
                                        ))}
                                    </select>
                                </section>
                            )}

                            {fixedChannel === 'email' && providerFor('email')?.replyVerified !== true && <p className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-200">
                                Email replies may bounce until your club has a verified reply address. If you need a response, include a club contact address you know can receive email.
                            </p>}
                            {registrationDraft && <section className="space-y-3">
                                {fixedChannel === 'email' ? <label className="block">Recipient email
                                    <input type="email" readOnly={Boolean(registrationDraft.recipient)} disabled={sending} value={recipientAddress}
                                        className="mt-2 w-full rounded-lg border border-white/10 bg-[#0b1710] p-3" onChange={event => setRecipientAddress(event.target.value)} />
                                </label> : <InternationalTelephoneInput label="Recipient mobile number" value={recipientAddress}
                                    onChange={setRecipientAddress} fieldClassName="mt-2 rounded-lg border border-white/10 bg-[#0b1710] p-3" disabled={sending || Boolean(registrationDraft.correction)} />}
                                <label className="flex gap-2"><input type="checkbox" className="accent-[var(--thq-admin-accent)]" checked={registrationConsent}
                                    disabled={sending} onChange={event => setRegistrationConsent(event.target.checked)} />
                                    The recipient agreed to receive this invitation.
                                </label>
                                {registrationProblem && <p id="registration-send-status" role="status">{registrationProblem}</p>}
                            </section>}
                            {fixedChannel === 'email' && <label className="block text-sm font-bold text-slate-300">
                                Subject
                                <input readOnly={Boolean(registrationDraft?.correction)} value={emailSubject} onChange={event => setEmailSubject(event.target.value)} maxLength={200}
                                    placeholder={previewSubject ?? 'Email subject'} className="mt-2 w-full rounded-lg border border-white/10 bg-[#0b1710] p-3 text-white" />
                            </label>}
                            {!usesClubWhatsApp && isGeneralMessage && (
                                <section>
                                    <label className="text-xs font-black uppercase tracking-[0.14em] text-slate-400">
                                        Message
                                    </label>
                                    <textarea
                                        readOnly={Boolean(registrationDraft?.correction)}
                                        value={messageBody}
                                        onChange={(event) =>
                                            setMessageBody(event.target.value)
                                        }
                                        rows={5}
                                        maxLength={1600}
                                        placeholder="Write your message…"
                                        className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-[#0b1710] px-4 py-3 text-sm leading-6 text-white outline-none placeholder:text-slate-600 focus:border-[#8cf566]/60"
                                    />
                                </section>
                            )}

                            {selectedChannel === 'whatsapp' && sharedAvailable && <label className="block text-sm font-bold text-slate-300">
                                WhatsApp sender
                                <select value={senderModel} disabled={sending || Boolean(sharedOperation.current) || Boolean(pilot && usesSharedWhatsApp)} onChange={event => {
                                    setSenderModel(event.target.value === 'managed_shared' ? 'managed_shared' : 'dedicated')
                                    setWhatsAppTemplates([])
                                    setWhatsAppTemplateKey('')
                                    setWhatsAppParameters({})
                                    setWhatsAppConsent(false)
                                    setError(null)
                                }} className="mt-2 w-full rounded-xl border border-white/10 bg-[var(--thq-admin-surface)] px-4 py-3 text-white">
                                    <option value="dedicated">Organisation’s dedicated sender</option>
                                    <option value="managed_shared">TournamentHQ-managed shared sender</option>
                                </select>
                            </label>}
                            {sharedRequested && !sharedAvailable && <p role="status">The shared sender is unavailable for this message.</p>}
                            {usesSharedWhatsApp && <section aria-label="Shared WhatsApp message" className="space-y-3">
                                {pilot && <p role="status" className="font-bold">Live Academy pilot · 1595 to staff ending 0370 · expires {new Date(pilot.expiresAt).toLocaleTimeString('en-GB',{timeZone:'Europe/London'})} UK. Send once only.</p>}
                                <label className="block text-sm font-bold text-slate-300">Approved template
                                    <select className="mt-2 w-full rounded-xl border border-white/10 bg-[var(--thq-admin-surface)] px-4 py-3 text-white"
                                        value={whatsAppTemplateKey} disabled={whatsAppLoading || sending} onChange={event => {
                                            setWhatsAppTemplateKey(event.target.value)
                                            setWhatsAppParameters({})
                                            setWhatsAppFixtureId('')
                                            setWhatsAppConsent(false)
                                        }}>
                                        <option value="">{whatsAppLoading ? 'Loading templates…' : 'Select a template'}</option>
                                        {whatsAppTemplates.map(item => <option key={item.name + '|' + item.language} value={item.name + '|' + item.language}>
                                            {item.name.replaceAll('_',' ')} · {item.language}
                                        </option>)}
                                    </select>
                                </label>
                                {!whatsAppLoading && !whatsAppTemplates.length && <p role="status">No approved template is authorised for this club and sender.</p>}
                                {sharedFixture && <label className="block text-sm">Published club fixture
                                    <select className="mt-1 block w-full rounded-lg border border-white/15 bg-[var(--thq-admin-surface)] p-2"
                                        value={whatsAppFixtureId} disabled={sending} onChange={event=>{
                                            const fixture=whatsAppFixtures.find(item=>item.id===event.target.value)
                                            setWhatsAppFixtureId(fixture?.id ?? '')
                                            setWhatsAppParameters(fixture ? fixtureParameters(fixture) : {})
                                            setWhatsAppConsent(false)
                                        }}>
                                        <option value="">Choose a published fixture</option>
                                        {whatsAppFixtures.filter(item=>!pilot || item.id===pilot.fixtureId).map(item=><option key={item.id} value={item.id}>{item.date} · {item.match}</option>)}
                                    </select>
                                </label>}
                                {sharedFixture && whatsAppFixtureId && <p role="status" className="text-sm">
                                    {!fixtureReviewKey ? 'Choose a linked contact with a valid WhatsApp number.'
                                        : fixtureReview?.key !== fixtureReviewKey ? 'Checking fixture recipient eligibility…'
                                        : fixtureEligible ? 'Recipient eligible for this fixture.'
                                        : 'Recipient is unavailable for this fixture. Check their team, season, WhatsApp consent and opt-out status.'}
                                </p>}
                                {!sharedFixture && selectedWhatsAppTemplate && whatsAppTemplateFields(selectedWhatsAppTemplate).map(field => <label key={field} className="block text-sm">
                                    {field.replace(':',' ')}
                                    <input className="mt-1 w-full rounded-lg border border-white/15 bg-[var(--thq-admin-surface)] p-2"
                                        value={whatsAppParameters[field] ?? ''} maxLength={1024} disabled={sending} onChange={event => {
                                            setWhatsAppParameters(parameters => ({ ...parameters, [field]:event.target.value }))
                                            setWhatsAppConsent(false)
                                        }} />
                                </label>)}
                                <label className="flex items-start gap-3 text-sm">
                                    <input type="checkbox" checked={whatsAppConsent} disabled={sending || !selectedWhatsAppTemplate}
                                        onChange={event => setWhatsAppConsent(event.target.checked)} />
                                    I have reviewed the message and confirmed the recipient’s WhatsApp service consent.
                                </label>
                            </section>}
                            {usesClubWhatsApp && !registrationDraft && !usesSharedWhatsApp && <section className="space-y-3">
                                <p className="text-sm text-slate-300">{providerFor('whatsapp')?.detail}</p>
                                <label className="block text-sm font-bold text-slate-300">Message category
                                    <select value="fixture_update" disabled className="mt-2 w-full rounded-xl border border-white/10 bg-[#0b1710] px-4 py-3 text-white">
                                        <option value="fixture_update">Fixture update</option>
                                    </select>
                                </label>
                                <p className="text-xs text-slate-400">Choose the updated fixture. Its match details will populate the message automatically. Other categories will become available when configured.</p>
                                <label className="block text-sm font-bold text-slate-300">Fixture
                                    <select value={whatsAppFixtureId} disabled={whatsAppLoading || sending || !selectedWhatsAppTemplate}
                                        onChange={(event) => {
                                            const fixture = whatsAppFixtures.find(item => item.id === event.target.value)
                                            setWhatsAppFixtureId(event.target.value)
                                            setWhatsAppParameters(fixture ? fixtureParameters(fixture) : {})
                                            setWhatsAppConsent(false)
                                            setError(null)
                                        }} className="mt-2 w-full rounded-xl border border-white/10 bg-[#0b1710] px-4 py-3 text-white">
                                        <option value="">{whatsAppLoading ? 'Loading fixtures…' : 'Select a fixture'}</option>
                                        {whatsAppFixtures.map(fixture => <option key={fixture.id} value={fixture.id}>{fixture.date} · {fixture.match || 'Team details missing'} · {fixture.kickoff || 'Kickoff missing'}</option>)}
                                    </select>
                                </label>
                                {!whatsAppLoading && !selectedWhatsAppTemplate && <p className="text-sm text-amber-200">Fixture updates are not configured for this sender. Ask your administrator to configure the approved fixture update message.</p>}
                                {!whatsAppLoading && selectedWhatsAppTemplate && !whatsAppFixtures.length && <p className="text-sm text-amber-200">No scheduled or confirmed club fixtures were found. Add a fixture in Fixtures first, then reopen this message.</p>}
                                <label className="flex items-start gap-3 text-sm text-slate-300">
                                    <input type="checkbox" checked={whatsAppConsent} disabled={sending} onChange={(event) => setWhatsAppConsent(event.target.checked)} className="mt-1" />
                                    I confirm these recipients have agreed to receive WhatsApp service messages from this club.
                                </label>
                                {clubFixtureReview && whatsAppFixtureId && <p role="status" className="text-sm">
                                    {!fixtureReviewKey ? 'Choose one linked contact with a valid WhatsApp number.'
                                        : fixtureReview?.key !== fixtureReviewKey ? 'Checking fixture recipient eligibility…'
                                        : fixtureEligible ? 'Recipient eligible for this fixture.'
                                        : 'Recipient is unavailable for this fixture. Check their team, season and WhatsApp consent.'}
                                </p>}
                            </section>}
                            {!fixedChannel && <section>
                                <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-400">
                                    Send by
                                </p>
                                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                                    {channelOrder.map((channel) => {
                                        const meta = channelMeta[channel]
        if (channel === 'sms') return 'Currently unavailable'
                                        const Icon = meta.icon
                                        const selectable =
                                            channelIsSelectable(channel)
                                        const selected =
                                            selectedChannel === channel

                                        return (
                                            <button
                                                key={channel}
                                                type="button"
                                                disabled={!selectable}
                                                onClick={() => {
                                                    setSelectedChannel(channel)
                                                    setError(null)
                                                }}
                                                className={`rounded-2xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
                                                    selected
                                                        ? 'border-[#8cf566] bg-[#8cf566]/10'
                                                        : 'border-white/10 bg-black/20 hover:border-white/20 hover:bg-white/5'
                                                }`}
                                            >
                                                <div className="flex items-center gap-2">
                                                    <Icon
                                                        className={`h-5 w-5 ${
                                                            selected
                                                                ? 'text-[#8cf566]'
                                                                : 'text-slate-400'
                                                        }`}
                                                    />
                                                    <span className="font-black text-white">
                                                        {meta.label}
                                                    </span>
                                                </div>
                                                <p className="mt-2 text-xs leading-5 text-slate-500">
                                                    {channelStatusText(channel)}
                                                </p>
                                            </button>
                                        )
                                    })}
                                </div>

                                {selectedChannel && recipients.length > 1 && (
                                    <p className="mt-3 text-xs leading-5 text-slate-400">
                                        {selectedCoverage} of {recipients.length} selected players can receive this message by {channelMeta[selectedChannel].label}.
                                    </p>
                                )}
                            </section>}

                            {(usesClubWhatsApp || selectedTemplate || isGeneralMessage) && (
                                <section className="rounded-2xl border border-white/10 bg-black/20 p-4">
                                    <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">
                                        Preview · first recipient
                                    </p>
                                    {previewSubject && (
                                        <p className="mt-3 text-sm font-black text-white">
                                            {previewSubject}
                                        </p>
                                    )}
                                    <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-300">
                                        {previewBody || 'Complete the message above to preview it here.'}
                                    </p>
                                </section>
                            )}
                        </>
                    )}
                </div>

                <footer className="flex flex-col-reverse gap-3 border-t border-white/10 p-5 sm:flex-row sm:items-center sm:justify-end sm:p-6">
                    <button
                        type="button"
                        onClick={closeComposer}
                        disabled={sending}
                        className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-black text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
                    >
                        Close
                    </button>
                    <button
                        type="button"
                        onClick={() => void send()}
                        aria-describedby={registrationProblem ? "registration-send-status" : undefined}
                        disabled={
                            loading ||
                            sending ||
                            Boolean(registrationProblem) ||
                            (sharedRequested && !sharedAvailable) ||
                            managedReviewIncomplete || (clubFixtureReview && !fixtureEligible) ||
                            (!registrationDraft && usesClubWhatsApp && !usesSharedWhatsApp && (whatsAppLoading || !selectedWhatsAppTemplate || !whatsAppFixtureId || !whatsAppConsent || Object.values(whatsAppParameters).length !== 4 || Object.values(whatsAppParameters).some(value => !value.trim()))) ||
                            !selectedChannel ||
                            selectedCoverage === 0 ||
                            (
                                Boolean(providerFor(selectedChannel)) &&
                                !isSelectableProvider(
                                    providerFor(selectedChannel),
                                )
                            )
                        }
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#8cf566] px-5 py-2.5 text-sm font-black text-[#061008] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        <Send className="h-4 w-4" />
                        {sending ? 'Sending…' : pilot && usesSharedWhatsApp ? 'Send one live fixture update' : fixedChannel === 'email' ? 'Send email' : 'Send message'}
                    </button>
                </footer>
                {discard && <ConfirmDialog title={registrationDraft ? 'Discard this invitation draft?' : 'Discard this Email draft?'}
                    message={registrationDraft ? 'The registration link stays available. Changes made in this composer will be discarded.' : 'Changes made in this composer will be discarded.'}
                    confirmText={registrationDraft ? 'Discard and return' : 'Discard draft'} onCancel={()=>setDiscard(false)}
                    onConfirm={()=>{setDiscard(false);onClose()}} />}
            </div>
        </div>
    )
}
