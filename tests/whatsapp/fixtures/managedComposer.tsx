import { createRoot } from 'react-dom/client'
import { CommunicationComposerModal } from '../../../src/components/admin/Communications/CommunicationComposerModal'

createRoot(document.getElementById('root')!).render(<CommunicationComposerModal
    open inline organisationId="00000000-0000-4000-8000-000000000101" organisationName="Synthetic club"
    recipients={[{recipientName:'Synthetic contact',contactId:'00000000-0000-4000-8000-000000000102',whatsappPhone:'+447700900001'}]}
    sourceType="manual_message" defaultTemplateCode="general_operational_message"
    title="Compose WhatsApp" fixedChannel="whatsapp" initialWhatsAppSenderModel="managed_shared" onClose={() => {}} />)
