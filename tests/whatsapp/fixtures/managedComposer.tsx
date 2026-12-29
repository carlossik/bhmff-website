import { createRoot } from 'react-dom/client'
import { CommunicationComposerModal } from '../../../src/components/admin/Communications/CommunicationComposerModal'

createRoot(document.getElementById('root')!).render(<CommunicationComposerModal
    open inline organisationId="synthetic-club" organisationName="Synthetic club"
    recipients={[{recipientName:'Synthetic contact',contactId:'synthetic-contact',whatsappPhone:'+447700900001'}]}
    sourceType="manual_message" defaultTemplateCode="general_operational_message"
    title="Compose WhatsApp" fixedChannel="whatsapp" initialWhatsAppSenderModel="managed_shared" onClose={() => {}} />)
