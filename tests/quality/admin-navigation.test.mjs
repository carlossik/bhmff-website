import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowedAdminModule, readAdminLocation, updateAdminLocation } from '../../src/lib/adminNavigation.ts'

test('admin module bookmarks restore only inside their permitted workspace', () => {
    for (const module of ['Squad', 'Calendar', 'Communications', 'Club Finance']) {
        const route = readAdminLocation('?workspace=club-a&module=' + encodeURIComponent(module))
        assert.deepEqual(route, { workspace: 'club-a', module })
        assert.equal(allowedAdminModule(route.module, true, ['Dashboard', module], 'Dashboard'), module)
        assert.equal(allowedAdminModule(route.module, false, ['Dashboard', module], 'Dashboard'), 'Dashboard')
        assert.equal(allowedAdminModule(route.module, true, ['Dashboard'], 'Dashboard'), 'Dashboard')
    }
    assert.equal(allowedAdminModule('Platform Operations', true, ['Dashboard', 'Calendar'], 'Dashboard'), 'Dashboard')
    assert.equal(allowedAdminModule('Platform Operations', true, ['Dashboard', 'Platform Operations'], 'Dashboard'), 'Platform Operations')
})

test('module changes clear detail context and in-module navigation preserves it', () => {
    const original = globalThis.window
    let address = new URL('https://example.invalid/admin?workspace=club-a&module=Calendar&event=test&team=team-a&external=1')
    const history = []
    globalThis.window = {
        location: { get href() { return address.href } },
        history: {
            state: null,
            pushState(_state, _title, url) { history.push('push'); address = new URL(url) },
            replaceState(_state, _title, url) { history.push('replace'); address = new URL(url) },
        },
        dispatchEvent() {},
    }
    try {
        updateAdminLocation({ tab: 'attendance' })
        assert.equal(address.searchParams.get('event'), 'test')
        assert.equal(address.searchParams.get('team'), 'team-a')
        updateAdminLocation({ workspace: 'club-b', module: 'Squad' }, { reset: true })
        assert.equal(address.searchParams.get('event'), null)
        assert.equal(address.searchParams.get('team'), null)
        assert.equal(address.searchParams.get('tab'), null)
        assert.equal(address.searchParams.get('external'), '1')
        updateAdminLocation({ workspace: 'club-b', module: 'Dashboard' }, { reset: true, replace: true })
        assert.deepEqual(history, ['push', 'push', 'replace'])
    } finally {
        if (original === undefined) delete globalThis.window
        else globalThis.window = original
    }
})
