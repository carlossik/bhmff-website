import { assertEquals } from 'jsr:@std/assert'
import { clubAnnouncementDeliveryKey } from '../../supabase/functions/_shared/clubAnnouncementDelivery.ts'

Deno.test('sibling recipients get one identical club-wide email per announcement', () => {
    const announcement = {
        club: true, sourceType: 'club_announcement', sourceId: null, channel: 'email',
        target: 'Parent@example.test ', subject: 'Club closure', body: 'All training is cancelled.',
    }
    const attempted = new Set<string>()
    const simulated: string[] = []
    for (const target of ['Parent@example.test ', '  parent@EXAMPLE.test', 'other@example.test']) {
        const key = clubAnnouncementDeliveryKey({ ...announcement, target })
        if (!key || attempted.has(key)) continue
        attempted.add(key)
        simulated.push(target.trim().toLowerCase())
    }
    assertEquals(simulated, ['parent@example.test', 'other@example.test'])
    assertEquals(clubAnnouncementDeliveryKey({ ...announcement, sourceType: 'calendar_reminder' }), null)
    assertEquals(clubAnnouncementDeliveryKey({ ...announcement, sourceId: 'player-scoped' }), null)
    assertEquals(clubAnnouncementDeliveryKey({ ...announcement, club: false }), null)
    assertEquals(clubAnnouncementDeliveryKey({ ...announcement, body:'Training resumes tomorrow.' }) ===
        clubAnnouncementDeliveryKey(announcement), false)
})
