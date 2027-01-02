/**
 * Run with the workspace test copies of React, ReactDOM and jsdom:
 *   node scripts/verify-shortcuts.mjs
 *   node --test scripts/verify-preferences.mjs
 * Each test drives the registered picker through its DOM; assertions observe
 * what the Host is asked to select or what glyphs show.
 * Reloads retain localStorage, without knowing any of the plugin's keys/schema.
 * jsdom has no native file picker, bitmap decoder, canvas rasterizer or layout;
 * those boundaries, pixel fidelity and browser focus need a real-browser check.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { apply as applyHost } from '../index.js'
import { boot, createDirectory } from './verify-shortcuts.mjs'

const A = { provider: 'Relay', model: 'shared' }
const B = { provider: 'relay', model: 'shared' }
const TWIN = { provider: 'Relay', model: 'SHARED' }
const AUTO = { provider: 'Relay', model: 'auto' }
const PLAIN = { provider: 'Relay', model: 'plain' }
const efforts = ['low', 'medium', 'high'].map(id => ({ id, name: id[0].toUpperCase() + id.slice(1) }))
const reasoning = { defaultEffort: 'medium', efforts }
// Deliberately identical provider/model labels and near-identical IDs: neither
// a slugified route nor a display name uniquely identifies a preference.
const groups = [
  { id: A.provider, name: 'Relay', models: [
    { id: A.model, name: 'Twin model', reasoning },
    { id: TWIN.model, name: 'Twin model', reasoning },
    { id: AUTO.model, name: 'Auto model', reasoning: { efforts } },
    { id: PLAIN.model, name: 'Plain model' },
  ] },
  { id: B.provider, name: 'Relay', models: [{ id: B.model, name: 'Twin model', reasoning }] },
]

function captureWarnings(t, throws = false) {
  const lines = []
  t.mock.method(console, 'warn', (...args) => {
    lines.push(args)
    if (throws) throw new Error('console unavailable')
  })
  return lines
}

// Only the host directory is simulated. Tests control its catalog / current
// selection (as another seat or /model would) and the next RPC's actual result.
function host(current = A) {
  const calls = []
  const replies = []
  const directory = createDirectory({
    groups: structuredClone(groups), current: { ...current },
    onSelect: async selection => {
      calls.push({ ...selection })
      return replies.length ? replies.shift()() : { ok: true }
    },
  })
  return { directory, calls, next: fn => replies.push(fn) }
}

async function mount(t, hosts, storage, fetch, options) {
  const page = await boot({ directoryFor: id => hosts.get(id).directory, storage, fetch, ...options })
  let disposed = false
  const dispose = async () => {
    if (disposed) return
    disposed = true
    try { await page.unmount() } finally { page.dispose() }
  }
  t.after(dispose)
  await page.render(hosts.size)
  const doc = page.window.document
  const trigger = index => page.triggers()[index]
  const open = async (index = 0) => {
    if (trigger(index).getAttribute('aria-expanded') !== 'true') await page.click(trigger(index))
    assert.equal(trigger(index).getAttribute('aria-expanded'), 'true', 'picker opened')
  }
  const rail = id => [...doc.querySelectorAll('button[data-t3mp-rail]')].find(b => b.dataset.t3mpRail === id)
  const rows = (name, scope) => [...doc.querySelectorAll(`${scope} [role="menuitemradio"]`)]
    .filter(row => row.querySelector('.t3mp-row-name')?.textContent === name)
  const model = async (route, index = 0) => {
    await open(index)
    assert.ok(rail(route.provider), `provider on rail: ${route.provider}`)
    await page.click(rail(route.provider))
    const directory = hosts.get(`session-${index + 1}`).directory
    const group = directory.store.getSnapshot().groups.find(g => g.id === route.provider)
    const target = group.models.find(m => m.id === route.model)
    // The twin labels really are identical; choose by their known fixture order
    // inside the displayed provider instead of teaching the plugin a test ID.
    const nth = group.models.filter(m => m.name === target.name).indexOf(target)
    const button = rows(target.name, '.t3mp-main')[nth]
    assert.ok(button && !button.disabled, `selectable model: ${route.provider}/${route.model}`)
    await page.click(button)
  }
  const effortChoice = async (label, index = 0) => {
    await open(index)
    const [button] = rows(label, '.t3mp-effort-column')
    assert.ok(button && !button.disabled, `selectable effort: ${label}`)
    return button
  }
  const effort = async (label, index = 0) => page.click(await effortChoice(label, index))
  const expectSwitch = async (route, expected, index = 0) => {
    const { calls } = hosts.get(`session-${index + 1}`)
    const before = calls.length
    await model(route, index)
    assert.equal(calls.length, before + 1, 'switch sent exactly one selection')
    assert.deepEqual(calls.at(-1), expected === undefined ? route : { ...route, reasoningEffort: expected })
  }
  const reload = async () => {
    const storage = Object.entries(page.window.localStorage)
    await dispose()
    return mount(t, hosts, storage, fetch, options)
  }
  return { ...page, doc, open, rail, model, effort, effortChoice, expectSwitch, reload }
}

const sessions = (...hosts) => new Map(hosts.map((value, i) => [`session-${i + 1}`, value]))
const refused = () => ({ ok: false, error: { code: 'session/writer-held', message: 'session busy' } })

test('desktop opens one dialog with the current model’s effort choices beside the model list', async t => {
  const h = host({ ...A, reasoningEffort: 'low' })
  const ui = await mount(t, sessions(h))
  ui.triggers()[0].getBoundingClientRect = () => ({ right: 640, top: 600 })
  await ui.open()
  const panel = ui.doc.querySelector('.t3mp-panel')
  const column = panel.querySelector('.t3mp-main + .t3mp-effort-column')
  assert.ok(column, 'efforts visible without opening a submenu')
  assert.equal(ui.panels(), 1)
  assert.ok(!panel.querySelector('.t3mp-effort-row, .t3mp-back'))
  assert.ok(ui.doc.activeElement === ui.search())
  assert.equal(panel.style.left, '280px', '360px picker keeps its original left edge')
  assert.equal(ui.window.getComputedStyle(panel).width, '512px')
  assert.equal(column.firstElementChild.textContent, 'Reasoning effort')
  assert.doesNotMatch(column.textContent, /Twin model/)
  assert.deepEqual([...column.querySelectorAll('.t3mp-row-name')].map(n => n.textContent),
    ['Default (Medium)', 'Low', 'Medium', 'High'])
  assert.equal(column.querySelector('[aria-checked=true] .t3mp-row-name')?.textContent, 'Low')
  assert.equal(column.querySelectorAll('.t3mp-check').length, 1)
  await ui.click(ui.rail(B.provider))
  await searchFor(ui, 'plain')
  assert.ok(column.isConnected && panel.querySelector('.t3mp-model-row'))
  await ui.click(column.querySelector('[data-t3mp-index="3"]'))
  assert.deepEqual(h.calls, [{ ...A, reasoningEffort: 'high' }])
  assert.equal(ui.panels(), 0)
  assert.ok(ui.doc.activeElement === ui.triggers()[0])
  await ui.expectSwitch(PLAIN, undefined)
  await ui.open()
  assert.equal(ui.doc.querySelector('.t3mp-effort-column [role=status]')?.textContent, 'Not adjustable for this model')
  assert.ok(!ui.doc.querySelector('.t3mp-effort-column button, .t3mp-effort-column [role=menu], button.t3mp-effort-row'))
  assert.equal(ui.window.getComputedStyle(ui.doc.querySelector('.t3mp-panel')).width, '512px')
  await ui.expectSwitch(A, 'high')
})

test('clicking a searched model keeps the same dialog, query and scroll for its remembered effort', async t => {
  const h = host(B)
  const ui = await mount(t, sessions(h))
  await ui.effort('High')
  await ui.expectSwitch(A, undefined)
  await ui.open()
  await searchFor(ui, 'twin')
  const list = ui.doc.querySelector('.t3mp-main .t3mp-list')
  const search = ui.search()
  list.scrollTop = 48
  const other = list.querySelector('[data-t3mp-index="2"]')
  await ui.click(other)
  assert.deepEqual(h.calls, [{ ...B, reasoningEffort: 'high' }, A, { ...B, reasoningEffort: 'high' }])
  assert.ok(list.isConnected && ui.expanded() === 1, 'model switch does not dismiss or remount the picker')
  assert.ok(ui.doc.activeElement === search)
  assert.equal(search.value, 'twin')
  assert.equal(list.scrollTop, 48)
  assert.equal(other.getAttribute('aria-checked'), 'true')
  const checked = ui.doc.querySelector('.t3mp-effort-column [aria-checked=true]')
  assert.equal(checked.querySelector('.t3mp-row-name').textContent, 'High')
  await ui.click(checked)
  assert.equal(ui.panels(), 0, 'even the checked effort confirms the choice')
  assert.equal(h.calls.length, 3)
})

test('model selection stays open on adjustable and plain models, including repeat clicks', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.open()
  await searchFor(ui, 'auto')
  await ui.press({ key: 'Enter' }, ui.search())
  assert.equal(ui.panels(), 1)
  assert.equal(ui.doc.querySelector('.t3mp-effort-column [aria-checked=true] .t3mp-row-name').textContent, 'Default')
  await ui.click(ui.doc.querySelector('.t3mp-model-row button'))
  assert.equal(ui.panels(), 1, 'current adjustable model stays open')
  assert.deepEqual(h.calls, [AUTO])
  await ui.press({ key: 'Escape' }, ui.search())
  assert.equal(ui.panels(), 0)
  assert.deepEqual(h.directory.store.getSnapshot().current, AUTO)
  await ui.expectSwitch(PLAIN, undefined)
  assert.equal(ui.panels(), 1)
  assert.ok(ui.doc.querySelector('.t3mp-effort-column [role=status]'))
  await ui.model(PLAIN)
  assert.equal(ui.panels(), 1)
  assert.deepEqual(h.calls, [AUTO, PLAIN])
  await ui.press({ key: 'Escape' }, ui.search())
  assert.equal(ui.panels(), 0)
  assert.deepEqual(h.directory.store.getSnapshot().current, PLAIN)
})

test('picker ignores fractional trigger jitter but tracks movement and viewport edges', async t => {
  const ui = await mount(t, sessions(host(A)))
  let rect = { right: 640, top: 519.984375 }
  ui.triggers()[0].getBoundingClientRect = () => rect
  await ui.open()
  const panel = ui.doc.querySelector('.t3mp-panel')
  const move = async (right, top) => ui.act(async () => {
    rect = { right, top }
    ui.window.dispatchEvent(new ui.window.Event('resize'))
    await new Promise(resolve => ui.window.requestAnimationFrame(resolve))
  })
  const start = [panel.style.left, panel.style.top]
  await move(640.25, 520.5)
  assert.deepEqual([panel.style.left, panel.style.top], start)
  await move(820, 600)
  assert.deepEqual([panel.style.left, panel.style.top], ['460px', '246px'])
  ui.window.innerWidth = 983.5
  await move(820, 600)
  assert.equal(panel.style.left, '459.5px')
})

test('plain models keep the effort slot stable without adding keyboard targets', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h), [], undefined, { locale: 'zh' })
  await ui.open()
  const column = ui.doc.querySelector('.t3mp-effort-column')
  const panel = ui.doc.querySelector('.t3mp-panel')
  const left = panel.style.left
  await ui.model(PLAIN)
  assert.ok(column.isConnected)
  assert.equal(panel.style.left, left)
  assert.equal(column.querySelector('[role=status]').textContent, '此模型不支持调整')
  assert.ok(!column.querySelector('button, [role=menu], [tabindex]'))
  await ui.model(A)
  assert.ok(column.isConnected && column.querySelector('button'))
  assert.ok(!column.querySelector('[role=status]'))
  await ui.act(async () => {
    ui.window.innerWidth = 360
    ui.window.dispatchEvent(new ui.window.Event('resize'))
  })
  const footerHeight = () => ui.window.getComputedStyle(panel.querySelector('.t3mp-effort-row')).height
  const height = footerHeight()
  await ui.model(PLAIN)
  assert.ok(!panel.querySelector('.t3mp-effort-column, button.t3mp-effort-row'))
  assert.equal(footerHeight(), height)
  assert.match(panel.querySelector('.t3mp-effort-row').textContent, /不支持调整/)
  assert.ok(panel.contains(ui.doc.activeElement))
})

test('a pending model keeps the focused highlight and native button states; a refusal allows retry', async t => {
  const lines = captureWarnings(t)
  const h = host(A)
  const request = Promise.withResolvers()
  h.next(() => request.promise)
  const ui = await mount(t, sessions(h))
  const low = await ui.effortChoice('Low')
  const row = ui.doc.querySelector('.t3mp-main [data-t3mp-index="2"]')
  const panel = row.closest('[role=dialog]')
  const star = row.nextElementSibling
  const buttons = [...panel.querySelectorAll('[role=menu] button')]
  const follow = await ui.effortChoice('Default (Medium)')
  // Enter and Space on the native model button generate a click in the browser.
  row.focus()
  row.dispatchEvent(new ui.window.MouseEvent('pointermove', { bubbles: true }))
  assert.ok(row.classList.contains('t3mp-row-active'))
  const buttonStates = () => buttons.map(button => [button.className, button.tabIndex])
  const highlighted = buttonStates()
  await ui.click(row)
  assert.equal(panel.querySelectorAll('button:disabled').length, 0, 'no column-wide dimming or lost hover')
  assert.equal(panel.getAttribute('aria-busy'), 'true')
  assert.ok(buttons.every(button => button.isConnected && button.getAttribute('aria-disabled') === 'true'))
  assert.deepEqual(buttonStates(), highlighted)
  assert.ok(ui.doc.activeElement === row && row.tabIndex === 0)
  await ui.click(row)
  await ui.click(star)
  assert.equal(star.getAttribute('aria-checked'), 'false')
  await ui.click(low)
  await ui.click(follow)
  assert.equal(ui.panels(), 1, 'confirming the previous effort cannot dismiss a pending switch')
  assert.deepEqual(h.calls, [AUTO])
  await ui.act(async () => { request.resolve(refused()); await request.promise })
  assert.equal(ui.panels(), 1)
  assert.ok(ui.doc.activeElement === row && row.classList.contains('t3mp-row-active'))
  assert.ok(!panel.matches('[aria-busy=true]') && !panel.querySelector('[aria-disabled=true]'))
  assert.deepEqual(h.directory.store.getSnapshot().current, A)
  assert.equal(lines.length, 1)
  await ui.click(row)
  assert.equal(row.getAttribute('aria-checked'), 'true')
  await ui.click(low)
  assert.deepEqual(h.calls, [AUTO, AUTO, { ...AUTO, reasoningEffort: 'low' }])
  assert.equal(ui.panels(), 0)
})

test('a pending effort preserves focus, shortcut labels and hover eligibility until confirmation', async t => {
  const h = host(A)
  const request = Promise.withResolvers()
  h.next(() => request.promise)
  const ui = await mount(t, sessions(h))
  const low = await ui.effortChoice('Low')
  await ui.act(async () => low.focus())
  await ui.click(low)
  assert.ok(low.matches(':not(:disabled)'), 'the effort hover rule still applies')
  assert.ok(ui.doc.activeElement === low)
  assert.equal(low.querySelector('kbd')?.textContent, 'Ctrl+2')
  assert.equal(low.getAttribute('aria-disabled'), 'true')
  await ui.press({ key: '1', ctrlKey: true }, low)
  await ui.click(low)
  await ui.click(ui.doc.querySelector('.t3mp-main [data-t3mp-index="2"]'))
  assert.deepEqual(h.calls, [{ ...A, reasoningEffort: 'low' }])
  assert.equal(ui.panels(), 1)
  await ui.act(async () => request.resolve({ ok: true }))
  assert.equal(ui.panels(), 0)
  assert.ok(ui.doc.activeElement === ui.triggers()[0])
})

test('selection locks before React renders or the directory reports pending', async t => {
  const h = host(A)
  const request = Promise.withResolvers()
  const select = h.directory.select
  h.directory.select = async selection => { await request.promise; return select(selection) }
  const ui = await mount(t, sessions(h))
  const low = await ui.effortChoice('Low')
  const follow = await ui.effortChoice('Default (Medium)')
  const row = ui.doc.querySelector('.t3mp-main [data-t3mp-index="2"]')
  const star = row.nextElementSibling
  await ui.act(async () => {
    h.directory.publish({ pending: B })
    low.click()
  })
  await ui.act(async () => h.directory.publish({ pending: null }))
  await ui.act(async () => {
    row.click()
    low.click()
    follow.click()
    star.click()
    ui.window.dispatchEvent(new ui.window.KeyboardEvent('keydown', { key: '4', ctrlKey: true }))
  })
  await ui.act(async () => request.resolve())
  assert.deepEqual(h.calls, [AUTO])
  assert.equal(ui.panels(), 1)
  assert.equal(star.getAttribute('aria-checked'), 'false')
  assert.equal(row.getAttribute('aria-checked'), 'true')
})

test('narrow picker blocks the previous effort entry until the switch settles, then keeps Back navigation', async t => {
  const h = host(A)
  const request = Promise.withResolvers()
  // Delay the directory's selecting snapshot as well as the response.
  const select = h.directory.select
  h.directory.select = async selection => { await request.promise; return select(selection) }
  const ui = await mount(t, sessions(h))
  ui.window.innerWidth = 390
  await ui.model(AUTO)
  const footer = ui.doc.querySelector('.t3mp-effort-row')
  assert.ok(!footer.disabled && footer.getAttribute('aria-disabled') === 'true')
  await ui.click(footer)
  assert.ok(!ui.doc.querySelector('.t3mp-back'))
  await ui.act(async () => { request.resolve(); await request.promise })
  assert.ok(footer.isConnected && !footer.matches(':disabled, [aria-disabled=true]') && !ui.doc.querySelector('.t3mp-effort-column'))
  assert.match(footer.title, /Auto model/)
  await ui.click(footer)
  await ui.press({ key: 'Escape' }, ui.search())
  assert.ok(ui.doc.querySelector('.t3mp-effort-row') && !ui.doc.querySelector('.t3mp-back'))
  await ui.click(ui.doc.querySelector('.t3mp-effort-row'))
  await ui.click(ui.doc.querySelector('[data-t3mp-index="3"]'))
  assert.deepEqual(h.calls, [AUTO, { ...AUTO, reasoningEffort: 'high' }])
  assert.equal(ui.panels(), 0)
})

test('dismissed selections cannot steal outside focus or close a newly opened picker', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  const outside = ui.doc.body.appendChild(ui.doc.createElement('button'))
  const dismiss = async () => {
    await ui.act(async () => {
      outside.dispatchEvent(new ui.window.MouseEvent('mousedown', { bubbles: true }))
      outside.focus()
    })
    assert.equal(ui.panels(), 0)
  }
  const effort = Promise.withResolvers()
  h.next(() => effort.promise)
  await ui.effort('High')
  await dismiss()
  await ui.act(async () => { effort.resolve({ ok: true }); await effort.promise })
  assert.ok(ui.doc.activeElement === outside, 'late effort success leaves outside focus alone')
  assert.equal(ui.panels(), 0)

  const jump = Promise.withResolvers()
  h.next(() => jump.promise)
  await ui.open()
  await ui.press({ key: '3', ctrlKey: true }, ui.search())
  await dismiss()
  await ui.open()
  await searchFor(ui, 'twin')
  await ui.act(async () => { jump.resolve({ ok: true }); await jump.promise })
  assert.equal(ui.panels(), 1)
  assert.ok(ui.doc.activeElement === ui.search())
  assert.equal(ui.search().value, 'twin')
  assert.deepEqual(h.directory.store.getSnapshot().current, AUTO)
  await ui.press({ key: 'Enter' }, ui.search())
  assert.deepEqual(h.calls, [{ ...A, reasoningEffort: 'high' }, AUTO, { ...A, reasoningEffort: 'high' }])
})

for (const [platform, modifier] of [['Linux', 'ctrlKey'], ['MacIntel', 'metaKey']]) {
  test(`${platform} number jumps close on adjustable models, including the current one`, async t => {
    const h = host(PLAIN)
    const ui = await mount(t, sessions(h), [], undefined, { platform })
    for (const route of [A, TWIN]) {
      await ui.model(route)
      assert.equal(ui.panels(), 1)
      assert.ok((await ui.press({ key: '2', [modifier]: true }, ui.search())).defaultPrevented)
      assert.equal(ui.panels(), 0)
      assert.ok(ui.doc.activeElement === ui.triggers()[0])
    }
    assert.deepEqual(h.calls, [A, TWIN])
  })
}

test('desktop arrows and jump shortcuts follow keyboard focus without selecting in the other list', async t => {
  const h = host({ ...A, reasoningEffort: 'high' })
  const ui = await mount(t, sessions(h))
  await ui.open()
  const active = () => ui.doc.activeElement
  const key = key => ui.press({ key }, active())
  const model = ui.doc.querySelector('.t3mp-model-row button')
  const high = await ui.effortChoice('High')
  const follow = await ui.effortChoice('Default (Medium)')
  assert.equal(high.tabIndex, 0)
  assert.equal(model.getAttribute('aria-keyshortcuts'), 'Control+1')
  assert.ok(!follow.querySelector('kbd'))
  await key('ArrowRight')
  assert.ok(active() === high, 'enter at the checked effort')
  await key('ArrowDown')
  assert.ok(active() === follow, 'wrap among efforts only')
  assert.equal(follow.tabIndex, 0)
  assert.equal(high.tabIndex, -1)
  assert.equal(follow.querySelector('kbd')?.textContent, 'Ctrl+1')
  assert.equal(follow.getAttribute('aria-keyshortcuts'), 'Control+1')
  assert.ok(!model.querySelector('kbd') && !model.hasAttribute('aria-keyshortcuts'))
  assert.ok(!(await ui.press({ ctrlKey: true, key: '2', isComposing: true }, active())).defaultPrevented)
  await key('ArrowUp')
  assert.ok(active() === high)
  await key('ArrowLeft')
  assert.ok(active() === ui.search())
  assert.equal(model.querySelector('kbd')?.textContent, 'Ctrl+1')
  await ui.act(async () => model.focus())
  await key('ArrowRight')
  assert.ok(active() === high)
  assert.deepEqual(h.calls, [])
  assert.ok((await ui.press({ ctrlKey: true, key: '2' }, active())).defaultPrevented)
  assert.deepEqual(h.calls, [{ ...A, reasoningEffort: 'low' }])
  assert.equal(ui.panels(), 0)
  await ui.open()
  await key('ArrowRight')
  await key('Escape')
  assert.ok(active() === ui.triggers()[0])
  assert.equal(ui.panels(), 0)
})

test('resize clamps the extension, preserves model scroll and never strands focus in a removed effort view', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  const resize = width => ui.act(async () => {
    ui.window.innerWidth = width
    ui.window.dispatchEvent(new ui.window.Event('resize'))
    await new Promise(resolve => ui.window.requestAnimationFrame(resolve))
  })
  ui.triggers()[0].getBoundingClientRect = () => ({ right: ui.window.innerWidth - 20, top: 600 })
  await ui.open()
  const panel = ui.doc.querySelector('.t3mp-panel')
  const list = panel.querySelector('.t3mp-main .t3mp-list')
  assert.equal(panel.style.left, '500px', 'right edge leaves 12px')
  await searchFor(ui, 'twin')
  const model = list.querySelector('button')
  await ui.act(async () => model.focus())
  list.scrollTop = 80
  await resize(535)
  assert.ok(panel.querySelector('.t3mp-effort-row') && !panel.querySelector('.t3mp-effort-column'))
  assert.ok(ui.doc.activeElement === model)
  await resize(536)
  assert.ok(panel.querySelector('.t3mp-effort-column') && !panel.querySelector('.t3mp-effort-row'))
  assert.ok(ui.doc.activeElement === model)
  assert.equal(panel.style.left, '12px')
  assert.equal(ui.search().value, 'twin')
  assert.equal(list.scrollTop, 80)
  await ui.act(async () => {
    for (const width of [530, 540]) {
      ui.window.innerWidth = width
      ui.window.dispatchEvent(new ui.window.Event('resize'))
    }
  })
  assert.ok(panel.querySelector('.t3mp-effort-column'), 'last width wins across batched resizes')
  await ui.press({ key: 'ArrowRight' }, model)
  await resize(400)
  assert.ok(ui.doc.activeElement === ui.search())
  await searchFor(ui, '')
  await ui.click(ui.rail(B.provider))
  await ui.click(panel.querySelector('.t3mp-effort-row'))
  assert.ok(panel.querySelector('.t3mp-back'))
  await ui.act(async () => list.querySelector('button').focus())
  await resize(800)
  assert.ok(ui.doc.activeElement === ui.search())
  assert.ok(panel.querySelector('.t3mp-effort-column') && !panel.querySelector('.t3mp-back'))
  assert.equal(ui.rail(B.provider).getAttribute('aria-pressed'), 'true')
  await resize(400)
  assert.ok(panel.querySelector('.t3mp-effort-row') && !panel.querySelector('.t3mp-back'))
  await ui.click(panel.querySelector('.t3mp-effort-row'))
  await ui.press({ key: '2', ctrlKey: true }, ui.search())
  assert.deepEqual(h.calls, [{ ...A, reasoningEffort: 'low' }])
})

test('narrow effort button becoming a status keeps Escape available after a catalog refresh', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  ui.window.innerWidth = 360
  await ui.open()
  const button = ui.doc.querySelector('button.t3mp-effort-row')
  await ui.act(async () => button.focus())
  assert.ok(ui.doc.activeElement === button)
  const next = structuredClone(groups)
  delete next[0].models[0].reasoning
  await ui.act(async () => h.directory.publish({ groups: next }))
  assert.ok(ui.doc.querySelector('.t3mp-effort-row[role=status]'))
  assert.ok(ui.doc.activeElement === ui.search(), 'focus returns to search when the button disappears')
  await ui.press({ key: 'Escape' }, ui.doc.activeElement)
  assert.equal(ui.panels(), 0)
  assert.deepEqual(h.calls, [])
})

test('catalog changes remove unavailable effort targets and restore model shortcuts', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.open()
  const high = await ui.effortChoice('High')
  await ui.act(async () => high.focus())
  const update = levels => ui.act(async () => {
    const next = structuredClone(groups)
    next[0].models[0].reasoning = { efforts: levels }
    h.directory.publish({ groups: next })
  })
  await update(efforts.slice(0, 1))
  assert.ok(ui.doc.activeElement === ui.search(), 'removed level returns focus to search')
  assert.equal(ui.doc.querySelector('.t3mp-model-row kbd')?.textContent, 'Ctrl+1')
  const low = await ui.effortChoice('Low')
  await ui.act(async () => h.directory.publish({ pending: true }))
  assert.ok(!low.disabled && low.getAttribute('aria-disabled') === 'true')
  await ui.click(low)
  await ui.act(async () => h.directory.publish({ pending: false }))
  await update([])
  assert.equal(ui.doc.querySelector('.t3mp-effort-column [role=status]')?.textContent, 'Not adjustable for this model')
  assert.ok(!ui.doc.querySelector('.t3mp-effort-column button, .t3mp-effort-column [role=menu], button.t3mp-effort-row'))
  assert.equal(ui.window.getComputedStyle(ui.doc.querySelector('.t3mp-panel')).width, '512px')
  assert.deepEqual(h.calls, [])
})

async function changeDefaultToEconomy(ui, h, route) {
  const groups = structuredClone(h.directory.store.getSnapshot().groups)
  const model = groups.find(g => g.id === route.provider).models.find(m => m.id === route.model)
  // Not the capitalized ID: users should see the name from the live directory.
  model.reasoning = { defaultEffort: 'low', efforts: efforts.map(e => e.id === 'low' ? { ...e, name: 'Economy' } : e) }
  await ui.act(async () => { h.directory.publish({ groups }) })
}

test('only a successful manual choice becomes visible to another session; persists across remount and reload', async t => {
  const first = host(A), second = host(PLAIN)
  let ui = await mount(t, sessions(first, second))
  const { promise, resolve } = Promise.withResolvers()
  first.next(() => promise)
  await ui.effort('High')
  assert.deepEqual(first.calls, [{ ...A, reasoningEffort: 'high' }], 'a genuine manual request is pending')
  // A second seat can switch independently before the first RPC settles.
  if (ui.triggers()[0].getAttribute('aria-expanded') === 'true') await ui.click(ui.triggers()[0])
  await ui.expectSwitch(A, undefined, 1)
  await ui.act(async () => { resolve({ ok: true }); await promise })
  await ui.expectSwitch(PLAIN, undefined, 1)
  await ui.expectSwitch(A, 'high', 1)
  await ui.render(0)
  await ui.render(2)
  await ui.expectSwitch(PLAIN, undefined, 1)
  await ui.expectSwitch(A, 'high', 1)
  ui = await ui.reload()
  await ui.expectSwitch(PLAIN, undefined)
  await ui.expectSwitch(A, 'high')
})

test('memory uses the exact provider and model IDs, not their names, case folds, or the current model', async t => {
  const ui = await mount(t, sessions(host(A)))
  await ui.effort('High')
  await ui.expectSwitch(B, undefined)
  await ui.effort('Low')
  await ui.expectSwitch(TWIN, undefined)
  await ui.expectSwitch(A, 'high')
  await ui.expectSwitch(B, 'low')
})

test('a loaded effort is not a preference until the user manually clicks that same valid level', async t => {
  const h = host({ ...A, reasoningEffort: 'high' })
  const ui = await mount(t, sessions(h))
  await ui.expectSwitch(PLAIN, undefined)
  await ui.expectSwitch(A, undefined, 0)
  await ui.act(async () => { h.directory.publish({ current: { ...A, reasoningEffort: 'high' } }) })
  await ui.effort('High')
  await ui.expectSwitch(PLAIN, undefined)
  await ui.expectSwitch(A, 'high')
})

test('selecting a model does not turn its catalog default into a manual preference', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.expectSwitch(B, undefined)
  await ui.expectSwitch(A, undefined)
  await changeDefaultToEconomy(ui, h, B)
  await ui.expectSwitch(B, undefined) // Medium is still supported but was never chosen.
  assert.match(ui.triggers()[0].getAttribute('aria-label'), /Economy/)
})

test('a stale preference falls back to a supported default or no effort on the current catalog', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.effort('High')
  await ui.expectSwitch(PLAIN, undefined)
  await ui.expectSwitch(A, 'high') // Establish the remembered value before the catalog changes.
  for (const supported of [{ efforts: [efforts[0]], defaultEffort: 'low' }, { efforts: [efforts[0]] }, undefined]) {
    await ui.expectSwitch(PLAIN, undefined)
    const changed = groups.map(g => g.id !== A.provider ? g : {
      ...g, models: g.models.map(m => m.id !== A.model ? m : { ...m, reasoning: supported }),
    })
    await ui.act(async () => { h.directory.publish({ groups: changed }) })
    await ui.expectSwitch(A, undefined)
    if (supported?.defaultEffort) assert.match(ui.triggers()[0].getAttribute('aria-label'), /Low/)
    if (!supported) {
      await ui.open()
      assert.ok(!ui.doc.querySelector('button.t3mp-effort-row, .t3mp-effort-column button'), 'no effort control on a plain model')
    }
  }
})

for (const [route, follow, manual] of [
  [A, 'Default (Medium)', 'Medium'], // Even an explicit value equal to the default needs resetting.
  [AUTO, 'Default', 'High'],
]) {
  test(`${follow}: rejected reset retains memory; accepted reset clears it across reload`, async t => {
    const lines = captureWarnings(t)
    const h = host(route)
    let ui = await mount(t, sessions(h))
    await ui.effort(manual)
    h.next(refused)
    const before = h.calls.length
    await ui.effort(follow)
    assert.deepEqual(h.calls.slice(before), [route], 'reset asks DSH to remove the explicit effort')
    ui = await ui.reload()
    await ui.expectSwitch(PLAIN, undefined)
    await ui.expectSwitch(route, manual.toLowerCase())
    const retry = h.calls.length
    await ui.effort(follow)
    assert.equal(ui.panels(), 0, 'accepted reset closes the picker')
    assert.deepEqual(h.calls.slice(retry), [route], 'accepted reset also omits reasoningEffort')
    await changeDefaultToEconomy(ui, h, route)
    assert.match(ui.triggers()[0].getAttribute('aria-label'), /Economy/, 'current session follows the changed default')
    const choice = await ui.effortChoice('Default (Economy)')
    assert.equal(choice.getAttribute('aria-checked'), 'true', 'following, not explicitly set to Low')
    ui = await ui.reload()
    await ui.expectSwitch(PLAIN, undefined)
    await ui.expectSwitch(route, undefined)
    assert.match(ui.triggers()[0].getAttribute('aria-label'), /Economy/, 'returning uses the latest catalog')
    assert.deepEqual(lines, [['[t3-model-picker] purpose=effort stage=select code=writer-held']])
  })
}

test('clicking Medium explicitly pins the current default even after a catalog change and reload', async t => {
  const h = host(A)
  let ui = await mount(t, sessions(h))
  await ui.effort('Medium')
  await changeDefaultToEconomy(ui, h, A)
  assert.match(ui.triggers()[0].getAttribute('aria-label'), /Medium/, 'the current selection stays manual')
  assert.equal((await ui.effortChoice('Medium')).getAttribute('aria-checked'), 'true')
  ui = await ui.reload()
  await ui.expectSwitch(PLAIN, undefined)
  await ui.expectSwitch(A, 'medium')
})

test('reset on an implicit current selection drops only its saved route, without an RPC', async t => {
  const h = host(A)
  let ui = await mount(t, sessions(h))
  await ui.effort('High')
  await ui.expectSwitch(B, undefined)
  await ui.effort('Low')
  await ui.expectSwitch(TWIN, undefined)
  await ui.effort('High')
  // Another seat has removed the current session's override, not this browser's memory.
  await ui.act(async () => { h.directory.publish({ current: { ...A } }) })
  const before = h.calls.length
  await ui.effort('Default (Medium)')
  assert.equal(ui.panels(), 0, 'confirming the implicit default closes the picker')
  assert.equal(h.calls.length, before, 'an already-implicit session needs no Host selection')
  ui = await ui.reload()
  await ui.expectSwitch(B, 'low')      // Same display labels and model ID, different provider ID.
  await ui.expectSwitch(TWIN, 'high')  // Same provider and model label, different model ID.
  await ui.expectSwitch(A, undefined)
})

for (const [name, reply, warning] of [
  ['Host refusal', refused, 'writer-held'],
  ['no result', () => undefined],
  ['aborted selection', () => Promise.reject(new DOMException('cancelled', 'AbortError'))],
  ['rejected transport', () => Promise.reject(new Error('connection closed')), 'failed'],
]) {
  test(`${name} does not replace an earlier successful effort`, async t => {
    const lines = captureWarnings(t)
    const h = host(A)
    let ui = await mount(t, sessions(h))
    await ui.effort('High')
    h.next(reply)
    await ui.effort('Low')
    assert.deepEqual(h.calls.at(-1), { ...A, reasoningEffort: 'low' }, 'the unsuccessful path actually ran')
    await ui.expectSwitch(PLAIN, undefined)
    await ui.expectSwitch(A, 'high')
    ui = await ui.reload()
    await ui.expectSwitch(PLAIN, undefined)
    await ui.expectSwitch(A, 'high')
    assert.deepEqual(lines, warning ? [[`[t3-model-picker] purpose=effort stage=select code=${warning}`]] : [])
  })
}

test('model warnings keep catalog failures and selection refusals private even with a broken console', async t => {
  const lines = captureWarnings(t, true)
  const h = host(A)
  const resolver = {
    async readCatalog() { throw new Error('private directory') },
    async refreshCatalog() {},
  }
  h.next(() => ({ ok: false, error: { code: 'private/code', message: 'private\nBearer secret' } }))
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.model(B)
  assert.equal(ui.panels(), 1)
  assert.match(ui.doc.querySelector('.t3mp-toast').textContent, /Model selection failed/)
  assert.deepEqual(lines, [
    ['[t3-model-picker] purpose=availability stage=catalog code=failed'],
    ['[t3-model-picker] purpose=models stage=select code=refused'],
  ])
})

test('storage warnings omit keys, values and errors without disrupting in-memory favorites or model selection', async t => {
  const lines = captureWarnings(t)
  const h = host(PLAIN)
  let ui = await mount(t, sessions(h))
  await ui.open()
  await ui.click(ui.doc.querySelector('.t3mp-star'))
  const storage = ui.window.localStorage
  assert.equal(storage.length, 1)
  storage.setItem(storage.key(0), 'private invalid JSON')
  ui = await ui.reload()
  const fail = () => { throw new Error('private model\nAuthorization: secret') }
  t.mock.method(ui.window.Storage.prototype, 'setItem', fail)
  t.mock.method(ui.window.Storage.prototype, 'getItem', fail)
  await ui.open()
  await ui.click(ui.doc.querySelector('.t3mp-star'))
  assert.ok(ui.doc.querySelector('.t3mp-star-on'))
  await ui.expectSwitch(A, undefined)
  ui.window.dispatchEvent(new ui.window.StorageEvent('storage', { key: null }))
  assert.deepEqual(lines, [
    ['[t3-model-picker] purpose=favorites stage=read code=storage'],
    ['[t3-model-picker] purpose=favorites stage=write code=storage'],
    ['[t3-model-picker] purpose=effort stage=read code=storage'],
    ['[t3-model-picker] purpose=provider-icons stage=read code=storage'],
  ])
})

test('localStorage failure after Host success reports the unsaved effort without undoing the model selection', async t => {
  const lines = captureWarnings(t, true)
  const h = host(A)
  let ui = await mount(t, sessions(h))
  await ui.effort('High')
  const quota = t.mock.method(ui.window.Storage.prototype, 'setItem', () => {
    throw new ui.window.DOMException('Quota exceeded', 'QuotaExceededError')
  })
  try {
    await ui.effort('Low')
    assert.ok(quota.mock.callCount() > 0, 'storage really refused this write')
    assert.deepEqual(lines, [['[t3-model-picker] purpose=effort stage=write code=storage']])
    assert.deepEqual(h.directory.store.getSnapshot().current, { ...A, reasoningEffort: 'low' })
    assert.match(ui.triggers()[0].getAttribute('aria-label'), /Low/, 'selected effort remains in use')
    const notice = ui.doc.querySelector('.t3mp-toast')?.textContent ?? ''
    assert.match(notice, /remember|preference|stor(age|ed)|sav(e|ing)|persist/i,
      'the toast identifies persistence, not the accepted Host selection')
    assert.match(notice, /fail|not|cannot|couldn.t|unable|unsaved|denied|full|disabled/i,
      'the toast makes the failure explicit')
  } finally { quota.mock.restore() }
  await ui.expectSwitch(PLAIN, undefined)
  await ui.expectSwitch(A, 'high')
  ui = await ui.reload()
  await ui.expectSwitch(PLAIN, undefined)
  await ui.expectSwitch(A, 'high')
})

// Two valid, 64×64, RGB PNG fixtures. jsdom implements File, but not bitmap
// decoding or PNG canvas output. The shim recognizes these exact bytes only;
// upload handlers, header/size checks, persistence and rendering are real.
const RED = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC', 'base64')
const GREEN = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLu58QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ24Pbjs8OLsrFddAAAAAElFTkSuQmCC', 'base64')
const dataURL = png => `data:image/png;base64,${png.toString('base64')}`

function bitmapBoundary({ window }) {
  let attempts = 0
  const drawn = new WeakMap()
  window.createImageBitmap = async blob => {
    attempts++
    const bytes = Buffer.from(await blob.arrayBuffer())
    if (![RED, GREEN].some(f => f.equals(bytes))) throw new Error('invalid image data')
    return { width: 64, height: 64, bytes, close() {} }
  }
  const canvas = window.HTMLCanvasElement.prototype
  canvas.getContext = function () {
    return { drawImage: bitmap => drawn.set(this, bitmap.bytes) }
  }
  canvas.toDataURL = function () { return dataURL(drawn.get(this)) }
  return { attempts: () => attempts }
}

async function upload(ui, bytes, type = 'image/png', provider = A.provider) {
  await ui.settings()
  const editor = [...ui.doc.querySelectorAll('.t3mp-settings [data-t3mp-provider]')]
    .find(node => node.dataset.t3mpProvider === provider)
  const change = editor?.querySelector('button[data-t3mp-icon-change]')
  const input = editor?.querySelector('input[type="file"][data-t3mp-icon-file]')
  assert.ok(change && input, 'bundle editing controls available')
  let requested = false
  input.addEventListener('click', () => { requested = true }, { once: true })
  await ui.click(change)
  assert.ok(requested, 'Change icon actually requested a file')
  const file = new ui.window.File([bytes], 'provider-image', { type })
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await ui.act(async () => { input.dispatchEvent(new ui.window.Event('change', { bubbles: true })) })
  return editor.querySelector('[data-t3mp-icon-status]')
}

function expectGlyphs(ui, id, expected, ...locations) {
  const nodes = [...ui.doc.querySelectorAll('[data-t3mp-glyph]')].filter(n => n.dataset.t3mpGlyph === id)
  assert.ok(nodes.length, `visible glyphs for ${id}`)
  for (const location of locations) {
    assert.ok(nodes.some(node => node.closest(location)), `${id} has a glyph at ${location}`)
  }
  for (const glyph of nodes) {
    const images = [...glyph.querySelectorAll('img')]
    if (typeof expected === 'string') {
      assert.ok(glyph.hasAttribute('data-t3mp-unframed'))
      assert.equal(glyph.dataset.t3mpMark, expected, 'size by detected brand, not the provider’s display name or ID')
      assert.ok(images.length === 1 || images.length === 2, `${id} has one mark or a pair of theme variants`)
      for (const image of images) {
        const suffix = image.dataset.t3mpIconTheme ? `-${image.dataset.t3mpIconTheme}` : ''
        const reference = image.getAttribute('src')
        assert.match(reference, new RegExp(`^plugins/@wuzicangjie/dsh-t3-model-picker/assets/provider-icons/${expected}${suffix}-([a-f0-9]{12})\\.svg$`, 'u'))
        const bytes = readFileSync(createRequire(import.meta.url).resolve(reference.slice('plugins/'.length)))
        assert.match(bytes.toString(), /<svg\b/u)
        assert.doesNotMatch(bytes.toString(), /<(?:image|script|foreignObject)\b|data:image\//iu)
        assert.equal(reference.match(/-([a-f0-9]{12})\./u)[1], createHash('sha1').update(bytes).digest('hex').slice(0, 12))
      }
    } else if (expected) {
      assert.deepEqual(images.map(image => image.getAttribute('src')), [dataURL(expected)], `${id} uses its own image`)
      assert.equal(glyph.hasAttribute('data-t3mp-unframed'), false)
      assert.equal(glyph.hasAttribute('data-t3mp-mark'), false)
    } else {
      assert.equal(images.length, 0, `${id} uses no image`)
      assert.ok(glyph.textContent.trim(), `${id} has its fallback initials`)
    }
  }
}

async function searchFor(ui, text, input = ui.search()) {
  // Set the native input value, as typing would, not React's value tracker.
  const set = Object.getOwnPropertyDescriptor(ui.window.HTMLInputElement.prototype, 'value').set
  await ui.act(async () => {
    set.call(input, text)
    input.dispatchEvent(new ui.window.Event('input', { bubbles: true }))
  })
}

const optionalFailure = { id: 'other', name: 'Optional', message: 'Unstructured message' }

for (const [locale, trigger, path] of [
  ['zh', '设置模型', '设置 → 模型'],
  ['en', 'Set up models', 'Settings → Models'],
]) {
  test(`empty directory: ${locale} setup replaces the stale route and empty search`, async t => {
    const h = host({ provider: 'deepseek-official', model: 'deepseek-flash' })
    h.directory.publish({ groups: [], routable: false, failures: [optionalFailure] })
    const page = await boot({ directoryFor: () => h.directory, locale })
    t.after(async () => { await page.unmount(); page.dispose() })
    await page.render(1)
    const button = page.triggers()[0]
    await page.click(button)
    assert.equal(button.textContent, trigger)
    assert.doesNotMatch(button.outerHTML, /deepseek-/)
    const panel = page.window.document.querySelector('[role="dialog"]')
    assert.ok(panel.textContent.includes(path))
    assert.equal(page.window.getComputedStyle(panel).height, 'auto')
    assert.ok(!panel.querySelector('.t3mp-rail, input, .t3mp-empty, .t3mp-warning'))
    assert.ok(!panel.querySelector('details'))
    assert.ok(!panel.textContent.includes(optionalFailure.message))
    assert.equal(panel.querySelectorAll('.t3mp-setup .t3mp-retry').length, 1)
    assert.ok(panel.contains(page.window.document.activeElement))
    await page.press({ key: 'Escape' }, page.window.document.activeElement)
    assert.equal(page.panels(), 0)
    assert.deepEqual(h.calls, [])
  })
}

for (const dismissEarly of [false, true]) {
  test(`Escape closes the empty picker ${dismissEarly ? 'during' : 'after'} retry`, async t => {
    const h = host(A)
    h.directory.publish({ groups: [], routable: false, failures: [optionalFailure] })
    const pending = Promise.withResolvers()
    const resolver = {
      async readCatalog() {
        return { status: 'ready', value: { groups: [], failures: [optionalFailure], routableProviders: [] }, error: null }
      },
      async refreshCatalog() {
        h.directory.publish({ status: 'loading' })
        await pending.promise
        h.directory.publish({ status: 'ready' })
      },
    }
    const ui = await mount(t, sessions(h), [], undefined, { resolver })
    await ui.open()
    // Let the initial focus frame finish before activating Retry.
    await new Promise(resolve => ui.window.requestAnimationFrame(resolve))
    const panel = ui.doc.querySelector('.t3mp-panel')
    const retry = panel.querySelector('.t3mp-setup .t3mp-retry')
    // jsdom does not perform Tab or the default button activation for Enter.
    retry.focus()
    await ui.click(retry)
    assert.equal(h.directory.store.getSnapshot().status, 'loading')
    if (!dismissEarly) {
      await ui.act(async () => pending.resolve())
      assert.ok(panel.querySelector('.t3mp-setup .t3mp-retry'))
    }
    assert.ok(panel.contains(ui.doc.activeElement), 'retry keeps focus in the picker')
    await ui.press({ key: 'Escape' }, ui.doc.activeElement)
    assert.equal(ui.panels(), 0)
    if (dismissEarly) await ui.act(async () => pending.resolve())
    assert.ok(ui.doc.activeElement === ui.triggers()[0])
  })
}

test('only providers scroll: favorites and its divider stay outside the scrollport', async t => {
  const ui = await mount(t, sessions(host(A)))
  await ui.open()
  const rail = ui.doc.querySelector('.t3mp-rail')
  const [star, ...providers] = rail.querySelectorAll('button')
  const scroller = providers[0].parentElement
  assert.equal(star.dataset.t3mpRail, 'favorites')
  assert.equal(ui.window.getComputedStyle(scroller).overflowY, 'auto')
  assert.ok(providers.every(button => scroller.contains(button)))
  assert.ok(!scroller.contains(star))
  assert.ok(!scroller.contains(rail.querySelector('.t3mp-rail-divider')))
})

test('rail providers split the gap without extending past the first or last button', async t => {
  const h = host(A)
  h.directory.publish({ groups: [...groups, { ...groups[1], id: 'third', name: 'Third' }] })
  const ui = await mount(t, sessions(h))
  await ui.open()
  const rail = ui.doc.querySelector('.t3mp-rail-inner')
  assert.equal(ui.window.getComputedStyle(rail).gap, '2px')
  // jsdom has no pseudo-element layout. Resolve the same CSS on a child of each button.
  const sheet = ui.doc.querySelector('style[data-t3-model-picker]')
  sheet.textContent = sheet.textContent.replaceAll('::before', ' > .hit-probe')
  const hitBox = button => {
    const probe = button.appendChild(ui.doc.createElement('span'))
    probe.className = 'hit-probe'
    const style = ui.window.getComputedStyle(probe)
    if (style.position !== 'absolute') return null
    assert.match(style.content, /^(?:''|"")$/)
    return [style.top, style.right, style.bottom, style.left].map(parseFloat)
  }
  assert.deepEqual([...rail.children].map(hitBox), [
    [0, 0, -1, 0], [-1, 0, -1, 0], [-1, 0, 0, 0],
  ])
  assert.equal(hitBox(ui.rail('favorites')), null)
})

test('missing default opens a populated provider; favorites and search have distinct empty states', async t => {
  const h = host({ provider: 'removed', model: 'old' })
  h.directory.publish({ failures: [optionalFailure] })
  const ui = await mount(t, sessions(h))
  await ui.open()
  assert.ok(!ui.doc.querySelector('.t3mp-warning'))
  assert.ok(ui.doc.querySelector('[data-t3mp-row]'))
  await ui.click(ui.rail('favorites'))
  assert.match(ui.doc.querySelector('.t3mp-empty').textContent, /favorites/i)
  await searchFor(ui, 'no matching model')
  assert.equal(ui.doc.querySelector('.t3mp-empty').textContent, 'No models found')
})

test('related failures and actionable retries stay in the picker without unrelated diagnostics', async t => {
  const h = host(A)
  let reads = 0, refreshes = 0
  const currentFailure = { ...optionalFailure, id: A.provider, name: 'Current' }
  const activeFailure = { ...optionalFailure, id: B.provider, name: 'Active' }
  h.directory.publish({ failures: [optionalFailure, currentFailure, activeFailure] })
  const resolver = {
    async readCatalog() {
      reads++
      const snap = h.directory.store.getSnapshot()
      return { status: 'ready', value: { groups: snap.groups, failures: snap.failures, routableProviders: [A.provider, B.provider] }, error: null }
    },
    async refreshCatalog() { refreshes++ },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  const warnings = [...ui.doc.querySelectorAll('.t3mp-warning')].map(node => node.textContent)
  assert.deepEqual(warnings, ['Current failed to load: Unstructured messageRetry', 'Active failed to load: Unstructured messageRetry'])
  assert.ok(!ui.doc.querySelector('.t3mp-panel details'))
  await ui.click(ui.doc.querySelector('.t3mp-warning .t3mp-retry'))
  assert.deepEqual([reads, refreshes], [2, 1])
  await ui.act(async () => h.directory.publish({ groups: [], failures: [], status: 'error', error: 'offline' }))
  assert.match(ui.doc.querySelector('.t3mp-error').textContent, /offline/)
  assert.ok(!ui.doc.querySelector('.t3mp-setup'))
  await ui.click(ui.doc.querySelector('.t3mp-error .t3mp-retry'))
  assert.deepEqual([reads, refreshes], [3, 2])
})

test('cache settings disclose unrelated provider failures and retry only on request', async t => {
  const h = host({ provider: 'current', model: 'missing' })
  const favorite = { provider: 'starred', model: 'saved' }
  const failures = [optionalFailure, ...['current', 'starred', 'routable', A.provider].map(id => ({
    id, name: id, message: 'Related failure',
  }))]
  h.directory.publish({ failures })
  const value = { groups, failures, routableProviders: ['routable'] }
  const pending = Promise.withResolvers()
  let reads = 0, state = { status: 'ready', value, error: null }
  const resolver = {
    async readCatalog() { reads++; return state },
    async refreshCatalog() { state = await pending.promise },
  }
  const ui = await mount(t, sessions(h), [
    ['dsh.t3-model-picker.favorites.v1', JSON.stringify([favorite])],
  ], undefined, { resolver })
  await ui.open()
  await ui.settings()
  const panel = ui.doc.querySelector('.t3mp-panel')
  assert.ok(!panel.querySelector('details'))
  assert.ok(!panel.textContent.includes(optionalFailure.name))
  const warnings = [...panel.querySelectorAll('.t3mp-warning')].map(node => node.textContent)
  assert.deepEqual(warnings, failures.slice(1).map(failure => `${failure.name} failed to load: Related failureRetry`))
  const cache = ui.doc.querySelector('[data-t3mp-ttl]').closest('section')
  const details = cache.querySelector('details')
  assert.ok(details && !details.open)
  await ui.click(details.querySelector('summary'))
  assert.ok(details.open)
  assert.match(details.textContent, /Optional failed to load: Unstructured message/)
  assert.doesNotMatch(details.textContent, /Related failure/)
  await ui.settings('page', 'zh')
  assert.match(details.textContent, /Optional 加载失败：Unstructured message/)
  assert.equal(reads, 1, 'opening settings and disclosure reuse the catalog')
  const retry = details.querySelector('button')
  assert.equal(retry.textContent, '重试')
  await ui.click(retry)
  assert.ok(retry.disabled && cache.querySelector('[data-t3mp-refresh]').disabled)
  await ui.click(retry)
  assert.equal(reads, 1)
  await ui.act(async () => pending.resolve({ status: 'ready', value: { ...value, failures: [] }, error: null }))
  assert.ok(!cache.querySelector('details'))
  assert.equal(reads, 2)
})

const readyCatalog = (providers, catalogGroups = groups, failures = []) => ({
  status: 'ready',
  value: { groups: catalogGroups, failures, routableProviders: providers },
  error: null,
})

test('an external ready catalog restores favorites and settings without a new discovery', async t => {
  const h = host(A)
  let state = readyCatalog([A.provider], [groups[0]])
  let refreshes = 0
  const listeners = new Set()
  const resolver = {
    catalogState: {
      getSnapshot: () => state,
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    },
    async readCatalog() { return state },
    async refreshCatalog() { refreshes++ },
  }
  const ui = await mount(t, sessions(h), [['dsh.t3-model-picker.favorites.v1', JSON.stringify([B])]], undefined, { resolver })
  await ui.settings()
  await ui.open()
  const favorite = () => ui.doc.querySelector('button[data-t3mp-row]')
  assert.equal(favorite().disabled, true)
  const extra = { id: 'New', name: 'New', models: [{ id: 'extra', name: 'Extra' }] }
  await ui.act(async () => {
    state = readyCatalog([A.provider, B.provider, extra.id], [...groups, extra])
    h.directory.publish(state.value)
    for (const fn of listeners) fn()
  })
  assert.equal(favorite().disabled, false)
  assert.ok(ui.doc.querySelector('[data-t3mp-provider="New"]'))
  assert.equal(refreshes, 0)
})

function wakeClock(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  return async (ui, ms, suspended = false) => ui.act(async () => {
    if (suspended) t.mock.timers.setTime(Date.now() + ms)
    t.mock.timers.tick(suspended ? 0 : ms)
  })
}

// Step in ordinary foreground intervals so the wake detector does not see sleep.
async function advance(tick, ui, ms) {
  for (; ms > 0; ms -= 10000) await tick(ui, Math.min(ms, 10000))
}

test('TTL expires a shared ready catalog from the original read, never polls closed, and joins a late refresh', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  const delayed = Promise.withResolvers()
  let refreshes = 0, pending
  let cached = { groups, routableProviders: [A.provider], failures: [] }
  const resolver = {
    async readCatalog() {
      const value = await (pending ?? Promise.resolve(cached))
      return { status: 'ready', value, error: null }
    },
    async refreshCatalog() {
      refreshes++
      pending = delayed.promise.then(value => {
        pending = undefined
        h.directory.publish(value)
        return cached = value
      })
      await pending
    },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  const close = () => ui.click(ui.triggers()[0])
  await ui.open()
  await close()
  await advance(tick, ui, 299999)
  await ui.open()
  await close()
  await advance(tick, ui, 1000)
  assert.equal(refreshes, 0)
  await ui.open()
  assert.equal(refreshes, 1)
  assert.ok(ui.rail(A.provider))
  await close()
  await ui.open()
  assert.equal(refreshes, 1)
  await ui.act(async () => delayed.resolve({ groups: [], failures: [], routableProviders: [] }))
  assert.ok(!ui.rail(A.provider))
  assert.match(ui.triggers()[0].textContent, /Set up models/)
  await advance(tick, ui, 299999)
  assert.equal(refreshes, 1)
  await tick(ui, 1)
  assert.equal(refreshes, 2, 'an open menu refreshes a real empty result on schedule')
  assert.deepEqual(h.calls, [])
})

test('TTL uses 0.4 public refresh/read, rejects an error with a retained value, backs off and recovers', async t => {
  const tick = wakeClock(t)
  const warnings = captureWarnings(t)
  const h = host(A)
  const good = { groups, failures: [], routableProviders: [A.provider] }
  let state = { status: 'ready', value: good }
  let refreshes = 0, reads = 0, privateReads = 0, legacyLoads = 0
  h.directory.catalog = { refresh() { privateReads++ }, load() { privateReads++; return good } }
  h.directory.load = async () => { legacyLoads++ }
  const resolver = {
    async readCatalog() { reads++; return state },
    async refreshCatalog() {
      if (++refreshes === 1) {
        state = { status: 'error', error: 'private', value: { ...good, routableProviders: [] } }
      } else {
        state = { status: 'ready', value: { ...good, routableProviders: [A.provider, B.provider] } }
      }
    },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  assert.deepEqual([reads, privateReads, legacyLoads], [1, 0, 0])
  await advance(tick, ui, 300000)
  assert.deepEqual([reads, refreshes], [2, 1])
  assert.doesNotMatch(ui.rail(A.provider).title, /Unavailable/)
  assert.match(ui.rail(B.provider).title, /Unavailable/)
  await ui.click(ui.triggers()[0])
  await ui.open()
  await advance(tick, ui, 29999)
  assert.equal(refreshes, 1)
  await tick(ui, 1)
  assert.equal(refreshes, 2)
  assert.doesNotMatch(ui.rail(B.provider).title, /Unavailable/)
  assert.equal(privateReads, 0)
  assert.equal(legacyLoads, 0)
  assert.deepEqual(warnings, [['[t3-model-picker] purpose=availability stage=catalog code=failed']])
})

async function chooseTTL(ui, field, value) {
  field.focus()
  assert.ok(!(await ui.press({ key: 'Tab' }, field)).defaultPrevented)
  await ui.click(field)
  const rows = [...ui.doc.querySelectorAll('[role=menu] [role=menuitemradio]')]
  assert.deepEqual(rows.map(row => row.textContent),
    ['1 minute', '5 minutes', '15 minutes', '30 minutes', '60 minutes'])
  await ui.click(rows.find(row => row.textContent.startsWith(`${value} `)))
  assert.equal(field.getAttribute('aria-expanded'), 'false')
  assert.ok(ui.doc.activeElement === field)
}

test('bundle settings without a session: localized TTL, persisted choice and one immediate refresh with safe failure', async t => {
  const warnings = captureWarnings(t)
  const pending = Promise.withResolvers()
  let refreshes = 0
  const resolver = {
    async readCatalog() {
      return refreshes ? { status: 'error', value: null, error: 'private' }
        : { status: 'ready', value: { groups, routableProviders: [A.provider], failures: [] } }
    },
    async refreshCatalog() { refreshes++; await pending.promise },
  }
  let ui = await mount(t, sessions(host()), [], undefined, { resolver })
  assert.equal(ui.settingsKey, '@wuzicangjie/dsh-t3-model-picker')
  await ui.render(0)
  await ui.settings('summary')
  assert.ok(!ui.doc.querySelector('.t3mp-settings'))
  await ui.settings()
  const ttl = () => ui.doc.querySelector('[data-t3mp-ttl]')
  assert.equal(ttl().textContent, '5 minutes')
  assert.equal(ttl().getAttribute('aria-label'), 'Model list cache duration: 5 minutes')
  await chooseTTL(ui, ttl(), '1')
  ui = await ui.reload()
  await ui.render(0)
  await ui.settings('page', 'zh')
  assert.equal(ttl().textContent, '1 分钟')
  assert.equal(ttl().getAttribute('aria-label'), '模型列表缓存时间: 1 分钟')
  const button = ui.doc.querySelector('[data-t3mp-refresh]')
  assert.equal(button.textContent, '立即刷新')
  await ui.click(button)
  assert.ok(button.disabled)
  await ui.click(button)
  await ui.act(async () => pending.resolve())
  assert.equal(refreshes, 1)
  assert.match(ui.doc.querySelector('[role=alert]').textContent, /刷新失败/)
  assert.doesNotMatch(ui.doc.body.textContent, /private/)
  assert.equal(warnings.length, 1)
})

function providerToggle(ui, id) {
  const group = [...ui.doc.querySelectorAll('.t3mp-settings [data-t3mp-provider]')]
    .find(node => node.dataset.t3mpProvider === id)
  return group?.querySelector('button[aria-expanded]')
}

test('TTL menu focuses the checked duration and never commits navigation or re-selection', async t => {
  const key = 'dsh.t3-model-picker.catalog-ttl.v1'
  let reads = 0
  const resolver = {
    async readCatalog() { reads++; return readyCatalog([A.provider]) },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(host()), [[key, '15']], undefined, { resolver })
  const writes = t.mock.method(ui.window.Storage.prototype, 'setItem')
  await ui.settings()
  const field = ui.doc.querySelector('[data-t3mp-ttl]')
  assert.equal(field.tagName, 'BUTTON')
  assert.equal(field.type, 'button')
  assert.equal(field.getAttribute('aria-haspopup'), 'menu')
  assert.equal(field.getAttribute('aria-expanded'), 'false')
  const arrow = field.querySelector('svg')
  assert.equal(arrow?.getAttribute('aria-hidden'), 'true')
  assert.equal(ui.window.getComputedStyle(arrow).pointerEvents, 'none')

  for (const shiftKey of [false, true]) {
    await ui.click(field)
    assert.equal(field.getAttribute('aria-expanded'), 'true')
    const group = ui.doc.querySelector('[role=menu] [role=group]')
    assert.equal(group.getAttribute('aria-label'), 'Model list cache duration')
    const rows = [...group.querySelectorAll('button[role=menuitemradio]')]
    assert.ok(rows.every(row => row.type === 'button' && row.tabIndex === -1))
    assert.deepEqual(rows.map(row => row.getAttribute('aria-checked')), ['false', 'false', 'true', 'false', 'false'])
    assert.ok(ui.doc.activeElement === rows[2])
    for (const [key, index] of [['End', 4], ['ArrowDown', 0], ['ArrowUp', 4], ['Home', 0]]) {
      assert.ok((await ui.press({ key }, ui.doc.activeElement)).defaultPrevented)
      assert.ok(ui.doc.activeElement === rows[index])
      assert.equal(rows[2].getAttribute('aria-checked'), 'true')
    }
    // Native Tab traversal starts back at the trigger, not in the portal.
    assert.ok(!(await ui.press({ key: 'Tab', shiftKey }, ui.doc.activeElement)).defaultPrevented)
    assert.ok(ui.doc.activeElement === field)
    assert.equal(field.getAttribute('aria-expanded'), 'false')
  }
  await chooseTTL(ui, field, '15')
  assert.equal(writes.mock.callCount(), 0)
  await chooseTTL(ui, field, '60')
  assert.deepEqual(writes.mock.calls.map(call => call.arguments), [[key, '60']])
  assert.equal(reads, 1)
  await ui.press({ key: 'ArrowDown' }, field)
  assert.equal(ui.doc.activeElement.textContent, '60 minutes')
  assert.equal(ui.doc.activeElement.getAttribute('aria-checked'), 'true')
})

test('provider settings start folded, disambiguate duplicate names and keep icon actions independent', async t => {
  const h = host(PLAIN)
  const ui = await mount(t, sessions(h))
  bitmapBoundary(ui)
  await ui.settings()
  const headings = () => [...ui.doc.querySelectorAll('.t3mp-settings h3')].map(node => node.textContent)
  assert.deepEqual(headings(), [])
  assert.equal(ui.window.getComputedStyle(ui.doc.querySelector('.t3mp-settings')).gap, '24px')
  const toggle = providerToggle(ui, A.provider)
  assert.equal(toggle?.getAttribute('aria-expanded'), 'false')
  assert.match(toggle.textContent, /4/)
  assert.match(providerToggle(ui, B.provider).textContent, /relay/)
  assert.ok(toggle.querySelector('[data-t3mp-glyph]'))
  assert.ok(!ui.doc.querySelector('.t3mp-preference-list'))
  await upload(ui, RED)
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  await ui.click(ui.doc.querySelector('[data-t3mp-icon-reset]'))
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  await ui.click(toggle)
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  const rows = ui.doc.querySelectorAll('.t3mp-preference-list [data-t3mp-preference]')
  assert.equal(rows.length, 4)
  assert.match(rows[0].textContent, /shared/)
  assert.match(rows[1].textContent, /SHARED/)
  assert.equal(rows[2].textContent, 'Auto model')
  assert.match(rows[2].querySelector('[title*="auto"]').title, /Relay.*auto/)
  await ui.settings('page', 'zh')
  assert.deepEqual(headings(), [])
  await ui.click(toggle)
  assert.ok(!ui.doc.querySelector('[data-t3mp-preference]'))
  assert.deepEqual(h.calls, [])
})

test('model preferences manage exact legacy routes, orphaned favorites and efforts without selecting', async t => {
  const h = host(PLAIN)
  const gone = { provider: 'Offline', model: 'Retired' }
  const key = route => `dsh.t3-model-picker.effort.v1:${JSON.stringify([route.provider, route.model])}`
  let ui = await mount(t, sessions(h), [
    ['dsh.t3-model-picker.favorites.v1', JSON.stringify([B, gone])],
    [key(A), 'high'], [key(B), 'low'], [key(gone), 'custom'], ['dsh.t3-model-picker.effort.v1:bad', 'ignore'],
  ])
  await ui.settings('page', 'zh')
  for (const { provider } of [A, B, gone]) await ui.click(providerToggle(ui, provider))
  const row = route => [...ui.doc.querySelectorAll('[data-t3mp-preference]')]
    .find(node => node.dataset.t3mpPreference === JSON.stringify([route.provider, route.model]))
  const star = route => row(route).querySelector('[data-t3mp-favorite]')
  const clear = route => row(route).querySelector('[data-t3mp-clear]')
  assert.match(row(A)?.textContent ?? '', /推理强度：高/)
  assert.match(clear(A).getAttribute('aria-label'), /清除.*Relay.*shared/)
  assert.match(star(A).getAttribute('aria-label'), /添加收藏/)
  assert.ok(!clear(TWIN))
  assert.match(row(gone).textContent, /custom/)
  await ui.click(star(A))
  await ui.click(star(gone))
  await ui.click(clear(gone))
  assert.ok(!row(gone))
  await ui.click(clear(A))
  assert.ok(!clear(A))
  await ui.settings('page', 'en')
  assert.match(star(A).getAttribute('aria-label'), /Remove from favorites/)
  assert.match(row(B).textContent, /Reasoning effort: Low/)
  assert.equal(star(B).getAttribute('aria-pressed'), 'true')
  await ui.click(star(B))
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.directory.store.getSnapshot().current, PLAIN)
  ui = await ui.reload()
  await ui.open()
  assert.equal(ui.doc.querySelectorAll('[data-t3mp-row]').length, 1)
  await ui.expectSwitch(A, undefined)
  await ui.expectSwitch(B, 'low')
})

test('provider and model search temporarily expands matches, preserving manual folds and exact edits', async t => {
  const h = host(A)
  h.directory.publish({ groups: [groups[0], {
    id: 'remote-id', name: 'Cloud Fleet', models: [
      { id: 'path/id-7', name: 'Lumen' }, { id: 'path/id-8', name: 'Vision' },
    ],
  }] })
  const ui = await mount(t, sessions(h), [['dsh.t3-model-picker.effort.v1:["remote-id","path/id-7"]', 'high']])
  await ui.settings()
  const search = ui.doc.querySelector('.t3mp-settings input[type=search]')
  const rows = () => [...ui.doc.querySelectorAll('[data-t3mp-preference]')]
  const remote = () => providerToggle(ui, 'remote-id')
  await ui.click(providerToggle(ui, A.provider))
  await searchFor(ui, ' FLEET ', search)
  assert.equal(remote()?.getAttribute('aria-expanded'), 'true')
  assert.ok(!providerToggle(ui, A.provider))
  assert.equal(rows().length, 2)
  await ui.click(remote())
  assert.equal(rows().length, 0)
  await searchFor(ui, 'REMOTE-ID', search)
  assert.equal(rows().length, 2)
  await searchFor(ui, 'Lumen', search)
  assert.equal(rows().length, 1)
  await ui.click(rows()[0].querySelector('[data-t3mp-favorite]'))
  await searchFor(ui, 'id-7', search)
  assert.equal(rows().length, 1)
  await ui.click(ui.doc.querySelector('[data-t3mp-saved-only] input[type=checkbox]'))
  await ui.click(rows()[0].querySelector('[data-t3mp-clear]'))
  assert.equal(rows()[0].querySelector('[data-t3mp-favorite]').getAttribute('aria-pressed'), 'true')
  await searchFor(ui, '', search)
  assert.equal(rows().length, 1)
  await ui.click(rows()[0].querySelector('[data-t3mp-favorite]'))
  assert.equal(rows().length, 0)
  assert.match(ui.doc.body.textContent, /No favorites/)
  await ui.click(ui.doc.querySelector('[data-t3mp-saved-only] input[type=checkbox]'))
  assert.equal(remote().getAttribute('aria-expanded'), 'false')
  assert.equal(providerToggle(ui, A.provider).getAttribute('aria-expanded'), 'true')
  assert.equal(rows().length, 4)
  assert.deepEqual(h.calls, [])
})

test('provider pages bound large catalogs and survive a search across page boundaries', async t => {
  const h = host(A)
  const catalog = Array.from({ length: 37 }, (_, i) => ({
    id: `p${i}`, name: `Group ${i}`, models: [{ id: `id-${i}`, name: `Option ${i}` }],
  }))
  h.directory.publish({ groups: catalog })
  const ui = await mount(t, sessions(h))
  await ui.settings()
  const visible = () => [...ui.doc.querySelectorAll('[data-t3mp-provider]')].map(n => n.dataset.t3mpProvider)
  assert.ok(visible().length > 0 && visible().length <= 12)
  const prev = ui.doc.querySelector('[data-t3mp-prev]')
  const next = ui.doc.querySelector('[data-t3mp-next]')
  assert.ok(prev.disabled && !next.disabled)
  const seen = visible()
  while (!next.disabled && seen.length < catalog.length) {
    await ui.click(next)
    assert.ok(visible().length)
    seen.push(...visible())
  }
  assert.deepEqual(seen, catalog.map(group => group.id))
  assert.ok(next.disabled)
  await ui.click(providerToggle(ui, 'p36'))
  const search = ui.doc.querySelector('.t3mp-settings input[type=search]')
  await searchFor(ui, 'Option 0', search)
  assert.deepEqual(visible(), ['p0'])
  assert.ok(!ui.doc.querySelector('[data-t3mp-next]'))
  await searchFor(ui, '', search)
  assert.equal(providerToggle(ui, 'p36')?.getAttribute('aria-expanded'), 'true')
  await ui.settings('page', 'zh')
  const back = ui.doc.querySelector('[data-t3mp-prev]')
  assert.match(back.textContent, /上一页/)
  await ui.click(back)
  assert.ok(!providerToggle(ui, 'p36'))
  assert.deepEqual(h.calls, [])
})

test('keyboard navigation reaches virtual boundaries and returns focus after a preference disappears', async t => {
  const h = host(A)
  const models = Array.from({ length: 100 }, (_, i) => ({ name: `Model ${i}`, id: `item-${i}` }))
  h.directory.publish({ groups: [{ id: 'Many', name: 'Many', models }] })
  const ui = await mount(t, sessions(h), [['dsh.t3-model-picker.effort.v1:["Many","item-99"]', 'high']])
  await ui.settings()
  await ui.click(providerToggle(ui, 'Many'))
  const list = ui.doc.querySelector('.t3mp-preference-list')
  const active = () => ui.doc.activeElement
  const position = () => active().closest('[data-t3mp-preference]')?.getAttribute('aria-posinset')
  list.focus()
  await ui.press({ key: 'End' }, active())
  assert.equal(position(), '100')
  await ui.press({ key: 'ArrowUp' }, active())
  assert.equal(position(), '99')
  await ui.press({ key: 'Home' }, active())
  assert.equal(position(), '1')
  await ui.press({ key: 'PageDown' }, active())
  assert.equal(position(), '7')
  const search = ui.doc.querySelector('.t3mp-settings input[type=search]')
  await searchFor(ui, 'item-99', search)
  const clear = ui.doc.querySelector('[data-t3mp-clear]')
  clear.focus()
  await ui.click(clear)
  assert.ok(active().hasAttribute('data-t3mp-favorite'))
  await ui.click(active())
  const saved = ui.doc.querySelector('[data-t3mp-saved-only] input[type=checkbox]')
  await ui.click(saved)
  const star = ui.doc.querySelector('[data-t3mp-favorite]')
  star.focus()
  await ui.click(star)
  assert.ok(active() === saved)
  search.focus()
  await ui.press({ key: 'Escape', isComposing: true }, search)
  assert.equal(search.value, 'item-99')
  assert.ok((await ui.press({ key: 'Escape' }, search)).defaultPrevented)
  assert.equal(search.value, '')
  assert.ok(!(await ui.press({ key: 'Escape' }, search)).defaultPrevented)
  assert.deepEqual(h.calls, [])
})

test('settings search covers slug and display names as well as an offline icon without any models', async t => {
  const h = host(A)
  h.directory.publish({ groups: [{ id: 'acct', name: 'cloud-lab', models: [{ id: 'm', name: 'Model' }] }] })
  const ui = await mount(t, sessions(h), [
    ['dsh.t3-model-picker.provider-icons.v1', JSON.stringify([['Retired', dataURL(RED)]])],
  ])
  await ui.settings()
  const search = ui.doc.querySelector('.t3mp-settings input[type=search]')
  for (const name of ['cloud-lab', 'Cloud Lab']) {
    await searchFor(ui, name, search)
    const toggle = providerToggle(ui, 'acct')
    assert.equal(toggle?.getAttribute('aria-expanded'), 'true')
    assert.match(toggle.getAttribute('aria-label'), /Cloud Lab.*1 model$/)
    assert.ok(!providerToggle(ui, 'Retired'))
  }
  await searchFor(ui, 'retired', search)
  assert.ok(providerToggle(ui, 'Retired').disabled)
  await ui.click(ui.doc.querySelector('[data-t3mp-icon-reset]'))
  assert.ok(!providerToggle(ui, 'Retired'))
  assert.equal(ui.window.localStorage.getItem('dsh.t3-model-picker.provider-icons.v1'), null)
  assert.deepEqual(h.calls, [])
})

test('large preference lists stay bounded and can find saved models across the whole catalog', async t => {
  const h = host(A)
  const models = Array.from({ length: 500 }, (_, i) => ({ name: `Model ${i}`, id: `model-${i}` }))
  h.directory.publish({ groups: [{ id: 'Large', name: 'Large', models }] })
  const ui = await mount(t, sessions(h))
  await ui.settings()
  await ui.click(providerToggle(ui, 'Large'))
  const rows = () => ui.doc.querySelectorAll('[data-t3mp-preference]')
  const list = ui.doc.querySelector('.t3mp-preference-list')
  const rowHeight = parseFloat(rows()[0].style.height)
  assert.ok(rowHeight > 0)
  assert.equal(parseFloat(list.style.maxHeight), 6 * rowHeight)
  assert.ok(rows().length > 0 && rows().length < 30)
  assert.doesNotMatch(list.textContent, /Show more/)
  const scrollTo = async index => ui.act(async () => {
    list.scrollTop = index * rowHeight
    list.dispatchEvent(new ui.window.Event('scroll'))
  })
  // Negative overscroll (e.g. macOS rubber-banding) must clamp to row 0 without exceeding total height.
  for (const scrollTop of [-321, -401]) {
    await ui.act(async () => {
      list.scrollTop = scrollTop
      list.dispatchEvent(new ui.window.Event('scroll'))
    })
    const rendered = rows()
    assert.ok(rendered.length > 0 && rendered.length < 30, `negative scrollTop ${scrollTop} keeps rows mounted`)
    assert.equal(rendered[0].textContent, 'Model 0')
    const virtual = list.querySelector('.t3mp-virtual')
    assert.equal(parseFloat(virtual.style.paddingTop), 0)
    assert.equal(parseFloat(virtual.style.paddingBottom), (models.length - rendered.length) * rowHeight)
  }
  await scrollTo(246)
  assert.match(list.textContent, /Model 246/)
  assert.ok(rows().length < 30)
  await scrollTo(models.length - 6)
  assert.equal(rows()[rows().length - 1].textContent, 'Model 499')
  assert.equal(rows()[0].getAttribute('aria-setsize'), '500')
  assert.ok(rows().length < 30)
  const search = ui.doc.querySelector('.t3mp-settings input[type=search]')
  await searchFor(ui, 'MODEL-49', search)
  assert.equal(list.scrollTop, 0, 'searching resets scroll position without unmounting the list')
  assert.ok(list.isConnected)
  const matchedRow = [...rows()].find(node => node.textContent === 'Model 490')
  assert.ok(matchedRow)
  await searchFor(ui, 'MODEL-490', search)
  assert.equal(rows().length, 1)
  assert.ok(rows()[0] === matchedRow, 'incremental search reuses matching preference rows')
  await searchFor(ui, 'MODEL-499', search)
  assert.equal(rows().length, 1)
  await ui.click(rows()[0].querySelector('button'))
  await searchFor(ui, '', search)
  await ui.click(ui.doc.querySelector('[data-t3mp-saved-only] input[type=checkbox]'))
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /Model 499/)
  assert.deepEqual(h.calls, [])
})

test('the shared catalog obeys the chosen TTL and refreshes once across settings and two seats', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  let reads = 0, refreshes = 0
  const pending = Promise.withResolvers()
  const resolver = {
    async readCatalog() { reads++; return readyCatalog([A.provider]) },
    async refreshCatalog() { refreshes++; await pending.promise },
  }
  const ui = await mount(t, sessions(h, h), [], undefined, { resolver })
  await ui.settings()
  await chooseTTL(ui, ui.doc.querySelector('[data-t3mp-ttl]'), '1')
  await ui.open()
  await advance(tick, ui, 59000)
  await ui.click(ui.triggers()[0])
  await ui.open(1)
  assert.deepEqual([reads, refreshes], [1, 0])
  await tick(ui, 1000)
  assert.deepEqual([reads, refreshes], [1, 1])
  await ui.click(ui.doc.querySelector('[data-t3mp-refresh]'))
  await ui.click(ui.triggers()[1])
  await ui.open()
  assert.deepEqual([reads, refreshes], [1, 1])
  await ui.act(async () => pending.resolve())
  assert.deepEqual([reads, refreshes], [2, 1])
  await ui.click(ui.triggers()[0])
  await advance(tick, ui, 120000)
  assert.deepEqual([reads, refreshes], [2, 1], 'open settings alone never polls')
})

test('TTL joins a pending wake instead of forcing a competing refresh at reopen', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  let refreshes = 0
  const resolver = {
    async readCatalog() { return { status: 'ready', value: { groups, routableProviders: [A.provider] } } },
    async refreshCatalog() { refreshes++ },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.triggers()[0])
  await advance(tick, ui, 300000)
  await signal(ui, 'focus')
  await ui.open()
  await tick(ui, 500)
  assert.equal(refreshes, 1)
})

test('an initial 0.4 discovery error is retried with a forced refresh after a cooldown, not a cached error', async t => {
  const tick = wakeClock(t)
  captureWarnings(t)
  const h = host(A)
  let reads = 0, refreshes = 0
  const resolver = {
    async readCatalog() {
      reads++
      return refreshes ? { status: 'ready', value: { groups, routableProviders: [A.provider] } }
        : { status: 'error', value: null, error: 'private' }
    },
    async refreshCatalog() { refreshes++ },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await advance(tick, ui, 29999)
  assert.deepEqual([reads, refreshes], [1, 0])
  await tick(ui, 1)
  assert.deepEqual([reads, refreshes], [2, 1])
  assert.match(ui.rail(B.provider).title, /Unavailable/)
})

test('an outstanding selection stays locked even when the host refresh changes status', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  let refreshes = 0
  const resolver = {
    async readCatalog() { return { status: 'ready', value: { groups, routableProviders: [A.provider, B.provider] } } },
    async refreshCatalog() { refreshes++ },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await ui.act(async () => h.directory.publish({ status: 'ready', pending: B }))
  await advance(tick, ui, 300000)
  assert.equal(refreshes, 0)
  assert.ok(ui.doc.querySelector('[data-t3mp-row][aria-disabled=true]:not(:disabled)'))
  await ui.act(async () => h.directory.publish({ current: B, pending: null }))
  await tick(ui, 1500)
  assert.equal(refreshes, 1)
  assert.deepEqual(h.directory.store.getSnapshot().current, B)
  assert.deepEqual(h.calls, [])
})

test('closing the last settings view invalidates pending writes and does not leave refresh disabled', async t => {
  const delayed = Promise.withResolvers()
  let reads = 0
  const value = { groups, failures: [], routableProviders: [A.provider] }
  const resolver = {
    async readCatalog() {
      if (++reads === 2) return delayed.promise
      return { status: 'ready', value }
    },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(host()), [], undefined, { resolver })
  await ui.render(0)
  await ui.settings()
  const refresh = () => ui.doc.querySelector('[data-t3mp-refresh]')
  await ui.click(refresh())
  assert.ok(refresh().disabled)
  await ui.settings(null)
  await ui.settings()
  assert.ok(!refresh().disabled)
  await ui.act(async () => delayed.resolve({ status: 'ready', value: { ...value, groups: [] } }))
  assert.ok(ui.doc.querySelector('[data-t3mp-provider]'))
})

test('manual refresh confirms inside the same button and restarts the feedback timer', async t => {
  const tick = wakeClock(t)
  const ui = await mount(t, sessions(host()))
  await ui.settings()
  const button = ui.doc.querySelector('[data-t3mp-refresh]')
  const cache = button.closest('section')
  assert.equal(button.textContent, 'Refresh now')
  await ui.click(button)
  assert.equal(cache.childElementCount, 1, 'success must not insert a row above search')
  assert.equal(button.textContent, 'Refreshed')
  assert.equal(button.getAttribute('aria-label'), 'Refresh now')
  assert.ok(!button.disabled)
  await tick(ui, 1000)
  await ui.settings('page', 'zh')
  assert.equal(button.textContent, '已刷新')
  assert.equal(button.getAttribute('aria-label'), '立即刷新')
  await ui.click(button)
  await tick(ui, 1000)
  assert.equal(button.textContent, '已刷新', 'the first timeout cannot clear a later success')
  await tick(ui, 1000)
  assert.equal(button.textContent, '立即刷新')
  assert.equal(cache.childElementCount, 1)
})

test('an external catalog recovery does not confirm a failed manual refresh', async t => {
  const tick = wakeClock(t)
  captureWarnings(t)
  let state = readyCatalog([A.provider], groups)
  const resolver = {
    catalogState: {
      getSnapshot: () => state,
      subscribe(fn) { this.notify = fn; return () => { delete this.notify } },
    },
    async readCatalog() { return state },
    async refreshCatalog() { state = { status: 'error', value: null } },
  }
  const ui = await mount(t, sessions(host()), [], undefined, { resolver })
  await ui.settings()
  const button = ui.doc.querySelector('[data-t3mp-refresh]')
  await ui.click(button)
  await tick(ui, 3000)
  assert.match(ui.doc.querySelector('[role=alert]').textContent, /Refresh failed/)
  await ui.act(async () => {
    state = readyCatalog([A.provider], groups)
    resolver.catalogState.notify()
  })
  assert.ok(!ui.doc.querySelector('[role=alert]'))
  assert.equal(button.textContent, 'Refresh now')
})

test('a background recovery cannot confirm a failed or superseded manual refresh', async t => {
  const tick = wakeClock(t)
  const warnings = captureWarnings(t)
  const delayed = Promise.withResolvers()
  const value = { groups, routableProviders: [A.provider], failures: [] }
  let reads = 0
  const resolver = {
    async readCatalog() {
      reads++
      if (reads === 2) return { status: 'error', value: null, error: 'private' }
      if (reads === 4) return delayed.promise
      return { status: 'ready', value, error: null }
    },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(host()), [], undefined, { resolver })
  await ui.settings()
  const button = ui.doc.querySelector('[data-t3mp-refresh]')
  await ui.click(button)
  await tick(ui, 3000)
  assert.equal(button.textContent, 'Refresh now')
  assert.match(ui.doc.querySelector('[role=alert]')?.textContent ?? '', /Refresh failed/)
  assert.equal(warnings.length, 1)
  await signal(ui, 'online')
  await tick(ui, 500)
  assert.equal(reads, 3)
  assert.ok(!ui.doc.querySelector('[role=alert]'))
  assert.equal(button.textContent, 'Refresh now')
  await ui.click(button)
  assert.equal(button.textContent, 'Refreshing…')
  await signal(ui, 'online')
  await tick(ui, 500)
  assert.equal(reads, 5)
  assert.equal(button.textContent, 'Refresh now')
  await ui.act(async () => delayed.resolve({ status: 'ready', value, error: null }))
  assert.equal(button.textContent, 'Refresh now')
})

test('manual refresh distinguishes an incomplete shared reply from a successful empty catalog', async t => {
  const warnings = captureWarnings(t)
  const h = host(A)
  let i = 0
  const replies = [
    { groups, routableProviders: [A.provider, B.provider] },
    { routableProviders: [] },
    { groups: [], routableProviders: [] },
  ]
  const resolver = {
    async readCatalog() { return { status: 'ready', value: replies[i] } },
    async refreshCatalog() { i++ },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.settings()
  await ui.click(providerToggle(ui, A.provider))
  const refresh = ui.doc.querySelector('[data-t3mp-refresh]')
  await ui.click(refresh)
  assert.match(ui.doc.querySelector('[role=alert]')?.textContent ?? '', /Refresh failed/)
  assert.ok(ui.doc.querySelector('[data-t3mp-preference]'))
  assert.ok(!ui.triggers()[0].querySelector('.t3mp-badge'))
  await ui.click(refresh)
  assert.ok(!ui.doc.querySelector('[data-t3mp-preference]'))
  assert.ok(!ui.doc.querySelector('[data-t3mp-provider]'))
  assert.equal(refresh.textContent, 'Refreshed')
  assert.ok(!ui.doc.querySelector('[role=alert]'))
  assert.equal(warnings.length, 1)
})

test('bundle controls localize icon validation and storage errors, keeping the prior TTL and effort', async t => {
  const warnings = captureWarnings(t)
  const h = host(A)
  const ui = await mount(t, sessions(h), [['dsh.t3-model-picker.catalog-ttl.v1', '999']])
  await ui.settings('page', 'zh')
  const ttl = ui.doc.querySelector('[data-t3mp-ttl]')
  assert.equal(ttl.textContent, '5 分钟')
  const imageButton = ui.doc.querySelector('[data-t3mp-icon-change]')
  assert.match(imageButton.getAttribute('aria-label'), /更换.*图标/)
  assert.match(imageButton.title, /选择本地/)
  const error = await upload(ui, RED, 'text/plain')
  assert.match(error.textContent, /请选择/)
  await ui.settings('page', 'en')
  assert.match(error.textContent, /Choose a PNG/)
  await ui.effort('High')
  await ui.click(providerToggle(ui, A.provider))
  const clear = ui.doc.querySelector('[data-t3mp-clear]')
  assert.ok(clear)
  const fail = () => { throw new Error('private') }
  t.mock.method(ui.window.Storage.prototype, 'setItem', fail)
  t.mock.method(ui.window.Storage.prototype, 'removeItem', fail)
  await chooseTTL(ui, ttl, '30')
  assert.equal(ttl.textContent, '5 minutes')
  await ui.click(clear)
  assert.ok(ui.doc.querySelector('[data-t3mp-clear]'))
  assert.equal([...ui.doc.querySelectorAll('[role=alert]')].filter(n => /Could not save/.test(n.textContent)).length, 2)
  assert.doesNotMatch(ui.doc.body.textContent, /private/)
  assert.equal(warnings.length, 2)
  assert.equal(h.calls.length, 1)
})

test('foreground sleep wakes closed seats, refreshing both routes and the directory without a click', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  let reads = 0, refreshes = 0
  const freshGroups = [{ ...groups[0], models: [{ id: A.model, name: 'Fresh' }] }]
  const resolver = {
    async readCatalog() {
      reads++
      return refreshes ? readyCatalog([A.provider], freshGroups) : readyCatalog([])
    },
    async refreshCatalog() {
      refreshes++
      h.directory.publish({ groups: freshGroups })
    },
  }
  const ui = await mount(t, sessions(h, h), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.triggers()[0])
  assert.match(ui.triggers()[0].textContent, /Unavailable/)
  for (let i = 0; i < 6; i++) await tick(ui, 10000)
  assert.deepEqual([reads, refreshes], [1, 0], 'no network polling')
  await tick(ui, 90000, true)
  await tick(ui, 1000)
  assert.deepEqual([reads, refreshes], [2, 1], 'one refresh per shared catalog')
  for (const button of ui.triggers()) {
    assert.equal(button.querySelector('.t3mp-trigger-label').textContent, 'Fresh')
    assert.ok(!button.querySelector('.t3mp-badge'))
  }
  assert.equal(ui.panels(), 0)
  assert.deepEqual(h.calls, [])
})

async function signal(ui, ...names) {
  await ui.act(async () => {
    for (const name of names) {
      const target = ['visibilitychange', 'resume'].includes(name) ? ui.doc : ui.window
      target.dispatchEvent(new ui.window.Event(name))
    }
  })
}

test('wake refreshes a cached 0.4 catalog once; retry also invalidates the shared ready value', async t => {
  const tick = wakeClock(t)
  const first = host(A), second = host(B)
  let refreshes = 0
  let cached = { routableProviders: [], groups: [], failures: [optionalFailure] }
  for (const h of [first, second]) h.directory.publish(cached)
  const resolver = {
    async readCatalog() { return { status: 'ready', value: cached, error: null } },
    async refreshCatalog() {
      refreshes++
      cached = { routableProviders: [A.provider, B.provider], groups, failures: [] }
      for (const h of [first, second]) h.directory.publish(cached)
    },
  }
  const ui = await mount(t, sessions(first, second), [], undefined, { resolver })
  assert.equal(ui.triggers()[0].textContent, 'Set up models')
  await signal(ui, 'focus', 'pageshow', 'visibilitychange', 'resume')
  await tick(ui, 500)
  assert.match(ui.triggers()[0].title, /Twin model/)
  assert.match(ui.triggers()[1].title, /Twin model/)
  assert.equal(refreshes, 1)
  await ui.open()
  assert.ok(ui.doc.querySelector('[data-t3mp-row]'))
  await ui.act(async () => first.directory.publish({ groups: [], failures: [optionalFailure] }))
  const before = refreshes
  assert.ok(!ui.doc.querySelector('.t3mp-panel details'))
  await ui.click(ui.doc.querySelector('.t3mp-setup .t3mp-retry'))
  assert.equal(refreshes, before + 1)
  assert.ok(ui.doc.querySelector('[data-t3mp-row]'))
  assert.deepEqual(first.calls, [])
})

test('early wake before network retries failed reads and stale empty successes, then stops', async t => {
  const tick = wakeClock(t)
  const lines = captureWarnings(t)
  const h = host(A)
  let refreshes = 0, state = { status: 'error', value: null, error: 'transport' }
  const resolver = {
    async readCatalog() { return state },
    async refreshCatalog() {
      refreshes++
      if (refreshes === 1) {
        state = { status: 'error', value: null, error: 'transport' }
        return
      }
      const nextGroups = refreshes < 3 ? [] : groups
      const nextRoutes = refreshes < 3 ? [] : [A.provider]
      h.directory.publish({ groups: nextGroups })
      state = readyCatalog(nextRoutes, nextGroups)
    },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await signal(ui, 'online', 'focus', 'pageshow')
  await tick(ui, 500)
  assert.equal(refreshes, 1)
  for (let i = 0; i < 50; i++) await tick(ui, 1000)
  assert.equal(refreshes, 3)
  assert.match(ui.triggers()[0].title, /Twin model/)
  assert.equal(lines.length, 1)
})

test('wake attempts are bounded for signed-out users and stop on last seat unmount', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  h.directory.publish({ groups: [] })
  let reads = 0
  const resolver = {
    async readCatalog() { reads++; return readyCatalog([], []) },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await signal(ui, 'resume')
  for (let i = 0; i < 90; i++) await tick(ui, 1000)
  assert.ok(reads >= 2 && reads <= 4, `bounded retries: ${reads}`)
  await signal(ui, 'online')
  await tick(ui, 500)
  const before = reads
  await ui.render(0)
  await signal(ui, 'focus', 'online')
  for (let i = 0; i < 30; i++) await tick(ui, 1000)
  assert.equal(reads, before)
})

test('reset supersedes a stuck pre-sleep read and stale results cannot disable recovered rows', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  const old = Promise.withResolvers()
  let reads = 0
  const resolver = {
    async readCatalog() {
      reads++
      if (reads === 1) return readyCatalog([A.provider])
      if (reads === 2) return old.promise
      return readyCatalog([A.provider, B.provider])
    },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.triggers()[0])
  await advance(tick, ui, 300000)
  await ui.open()
  await ui.click(ui.rail(B.provider))
  const disabled = () => ui.doc.querySelector('[data-t3mp-row]').disabled
  assert.ok(disabled())
  await ui.emit('connection/reset')
  await signal(ui, 'online', 'focus')
  await tick(ui, 500)
  assert.equal(reads, 3)
  assert.ok(!disabled())
  await ui.act(async () => { old.resolve(readyCatalog([])); await old.promise })
  assert.ok(!disabled())
  await ui.click(ui.doc.querySelector('[data-t3mp-row]'))
  assert.deepEqual(h.calls, [B])
})

test('no unbounded requests on repeated wake while transport is wedged', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  let reads = 0
  const stuck = Promise.withResolvers()
  const resolver = {
    async readCatalog() { reads++; return stuck.promise },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  for (let i = 0; i < 20; i++) {
    await signal(ui, 'online', 'focus')
    await tick(ui, 2000)
  }
  assert.equal(reads, 2, 'allow one replacement for a pre-wake read')
  await ui.render(0)
  await ui.act(async () => { stuck.resolve(readyCatalog([])); await stuck.promise })
  await tick(ui, 5000)
  assert.equal(reads, 2)
})

test('a wake does not disturb an in-flight selection; recovery resumes after it', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  const request = Promise.withResolvers()
  h.next(() => request.promise)
  let refreshes = 0
  const resolver = {
    async readCatalog() { return readyCatalog([A.provider, B.provider]) },
    async refreshCatalog() { refreshes++ },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.model(B)
  assert.equal(h.directory.store.getSnapshot().status, 'selecting')
  await signal(ui, 'focus')
  await tick(ui, 500)
  assert.equal(refreshes, 0)
  await ui.act(async () => { request.resolve({ ok: true }); await request.promise })
  await tick(ui, 3000)
  assert.equal(refreshes, 1)
  assert.deepEqual(h.calls, [B])
  assert.deepEqual(h.directory.store.getSnapshot().current, B)
})

test('a stalled first wake read gets a bounded replacement even without another event', async t => {
  const tick = wakeClock(t)
  const stuck = Promise.withResolvers()
  const h = host(A)
  let reads = 0
  const resolver = {
    async readCatalog() {
      reads++
      if (reads === 1) return readyCatalog([])
      if (reads === 2) return stuck.promise
      return readyCatalog([A.provider])
    },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.triggers()[0])
  await signal(ui, 'focus')
  for (let i = 0; i < 35; i++) await tick(ui, 1000)
  assert.equal(reads, 3)
  assert.ok(!ui.triggers()[0].querySelector('.t3mp-badge'))
  await ui.act(async () => { stuck.resolve(readyCatalog([])); await stuck.promise })
  assert.ok(!ui.triggers()[0].querySelector('.t3mp-badge'))
})

test('provider and credential events refresh closed seats once, including when focus stays put', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  let reads = 0, refreshes = 0
  const resolver = {
    async readCatalog() { return readyCatalog(++reads === 1 ? [] : [A.provider]) },
    async refreshCatalog() { refreshes++ },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.triggers()[0])
  assert.ok(ui.triggers()[0].querySelector('.t3mp-badge'))
  for (const type of ['llm/models-updated', 'credentials/record-updated', 'credentials/reference-updated']) {
    await ui.emit(type)
  }
  await tick(ui, 500)
  assert.deepEqual([reads, refreshes], [2, 0])
  assert.ok(!ui.triggers()[0].querySelector('.t3mp-badge'))
})

test('a genuinely empty catalog without diagnostics still offers one retry', async t => {
  const h = host(A)
  h.directory.publish({ groups: [] })
  let refreshes = 0
  const resolver = {
    async readCatalog() { return readyCatalog(refreshes ? [A.provider] : [], refreshes ? groups : []) },
    async refreshCatalog() {
      if (++refreshes === 1) h.directory.publish({ groups })
    },
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  const retry = ui.doc.querySelectorAll('.t3mp-retry')
  assert.equal(retry.length, 1)
  await ui.click(retry[0])
  assert.ok(ui.doc.querySelector('[data-t3mp-row]:enabled'))
  assert.ok(ui.doc.activeElement === ui.search())
})

test('reopening while a read is pending shares the catalog RPC', async t => {
  const h = host(A)
  let reads = 0
  const pending = Promise.withResolvers()
  const resolver = {
    async readCatalog() { reads++; return pending.promise },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.triggers()[0])
  await ui.open()
  assert.equal(reads, 1)
  await ui.act(async () => { pending.resolve(readyCatalog([A.provider])); await pending.promise })
  assert.match(ui.rail(B.provider).title, /Unavailable/)
})

test('a directory fault after a refused selection still gets a catalog retry', async t => {
  captureWarnings(t)
  const h = host(A)
  h.next(refused)
  const ui = await mount(t, sessions(h))
  await ui.model(B)
  assert.ok(ui.doc.querySelector('.t3mp-toast'))
  await ui.act(async () => h.directory.publish({ status: 'loading' }))
  await ui.act(async () => h.directory.publish({ status: 'error', groups: [], error: 'host offline' }))
  assert.match(ui.doc.querySelector('.t3mp-error')?.textContent ?? '', /host offline/)
  assert.ok(ui.doc.querySelector('.t3mp-error .t3mp-retry'))
})

test('a background catalog refresh keeps existing rows and empty results in place', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.open()
  const list = ui.doc.querySelector('.t3mp-list')
  const oldRows = [...list.querySelectorAll('[data-t3mp-row]')]
  assert.ok(oldRows.length > 0)
  await ui.act(async () => h.directory.publish({ status: 'loading' }))
  assert.equal(ui.doc.querySelector('.t3mp-status')?.textContent ?? null, null, 'no loading block before cached rows')
  const refreshedRows = [...list.querySelectorAll('[data-t3mp-row]')]
  assert.equal(refreshedRows.length, oldRows.length)
  assert.ok(refreshedRows.every((row, i) => row === oldRows[i]), 'refresh preserves mounted rows')
  await ui.act(async () => h.directory.publish({ status: 'ready' }))
  await searchFor(ui, 'no matching model')
  const empty = list.querySelector('.t3mp-empty')
  assert.ok(empty)
  await ui.act(async () => h.directory.publish({ status: 'loading' }))
  assert.ok(list.querySelector('.t3mp-empty') === empty, 'the empty search result stays visible on refresh')
  await ui.act(async () => h.directory.publish({ status: 'error', error: 'catalog unavailable' }))
  assert.match(ui.doc.querySelector('.t3mp-error')?.textContent, /catalog unavailable/)
})

test('first-load UI appears only after the delay and only inside an empty list', async t => {
  const h = host(A)
  h.directory.publish({ groups: [], current: null, status: 'loading' })
  const ui = await mount(t, sessions(h))
  const { window } = ui
  const pending = new Map()
  let nextId = 0
  const set = window.setTimeout.bind(window)
  const clear = window.clearTimeout.bind(window)
  t.mock.method(window, 'setTimeout', (fn, delay, ...args) => {
    if (delay !== 200) return set(fn, delay, ...args)
    const id = --nextId
    pending.set(id, () => fn(...args))
    return id
  })
  t.mock.method(window, 'clearTimeout', id => { if (!pending.delete(id)) clear(id) })
  await ui.open()
  assert.doesNotMatch(ui.triggers()[0].textContent, /Loading models/)
  assert.equal(ui.doc.querySelector('.t3mp-status')?.textContent ?? null, null)
  assert.equal(pending.size, 1)
  await ui.act(async () => h.directory.publish({ groups, current: A, status: 'ready' }))
  assert.equal(pending.size, 0, 'a fast read cancels the pending message')
  assert.equal(ui.doc.querySelector('.t3mp-status'), null)
  await ui.act(async () => h.directory.publish({ groups: [], current: null, status: 'loading' }))
  const callbacks = [...pending.values()]
  assert.equal(callbacks.length, 1)
  pending.clear()
  await ui.act(async () => callbacks[0]())
  assert.equal(ui.doc.querySelector('.t3mp-list .t3mp-status[role="status"]')?.textContent, 'Loading models…')
  await ui.act(async () => h.directory.publish({ groups, current: A, status: 'ready' }))
  assert.equal(ui.doc.querySelector('.t3mp-status'), null)
})

test('availability warnings never echo remote codes or messages and keep the last catalog', async t => {
  const tick = wakeClock(t)
  const lines = captureWarnings(t)
  const replies = [
    () => readyCatalog([A.provider]),
    () => ({ status: 'error', value: null, error: 'private/code: private\nBearer secret' }),
    () => { throw new DOMException('cancelled', 'AbortError') },
    () => { throw new Error('private transport') },
  ]
  let index = 0
  const resolver = {
    async readCatalog() { return replies[index++]() },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(host(A)), [], undefined, { resolver })
  await ui.open()
  assert.match(ui.rail(B.provider).title, /Unavailable/)
  await ui.click(ui.triggers()[0])
  await advance(tick, ui, 300000)
  for (let i = 1; i < replies.length; i++) {
    await ui.open()
    assert.match(ui.rail(B.provider).title, /Unavailable/)
    await ui.click(ui.triggers()[0])
    await advance(tick, ui, 30000)
  }
  assert.deepEqual(lines, [
    ['[t3-model-picker] purpose=availability stage=catalog code=failed'],
    ['[t3-model-picker] purpose=availability stage=catalog code=failed'],
  ])
})

test('unavailable models retain their name and status when the badge collapses to an icon', async t => {
  const resolver = { async readCatalog() { return readyCatalog([]) }, async refreshCatalog() {} }
  const ui = await mount(t, sessions(host(A)), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.rail(A.provider))
  const row = ui.doc.querySelector('[data-t3mp-row][aria-checked=true]')
  for (const button of [ui.triggers()[0], row]) {
    assert.match(button.getAttribute('aria-label'), /Twin model.*Unavailable/)
    assert.match(button.title, /Unavailable/)
    const badge = button.querySelector('.t3mp-badge')
    assert.equal(badge.textContent, 'Unavailable')
    assert.ok(badge.querySelector('svg'), 'compact warning remains visible without the text')
  }
})

test('availability badges keep the last answer until a new one arrives', async t => {
  const tick = wakeClock(t)
  const h = host(A)
  const { promise, resolve } = Promise.withResolvers()
  let reads = 0
  const resolver = {
    async readCatalog() { return ++reads === 1 ? readyCatalog([A.provider]) : promise },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  assert.match(ui.rail(B.provider).title, /Unavailable/)
  await ui.click(ui.triggers()[0])
  await advance(tick, ui, 300000)
  await ui.open()
  assert.equal(reads, 2)
  assert.match(ui.rail(B.provider).title, /Unavailable/, 'refresh does not remove the badge temporarily')
  await ui.act(async () => { resolve(readyCatalog([A.provider, B.provider])); await promise })
  assert.doesNotMatch(ui.rail(B.provider).title, /Unavailable/)
})

test('compact rows still match provider names and Enter selects only a highlighted result', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.open()
  await ui.press({ key: 'Enter' }, ui.search())
  assert.deepEqual(h.calls, [], 'no invisible selection in the idle picker')
  await searchFor(ui, 'Relay')
  assert.ok(ui.doc.querySelector('.t3mp-section-name')?.textContent.includes('Relay'))
  assert.ok(ui.doc.querySelectorAll('.t3mp-main [data-t3mp-row]').length > 1, 'provider names still match')
  await searchFor(ui, 'Plain')
  const rows = [...ui.doc.querySelectorAll('.t3mp-main [data-t3mp-row]')]
  assert.equal(rows.length, 1)
  assert.equal(rows[0].getAttribute('aria-label'), 'Plain model · Relay')
  assert.equal(rows[0].textContent.includes('Relay'), false, 'provider is not repeated visually')
  assert.ok(rows[0].classList.contains('t3mp-row-active'), 'search highlights its first result')
  await ui.press({ key: 'Enter' }, ui.search())
  assert.deepEqual(h.calls, [PLAIN])
})

test('settings uploads and reset change only that provider across glyphs, open seats and reloads', async t => {
  const first = host(A), second = host(A)
  let ui = await mount(t, sessions(first, second))
  bitmapBoundary(ui)
  await ui.open()
  expectGlyphs(ui, A.provider, null, '.t3mp-trigger', '.t3mp-rail', '.t3mp-row')
  assert.ok(!ui.doc.querySelector('.t3mp-panel [data-t3mp-icon-change], .t3mp-panel input[type=file]'))
  assert.equal((await upload(ui, GREEN, 'image/png', B.provider))?.getAttribute('role'), 'status')
  await ui.open()
  await ui.click(ui.rail(B.provider))
  expectGlyphs(ui, B.provider, GREEN, '.t3mp-rail', '.t3mp-row')
  expectGlyphs(ui, A.provider, null, '.t3mp-trigger', '.t3mp-rail')
  await upload(ui, RED)
  await ui.open()
  expectGlyphs(ui, A.provider, RED, '.t3mp-trigger', '.t3mp-rail', '.t3mp-row', '.t3mp-settings')
  assert.equal(ui.triggers()[1].querySelector('img')?.src, dataURL(RED), 'the other mounted seat updates too')
  expectGlyphs(ui, B.provider, GREEN, '.t3mp-rail')
  await searchFor(ui, 'Twin')
  expectGlyphs(ui, A.provider, RED, '.t3mp-section-head', '.t3mp-row', '.t3mp-trigger')
  expectGlyphs(ui, B.provider, GREEN, '.t3mp-section-head', '.t3mp-row')
  ui = await ui.reload()
  await ui.open()
  expectGlyphs(ui, A.provider, RED, '.t3mp-trigger', '.t3mp-rail', '.t3mp-row')
  expectGlyphs(ui, B.provider, GREEN)
  await ui.settings()
  const reset = ui.doc.querySelector('.t3mp-settings button[data-t3mp-icon-reset]')
  assert.ok(reset, 'restore default action available')
  await ui.click(reset)
  await ui.open()
  expectGlyphs(ui, A.provider, null, '.t3mp-trigger', '.t3mp-rail', '.t3mp-row')
  expectGlyphs(ui, B.provider, GREEN)
  ui = await ui.reload()
  await ui.open()
  expectGlyphs(ui, A.provider, null)
  expectGlyphs(ui, B.provider, GREEN)
  assert.deepEqual([...first.calls, ...second.calls], [], 'editing icons never switches a model')
})

function hostIconRoute(entries, { dormant = [], unavailable } = {}) {
  function check(stage) {
    if (unavailable === stage) throw new Error('privateProvider\nAuthorization: secret')
    if (unavailable === 'abort') throw new DOMException('cancelled', 'AbortError')
  }
  let route
  applyHost({
    inject(deps, fn) {
      assert.deepEqual(deps, ['connection', 'llm', 'settings'])
      fn({
        effect(fn) { fn() },
        connection: { fetch: { register(value) { route = value; return () => {} } } },
        llm: {
          listProviders() {
            check('providers')
            return Object.keys(entries).filter(id => !dormant.includes(id)).map(id => ({ id }))
          },
          listConfigurableProviders() {
            check('configurable')
            return Object.keys(entries).map(provider => ({
              provider, settingsNs: 'profiles', settingsPath: ['providers', provider],
            }))
          },
        },
        settings: {
          describe(options) {
            assert.deepEqual(options, { redactSecrets: true })
            check('settings')
            return [{ ns: 'profiles', value: { providers: entries } }]
          },
        },
      })
    },
  })
  return route
}

test('DSH shows localized plugin names instead of the npm identifier', async () => {
  const { readFile } = await import('node:fs/promises')
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.name, '@wuzicangjie/dsh-t3-model-picker')
  for (const [locale, title] of Object.entries({ en: 'T3 Model Picker', zh: 'T3 模型选择器' })) {
    const url = import.meta.resolve(`${pkg.name}/locale/${locale}.json`)
    const { meta } = JSON.parse(await readFile(new URL(url), 'utf8'))
    assert.equal(meta?.title, title)
    assert.ok(meta.description.trim())
  }
})

test('the plugin list icon is exported and included in the package', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.ok(manifest.files.includes('icon.svg'))
  const svg = readFileSync(new URL(import.meta.resolve(`${manifest.name}/icon`)), 'utf8')
  assert.match(svg, /<svg\b[^>]*viewBox="0 0 36 36"/u)
})

test('the owner-only route returns only icon keys for active configured endpoints', async t => {
  const lines = captureWarnings(t)
  const route = hostIconRoute({
    primary: { baseURL: 'https://sample-user:sample-password@API.DEEPSEEK.COM./v1?sample-token=1', headers: { Authorization: 'sample-secret' } },
    secondary: { baseURL: 'https://model-123.api.baseten.co/environments/production/predict' },
    local: { baseURL: 'http://[::1]:1234/v1' },
    local2: { baseURL: 'http://127.16.0.1:11434/v1' },
    local3: { baseURL: 'http://localhost:11434/v1' },
    privateGateway: { baseURL: 'http://192.168.1.12:8000/v1' },
    misleading: { baseURL: 'https://api.deepseek.com.example.test/v1' },
    userInfo: { baseURL: 'https://openai.com@unknown.test' },
    invalid: { baseURL: 'not a URL' },
    wrongProtocol: { baseURL: 'ftp://api.openai.com' },
    dormant: { baseURL: 'https://api.openai.com/v1' },
  }, { dormant: ['dormant'] })
  assert.equal(route.path, '/api/dsh-t3-model-picker/provider-icons')
  assert.deepEqual(route.methods, ['GET'])
  const reply = await route.fetch()
  assert.equal(reply.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await reply.json(), [
    ['primary', 'deepseek'], ['secondary', 'baseten'], ['local', 'local-inference'],
    ['local2', 'local-inference'], ['local3', 'local-inference'],
  ])
  assert.deepEqual(await (await hostIconRoute({}).fetch()).json(), [])
  assert.deepEqual(lines, [], 'missing or unrecognized endpoints are normal')
})

test('Host warnings identify only the failing icon lookup stage and cannot break the 503', async t => {
  const lines = captureWarnings(t, true)
  const entries = { privateProvider: { baseURL: 'https://private.test/?key=secret' } }
  for (const unavailable of ['providers', 'configurable', 'settings', 'abort']) {
    const reply = await hostIconRoute(entries, { unavailable }).fetch()
    assert.equal(reply.status, 503)
    assert.equal(reply.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await reply.json(), [])
  }
  assert.deepEqual(lines, [
    ['[t3-model-picker] purpose=provider-icons stage=providers code=unavailable'],
    ['[t3-model-picker] purpose=provider-icons stage=configurable code=unavailable'],
    ['[t3-model-picker] purpose=provider-icons stage=settings code=unavailable'],
  ])
})

test('an aborted icon request keeps the 503 but silences an ordinary provider error', async t => {
  const lines = captureWarnings(t)
  const route = hostIconRoute({}, { unavailable: 'providers' })
  const url = new URL(route.path, 'http://localhost')
  const reply = await route.fetch(new Request(url, { signal: AbortSignal.abort() }))
  assert.equal(reply.status, 503)
  assert.equal(reply.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await reply.json(), [])
  assert.deepEqual(lines, [])

  await route.fetch(new Request(url))
  assert.deepEqual(lines, [['[t3-model-picker] purpose=provider-icons stage=providers code=unavailable']])
})

test('icon hint warnings skip absent routes and cancelled fetches, and still allow retries', async t => {
  const lines = captureWarnings(t)
  const replies = [
    () => new Response(null, { status: 403 }),
    () => new Response(null, { status: 404 }),
    () => { throw new DOMException('cancelled', 'AbortError') },
    () => { throw new Error('private request URL') },
    () => Response.json({ private: 'invalid' }),
    () => Response.json([[A.provider, 'deepseek']]),
  ]
  let index = 0
  const ui = await mount(t, sessions(host(A)), [], async () => replies[index++]())
  // The initial fetch happens on mount. Each subsequent open retries once.
  for (let i = 1; i < replies.length; i++) {
    await ui.open()
    await ui.click(ui.triggers()[0])
  }
  expectGlyphs(ui, A.provider, 'deepseek', '.t3mp-trigger')
  assert.deepEqual(lines, [
    ['[t3-model-picker] purpose=provider-icons stage=fetch code=failed'],
    ['[t3-model-picker] purpose=provider-icons stage=fetch code=failed'],
  ])
})

test('hostname hints and local aliases supply bundled icons everywhere without writing browser preferences', async t => {
  const routes = [
    ['cloud-a', 'Private name', 'deepseek', 'https://api.deepseek.com/v1'],
    ['cloud-b', 'OpenAI', 'deepseek', 'https://api.deepseek.com/anthropic/v1'],
    ['work-openai', 'OpenAI', 'chatgpt'],
    ['baseten', 'Other name', 'baseten'],
    ['lithos', 'Lithos AI', 'lithosai'],
    ['code-go', 'OpenCode Go', 'opencode-go'],
    ['radiance', 'Radiance', 'radiance', 'http://localhost:3000/v1'],
    ['hosted-local', 'LM Studio', 'local-inference'],
    ['desktop', 'My desktop', 'local-inference', 'http://127.0.0.1:1234/v1'],
    ['unknown', 'Not DeepSeek', null],
  ]
  const h = host({ provider: 'cloud-a', model: 'only' })
  h.directory.publish({ groups: routes.map(([id, name]) => ({ id, name, models: [{ id: 'only', name: 'Test model' }] })) })
  const route = hostIconRoute(Object.fromEntries(routes.map(([id, , , baseURL]) => [id, { baseURL }])))
  let reads = 0
  const ui = await mount(t, sessions(h), [], path => {
    assert.equal(path, 'api/dsh-t3-model-picker/provider-icons', 'only the mount-relative Host route is read')
    reads++
    return route.fetch()
  })
  await ui.open()
  for (const [id, , icon] of routes) expectGlyphs(ui, id, icon, '.t3mp-rail')
  await searchFor(ui, 'Test model')
  for (const [id, , icon] of routes) expectGlyphs(ui, id, icon, '.t3mp-section-head', '.t3mp-row')
  expectGlyphs(ui, 'cloud-a', 'deepseek', '.t3mp-trigger')
  assert.equal(reads, 1)
  assert.equal(ui.window.localStorage.length, 0)
})

test('OpenRouter appears by name or endpoint with official purple and green SVG variants', async t => {
  const h = host({ provider: 'relay-router', model: 'only' })
  const names = [['relay-router', 'Private alias'], ['custom-router', 'Open Router']]
  h.directory.publish({ groups: names.map(([id, name]) => ({ id, name, models: [{ id: 'only', name: 'Router model' }] })) })
  const route = hostIconRoute({ 'relay-router': { baseURL: 'https://openrouter.ai/api/v1' } })
  const ui = await mount(t, sessions(h), [], () => route.fetch())
  await ui.open()
  for (const [id] of names) {
    const glyph = ui.rail(id).querySelector('[data-t3mp-unframed]')
    assert.ok(glyph, `${id} resolves to a badge without a tile`)
    for (const [theme, color] of [['light', '#7624F4'], ['dark', '#C8FF00']]) {
      const img = glyph.querySelector(`[data-t3mp-icon-theme="${theme}"]`)
      const src = img?.getAttribute('src')
      const match = src?.match(new RegExp(`openrouter-${theme}-([a-f0-9]{12})\\.svg$`, 'u'))
      assert.ok(match, `${id}: published ${theme} SVG`)
      const bytes = readFileSync(createRequire(import.meta.url).resolve(src.slice('plugins/'.length)))
      assert.equal(match[1], createHash('sha1').update(bytes).digest('hex').slice(0, 12))
      assert.ok(bytes.toString().includes(`fill="${color}"`))
      assert.doesNotMatch(bytes.toString(), /<(?:image|script|foreignObject)\b/u)
    }
  }
  const glyph = ui.triggers()[0].querySelector('[data-t3mp-unframed]')
  for (const img of [...glyph.querySelectorAll('img')]) {
    await ui.act(async () => img.dispatchEvent(new ui.window.Event('error')))
  }
  assert.equal(glyph.querySelector('img'), null, 'both failed images fall back to initials')
  assert.equal(glyph.hasAttribute('data-t3mp-unframed'), false)
})

test('a manual image overrides the automatic icon; load failures and reset fall back without changing the provider', async t => {
  const lines = captureWarnings(t)
  const h = host({ provider: 'deepseek', model: 'only' })
  h.directory.publish({ groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'only', name: 'One' }] }] })
  const ui = await mount(t, sessions(h), [], async () => Response.json([], { status: 503 }))
  assert.deepEqual(lines, [['[t3-model-picker] purpose=provider-icons stage=fetch code=failed']])
  bitmapBoundary(ui)
  await ui.open()
  expectGlyphs(ui, 'deepseek', 'deepseek')
  await upload(ui, RED, 'image/png', 'deepseek')
  expectGlyphs(ui, 'deepseek', RED)
  const trigger = ui.triggers()[0]
  const failImage = () => ui.act(async () => {
    trigger.querySelector('img').dispatchEvent(new ui.window.Event('error'))
  })
  await failImage()
  assert.match(trigger.querySelector('img')?.src, /deepseek-[a-f0-9]+\.svg$/u)
  await failImage()
  assert.ok(!trigger.querySelector('img'), 'a failed bundled image falls through to initials')
  await ui.click(ui.doc.querySelector('button[data-t3mp-icon-reset]'))
  expectGlyphs(await ui.reload(), 'deepseek', 'deepseek', '.t3mp-trigger')
  assert.deepEqual(h.calls, [])
})

test('provider IDs named favorites or effort can still edit their own icon', async t => {
  const h = host(A)
  const reserved = ['favorites', 'effort'].map(id => ({
    id, name: `Provider ${id}`, models: [{ id: 'only', name: `Model from ${id}` }],
  }))
  h.directory.publish({ groups: [...groups, ...reserved] })
  const ui = await mount(t, sessions(h))
  bitmapBoundary(ui)
  await ui.open()
  for (const [index, provider] of reserved.entries()) {
    const railButton = [...ui.doc.querySelectorAll('[role="toolbar"] button')]
      .find(b => b.getAttribute('aria-label') === provider.name)
    assert.ok(railButton, `rail contains provider ${provider.id}`)
    await ui.click(railButton)
    const png = index ? GREEN : RED
    await upload(ui, png, 'image/png', provider.id)
    await ui.open()
    await ui.click([...ui.doc.querySelectorAll('[role="toolbar"] button')]
      .find(b => b.getAttribute('aria-label') === provider.name))
    expectGlyphs(ui, provider.id, png, '.t3mp-rail', '.t3mp-row')
  }
  expectGlyphs(ui, 'favorites', RED, '.t3mp-rail')
  expectGlyphs(ui, A.provider, null, '.t3mp-trigger')
})

test('oversize, mislabeled, corrupt and unwritable replacements leave the original icon on screen and on reload', async t => {
  const lines = captureWarnings(t, true)
  let ui = await mount(t, sessions(host(A)))
  const codec = bitmapBoundary(ui)
  await ui.open()
  await upload(ui, RED)
  expectGlyphs(ui, A.provider, RED)
  const changedIHDR = (width, height) => {
    const bytes = Buffer.from(GREEN)
    bytes.writeUInt32BE(width, 16)
    bytes.writeUInt32BE(height, 20)
    return bytes
  }
  for (const [name, bytes, type, expectDecode] of [
    ['file > 2 MiB', Buffer.concat([GREEN, Buffer.alloc(2 * 1024 * 1024)]), 'image/png', false],
    ['too wide', changedIHDR(4097, 1), 'image/png', false],
    ['over 4 megapixels', changedIHDR(2001, 2000), 'image/png', false],
    ['unsupported MIME', GREEN, 'text/plain', false],
    ['content does not match MIME', GREEN, 'image/jpeg', false],
    ['missing raster signature', Buffer.from('not a png'), 'image/png', false],
    ['valid header but damaged pixels', GREEN.subarray(0, 40), 'image/png', true],
  ]) {
    const before = codec.attempts()
    const notice = await upload(ui, bytes, type)
    assert.equal(notice?.getAttribute('role'), 'alert', `${name} reports failure`)
    assert.ok(notice.textContent.trim(), `${name} gives feedback`)
    assert.equal(codec.attempts() - before, Number(expectDecode), `${name}: decoder boundary`)
    expectGlyphs(ui, A.provider, RED)
  }
  const quota = t.mock.method(ui.window.Storage.prototype, 'setItem', () => {
    throw new ui.window.DOMException('Quota exceeded', 'QuotaExceededError')
  })
  try {
    const notice = await upload(ui, GREEN)
    assert.ok(quota.mock.callCount() > 0, 'valid replacement reached persistence')
    assert.deepEqual(lines, [['[t3-model-picker] purpose=provider-icons stage=write code=storage']])
    assert.equal(notice?.getAttribute('role'), 'alert', 'quota failure is reported')
    expectGlyphs(ui, A.provider, RED)
  } finally { quota.mock.restore() }
  ui = await ui.reload()
  await ui.open()
  expectGlyphs(ui, A.provider, RED, '.t3mp-trigger', '.t3mp-rail', '.t3mp-row')
})

test('the toggle chord checks layout only for candidates in priority order', async t => {
  const ui = await mount(t, sessions(host(A), host(B), host(PLAIN)))
  const roots = [...ui.doc.querySelectorAll('.t3mp-root')]
  const checked = []
  roots.forEach((root, i) => {
    root.getClientRects = () => { checked.push(i); return i === 2 ? [] : [{}] }
  })
  const toggle = () => ui.press({ ctrlKey: true, shiftKey: true, key: 'M' })
  await ui.press({ key: 'a' })
  assert.deepEqual(checked, [])
  await toggle()
  assert.equal(ui.triggers()[1].getAttribute('aria-expanded'), 'true')
  assert.deepEqual(checked, [2, 1])
  checked.length = 0
  await toggle()
  assert.equal(ui.panels(), 0)
  assert.deepEqual(checked, [1])
})

test('effort changes refresh the trigger without looking up the same route again', async t => {
  const h = host(A)
  const { groups } = h.directory.store.getSnapshot()
  let reads = 0
  Object.defineProperty(groups[0].models[0], 'id', { get() { reads += 1; return A.model } })
  const ui = await mount(t, sessions(h))
  reads = 0
  await ui.act(async () => h.directory.publish({ current: { ...A, reasoningEffort: 'high' } }))
  assert.match(ui.triggers()[0].title, /Twin model · High/)
  assert.equal(reads, 0)
  await ui.act(async () => h.directory.publish({ current: PLAIN }))
  assert.match(ui.triggers()[0].title, /Plain model/)
})

test('opening a provider leaves other model lists untouched until needed', async t => {
  const h = host(A)
  const { groups } = h.directory.store.getSnapshot()
  let reads = 0
  const other = groups[1].models[0]
  Object.defineProperty(other, 'id', { get() { reads += 1; return B.model } })
  const ui = await mount(t, sessions(h))
  await ui.open()
  assert.equal(reads, 0)
  await ui.click(ui.rail(B.provider))
  assert.ok(reads > 0)
  await searchFor(ui, 'twin')
  const rows = [...ui.doc.querySelectorAll('.t3mp-main button[data-t3mp-row]')]
  assert.deepEqual(rows.map(row => row.dataset.t3mpIndex), ['0', '1', '2'])
  await ui.press({ ctrlKey: true, key: '3' }, ui.search())
  assert.deepEqual(h.calls, [B])
})

test('search ranking preserves tiered scores, favorites boost, non-ASCII and highlight resets', async t => {
  const h = host({ provider: 'alpha', model: 'm1' })
  h.directory.publish({
    groups: [
      {
        id: 'alpha',
        name: 'alpha_hub',
        models: [
          { id: 'm1', name: 'x'.repeat(80) + 'xyz', description: 'x a y b z fuzzy bait' },
          { id: 'm2', name: 'foo_bar-baz/qux', description: 'boundary test' },
          { id: 'm3', name: 'sonnet', description: 'exact name' },
          { id: 'm4', name: 'sonnet-pro', description: 'prefix name' },
          { id: 'm5', name: 'DeepSeek-R1 中文', description: '日本語 support' },
        ],
      },
      {
        id: 'beta',
        name: 'Beta',
        models: [
          { id: 'b1', name: 'my-sonnet', description: 'boundary match' },
          { id: 'b2', name: 'super_sonnet_extra', description: 'longer boundary' },
        ],
      },
      {
        id: 'p',
        name: 'P',
        models: [
          { id: 'm-gap', name: 'A', description: '   BC' },
          { id: 'm-tight', name: 'AB', description: 'C' },
        ],
      },
    ],
  })
  const ui = await mount(t, sessions(h))
  await ui.open()
  await searchFor(ui, 'sonnet')
  const names = [...ui.doc.querySelectorAll('button[data-t3mp-row] .t3mp-row-name')].map(n => n.textContent)
  assert.deepEqual(names.slice(0, 2), ['sonnet', 'sonnet-pro'], 'exact beats prefix')
  assert.equal(Number(ui.doc.querySelector('.t3mp-row-active')?.dataset.t3mpIndex), 0)
  // Arrow to row 1, then type trailing space: normalized query is unchanged, highlight must still reset to row 0.
  await ui.press({ key: 'ArrowDown' }, ui.search())
  assert.equal(Number(ui.doc.querySelector('.t3mp-row-active')?.dataset.t3mpIndex), 1)
  await searchFor(ui, 'sonnet ')
  const active = [...ui.doc.querySelectorAll('.t3mp-row-active')]
  assert.equal(active.length, 1)
  assert.equal(Number(active[0].dataset.t3mpIndex), 0, 'trailing space resets active highlight to first result')
  // Non-ASCII and long-string includes vs fuzzy tie-break.
  await searchFor(ui, '中文')
  assert.deepEqual(
    [...ui.doc.querySelectorAll('button[data-t3mp-row] .t3mp-row-name')].map(n => n.textContent),
    ['DeepSeek-R1 中文'],
  )
  await searchFor(ui, 'xyz')
  assert.equal(ui.doc.querySelectorAll('button[data-t3mp-row]').length, 1)
  // Outside mousedown closes and clears query for next open.
  await ui.act(async () => {
    ui.doc.body.dispatchEvent(new ui.window.MouseEvent('mousedown', { bubbles: true }))
  })
  assert.equal(ui.panels(), 0)
  await ui.open()
  assert.equal(ui.search().value, '', 'query resets after outside click close')
  // Cross-field fuzzy matching preserves original inter-field whitespace penalties and Ctrl+1 order.
  await searchFor(ui, 'abc')
  assert.deepEqual(
    [...ui.doc.querySelectorAll('button[data-t3mp-row] .t3mp-row-name')].map(n => n.textContent),
    ['AB', 'A'],
  )
  await ui.press({ ctrlKey: true, key: '1' }, ui.search())
  assert.deepEqual(h.calls.at(-1), { provider: 'p', model: 'm-tight' })
})

test('picker exposes a sibling favorite, keeps delegated hover and roves the focused action', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.open()
  const rows = [...ui.doc.querySelectorAll('.t3mp-main button[data-t3mp-row]')]
  const stars = [...ui.doc.querySelectorAll('.t3mp-star')]
  assert.equal(stars[0].tagName, 'BUTTON')
  assert.equal(stars.length, rows.length)
  assert.ok(rows[0].nextElementSibling === stars[0])
  assert.ok(rows[0].closest('[role=menu]'))
  assert.equal(rows[0].getAttribute('aria-keyshortcuts'), 'Control+1')
  assert.equal(rows[0].querySelector('kbd')?.textContent, 'Ctrl+1')
  assert.equal(stars[0].getAttribute('role'), 'menuitemcheckbox')
  assert.match(stars[0].getAttribute('aria-label'), /Twin model/)
  assert.equal(stars[0].getAttribute('aria-checked'), 'false')
  assert.equal(stars[0].tabIndex, 0)
  assert.equal(stars[1].tabIndex, -1)
  await ui.act(async () => {
    rows[1].dispatchEvent(new ui.window.MouseEvent('pointermove', { bubbles: true }))
    rows[1].dispatchEvent(new ui.window.MouseEvent('pointerout', { bubbles: true, relatedTarget: stars[1] }))
  })
  assert.ok(rows[1].classList.contains('t3mp-row-active'))
  await ui.act(async () => {
    stars[0].querySelector('svg').dispatchEvent(new ui.window.MouseEvent('pointermove', { bubbles: true }))
  })
  assert.ok(rows[0].classList.contains('t3mp-row-active'))
  stars[0].focus()
  await ui.press({ key: 'ArrowDown' }, stars[0])
  assert.ok(ui.doc.activeElement === stars[1])
  assert.equal(stars[1].tabIndex, 0)
  await ui.click(stars[1])
  assert.ok(ui.doc.activeElement === stars[1], 'focus follows the reordered favorite')
  assert.equal(stars[1].tabIndex, 0)
  assert.equal(stars[1].getAttribute('aria-checked'), 'true')
  assert.equal(stars[0].getAttribute('aria-checked'), 'false')
  assert.deepEqual(h.calls, [])
  await ui.click(ui.rail('favorites'))
  const only = ui.doc.querySelector('.t3mp-star')
  only.focus()
  await ui.click(only)
  assert.ok(ui.doc.activeElement === ui.search(), 'removing the last favorite restores search focus')
  assert.equal(ui.panels(), 1)
  assert.deepEqual(h.calls, [])
})

test('mixed search skips disabled providers without switching the focused action', async t => {
  const h = host({ provider: 'A', model: 'match' })
  const customGroups = ['A', 'B', 'C'].map(id => ({
    id, name: id, models: [{ id: 'match', name: `Match ${id}` }],
  }))
  h.directory.publish({ groups: customGroups })
  const resolver = {
    async readCatalog() { return readyCatalog(['A', 'C'], customGroups) },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await searchFor(ui, 'match')
  const [a, b, c] = ui.doc.querySelectorAll('button[data-t3mp-row]')
  assert.ok(!a.disabled && b.disabled && !c.disabled)
  const arrow = key => ui.press({ key }, ui.doc.activeElement)
  a.nextElementSibling.focus()
  assert.ok(!(await ui.press({ key: '2', ctrlKey: true }, ui.doc.activeElement)).defaultPrevented)
  await arrow('ArrowDown')
  assert.ok(ui.doc.activeElement === c.nextElementSibling, 'skip B and focus the C star')
  await arrow('ArrowDown')
  assert.ok(ui.doc.activeElement === a.nextElementSibling, 'wrap to the A star')
  await arrow('ArrowUp')
  await ui.click(ui.doc.activeElement)
  assert.equal(c.nextElementSibling.getAttribute('aria-checked'), 'true')
  assert.deepEqual(h.calls, [])
  c.focus()
  await arrow('ArrowDown')
  assert.ok(ui.doc.activeElement === a, 'model focus stays in the model column')
})

test('an unavailable search has no keyboard activation or roving stop', async t => {
  const h = host(A)
  const resolver = {
    async readCatalog() { return readyCatalog([A.provider], [groups[1]]) },
    async refreshCatalog() {},
  }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.act(async () => h.directory.publish({ groups: [groups[1]] }))
  await ui.open()
  await searchFor(ui, 'twin')
  assert.ok(ui.doc.querySelector('[data-t3mp-row]').disabled)
  for (const key of ['ArrowDown', 'ArrowUp']) await ui.press({ key }, ui.search())
  assert.ok(!ui.doc.querySelector('.t3mp-list [tabindex="0"]'))
  assert.ok(!(await ui.press({ key: '1', ctrlKey: true }, ui.search())).defaultPrevented)
  await ui.press({ key: 'Enter' }, ui.search())
  assert.deepEqual(h.calls, [])
  assert.equal(ui.panels(), 1)
})

test('pending or selecting seats cannot activate a highlighted model or effort', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  ui.window.innerWidth = 400 // Exercise the narrow submenu's shared highlight.
  await ui.open()
  await searchFor(ui, 'plain')
  const checkBusy = async patch => {
    await ui.act(async () => h.directory.publish(patch))
    const active = ui.doc.querySelector('.t3mp-row-active')
    assert.ok(active.matches('[aria-disabled=true]:not(:disabled)'))
    await ui.click(active)
    assert.ok(!(await ui.press({ key: '1', ctrlKey: true }, ui.search())).defaultPrevented)
    await ui.press({ key: 'Enter' }, ui.search())
    assert.deepEqual(h.calls, [])
    assert.equal(ui.panels(), 1)
  }
  await checkBusy({ pending: true })
  await ui.act(async () => h.directory.publish({ pending: false }))
  await searchFor(ui, '')
  await ui.click(ui.doc.querySelector('.t3mp-effort-row'))
  await ui.press({ key: 'ArrowUp' }, ui.search())
  await checkBusy({ status: 'selecting' })
})

test('provider toolbar and effort navigation keep focus inside the open picker', async t => {
  const ui = await mount(t, sessions(host(A)))
  ui.window.innerWidth = 400
  await ui.open()
  const active = () => ui.doc.activeElement
  await ui.press({ key: 'ArrowRight' }, ui.search())
  assert.ok(active() === ui.rail('favorites'))
  await ui.press({ key: 'ArrowUp' }, active())
  assert.ok(active() === ui.rail(B.provider))
  await ui.press({ key: 'ArrowDown' }, active())
  assert.ok(active() === ui.rail('favorites'))
  await ui.press({ key: 'ArrowRight' }, active())
  assert.ok(active() === ui.search())
  const effort = ui.doc.querySelector('.t3mp-effort-row')
  effort.focus()
  await ui.click(effort)
  assert.ok(active() === ui.search())
  const choice = ui.doc.querySelector('[role=menu] [role=menuitemradio]')
  choice.focus()
  await ui.press({ key: 'Escape' }, choice)
  assert.ok(active() === ui.search())
  assert.equal(ui.panels(), 1)
})

test('composition does not consume picker navigation, selection or chords', async t => {
  const h = host(A)
  const ui = await mount(t, sessions(h))
  await ui.open()
  await searchFor(ui, 'plain')
  for (const key of [{ key: 'Enter' }, { key: 'Escape' }, { key: 'ArrowDown' },
    { ctrlKey: true, key: '1' }, { ctrlKey: true, shiftKey: true, key: 'M' }]) {
    assert.ok(!(await ui.press({ ...key, isComposing: true }, ui.search())).defaultPrevented)
    assert.equal(ui.panels(), 1)
  }
  assert.deepEqual(h.calls, [])
  await ui.press({ key: 'Enter' }, ui.search())
  assert.deepEqual(h.calls, [PLAIN])
})

test('highlight survives availability transitions and clears on active rail re-click', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const h = host(A)
  const resolver = { async readCatalog() { return promise }, async refreshCatalog() {} }
  const ui = await mount(t, sessions(h), [], undefined, { resolver })
  await ui.open()
  await ui.click(ui.rail(B.provider))
  const row = ui.doc.querySelector('button[data-t3mp-row]')
  await ui.act(async () => {
    row.dispatchEvent(new ui.window.MouseEvent('pointermove', { bubbles: true }))
  })
  assert.ok(row.classList.contains('t3mp-row-active'))
  await ui.act(async () => {
    resolve(readyCatalog([A.provider]))
    await promise
  })
  assert.ok(row.disabled, 'row became unavailable')
  assert.ok(row.classList.contains('t3mp-row-active'), 'highlight survives disabled className update')
  await ui.click(ui.rail(B.provider))
  assert.equal(ui.doc.querySelectorAll('.t3mp-row-active').length, 0, 're-clicking active rail clears highlight')
})

test('large catalogs virtualize flat and grouped lists across scrolling, resizing, and keyboard wrap', async t => {
  const makeModels = (prefix, n) => Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-${i}`,
    name: `${prefix.toUpperCase()} #${i}`,
    description: `Common tag alpha ${i}`,
  }))
  const h = host({ provider: 'openrouter', model: 'm-0' })
  h.directory.publish({ groups: [{ id: 'openrouter', name: 'OpenRouter', models: makeModels('m', 50) }] })
  const ui = await mount(t, sessions(h))
  // Provide non-zero layout metrics before opening so virtualization activates.
  Object.defineProperty(ui.window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      if (this.classList?.contains('t3mp-trigger')) return 28
      if (this.classList?.contains('t3mp-panel')) return 346
      if (this.classList?.contains('t3mp-row')) return 38
      if (this.classList?.contains('t3mp-section-head')) return 23
      return 0
    },
  })
  Object.defineProperty(ui.window.HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() { return this.classList?.contains('t3mp-list') ? 240 : 0 },
  })
  await ui.open()
  const list = ui.doc.querySelector('.t3mp-list')
  // Grow past virtualization threshold while scrolled near bottom: must render visible rows, never blank.
  let offscreenReads = 0
  const models = makeModels('m', 250)
  Object.defineProperty(models[249], 'name', { get() { offscreenReads += 1; return 'M #249' } })
  list.scrollTop = 1600
  await ui.act(async () => {
    h.directory.publish({
      groups: [
        { id: 'openrouter', name: 'OpenRouter', models },
        { id: 'openai', name: 'OpenAI', models: makeModels('g', 100) },
      ],
    })
  })
  let rendered = [...list.querySelectorAll('button[data-t3mp-row] .t3mp-row-name')].map(n => n.textContent)
  assert.ok(rendered.length > 0 && rendered.length < 40, `virtualized window size: ${rendered.length}`)
  assert.ok(rendered.includes('M #40'), 'growing past threshold renders rows at current scrollTop')
  assert.equal(offscreenReads, 0, 'off-screen rows need no accessible labels yet')
  // A wheel jump can unmount the keyboard target while a selection is pending.
  const focused = list.querySelector('button[data-t3mp-index="40"]')
  focused.focus()
  assert.ok(ui.doc.activeElement === focused)
  // Non-overlapping jumps need the full buffer ahead, but not another one behind.
  for (const [top, direction] of [[6000, 1], [2000, -1]]) {
    await ui.act(async () => {
      list.scrollTop = top
      list.dispatchEvent(new ui.window.Event('scroll'))
    })
    assert.ok(!focused.isConnected)
    assert.ok(ui.doc.activeElement === ui.search(), 'keep Escape inside the picker after a focused row unmounts')
    assert.equal(list.scrollTop, top)
    const indices = [...list.querySelectorAll('button[data-t3mp-row]')].map(row => Number(row.dataset.t3mpIndex))
    const first = top / 40 - 1 // 6px inset leaves the preceding row partially visible.
    const last = first + 6
    for (let i = first; i <= last; i++) assert.ok(indices.includes(i), `visible row ${i}`)
    const above = first - indices[0]
    const below = indices.at(-1) - last
    const [ahead, behind] = direction > 0 ? [below, above] : [above, below]
    assert.ok(ahead >= 8 && behind >= 3, 'keep forward overscan and room to reverse')
    assert.ok(behind < ahead, `avoid mounting a second full buffer behind the jump: ${behind}/${ahead}`)
  }
  // Restoring a short viewport must fill the bottom without another scroll event.
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 119 })
  for (const top of [6000, 4000]) {
    await ui.act(async () => {
      list.scrollTop = top
      list.dispatchEvent(new ui.window.Event('scroll'))
    })
  }
  await ui.act(async () => {
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 304 })
    ui.window.dispatchEvent(new ui.window.Event('resize'))
    await new Promise(resolve => ui.window.requestAnimationFrame(resolve))
  })
  assert.equal(list.scrollTop, 4000)
  for (let i = 99; i <= 107; i++) {
    assert.ok(list.querySelector(`button[data-t3mp-index="${i}"]`), `restored viewport includes row ${i}`)
  }
  delete list.clientHeight
  // Shrink while scrolled at bottom: clamps cleanly without blanking.
  await ui.act(async () => {
    list.scrollTop = 9500
    list.dispatchEvent(new ui.window.Event('scroll'))
  })
  await ui.act(async () => {
    h.directory.publish({
      groups: [
        { id: 'openrouter', name: 'OpenRouter', models: makeModels('m', 80) },
        { id: 'openai', name: 'OpenAI', models: makeModels('g', 100) },
      ],
    })
  })
  rendered = [...list.querySelectorAll('button[data-t3mp-row] .t3mp-row-name')].map(n => n.textContent)
  assert.ok(rendered.length > 0 && rendered.includes('M #79'), 'shrinking at bottom remains populated')
  // Focus a favorite and wrap into a newly mounted window without selecting.
  await ui.click(ui.rail('openrouter'))
  const tabStar = () => list.querySelector('.t3mp-star[tabindex="0"]')
  tabStar().focus()
  await ui.press({ key: 'ArrowUp' }, tabStar())
  assert.equal(tabStar()?.previousElementSibling.dataset.t3mpIndex, '79')
  assert.ok(ui.doc.activeElement === tabStar())
  assert.equal(list.querySelectorAll('.t3mp-star[tabindex="0"]').length, 1)
  assert.ok(list.querySelectorAll('button[data-t3mp-row]').length < 40)
  assert.deepEqual(h.calls, [])
  // Wrap via ArrowUp from top to last item and activate via Enter.
  await ui.click(ui.rail('openrouter'))
  await ui.press({ key: 'ArrowUp' }, ui.search())
  const wrapped = ui.doc.querySelector('.t3mp-row-active')
  assert.equal(wrapped?.querySelector('.t3mp-row-name')?.textContent, 'M #79')
  assert.equal(list.scrollTop, 79 * 40 + 38 + 12 - 240, 'off-screen wrap clears list bottom padding')
  await ui.press({ key: 'Enter' }, ui.search())
  assert.deepEqual(h.calls.at(-1), { provider: 'openrouter', model: 'm-79' })
  // Re-open and test virtualized grouped search (180 matches across 2 sections).
  await ui.open()
  await searchFor(ui, 'alpha')
  const searchList = ui.doc.querySelector('.t3mp-list')
  const searchRowCount = searchList.querySelectorAll('button[data-t3mp-row]').length
  assert.ok(searchRowCount > 0 && searchRowCount < 40, `grouped search is virtualized (${searchRowCount})`)
  assert.ok(searchList.querySelectorAll('.t3mp-section-head').length >= 1, 'grouped search renders section headings')
  const firstStar = searchList.querySelector('.t3mp-star')
  firstStar.focus()
  await ui.press({ key: 'ArrowUp' }, firstStar)
  const lastAvailable = searchList.querySelector('.t3mp-row-active')
  assert.equal(lastAvailable?.querySelector('.t3mp-row-name').textContent, 'M #79', 'wrap past the unavailable provider')
  assert.ok(ui.doc.activeElement === lastAvailable.nextElementSibling)
  // The new provider is absent from the cached availability response.
  const unavailableStar = searchList.querySelector('.t3mp-star:disabled')
  assert.ok(unavailableStar.disabled)
  await ui.click(unavailableStar)
  assert.equal(unavailableStar.getAttribute('aria-checked'), 'false')
  await ui.press({ key: 'ArrowDown' }, ui.doc.activeElement)
  assert.equal(ui.doc.activeElement.previousElementSibling.dataset.t3mpIndex, '0')
  assert.ok(ui.doc.activeElement.matches('.t3mp-star'))
  assert.ok(searchList.querySelectorAll('button[data-t3mp-row]').length < 40)
})

test('this-bound host directory stores work without throwing', async t => {
  class BoundStore {
    constructor(snapshot) { this._snap = snapshot; this._listeners = new Set() }
    getSnapshot() { return this._snap }
    subscribe(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn) }
  }
  const store = new BoundStore({ status: 'ready', groups: structuredClone(groups), current: { ...A }, failures: [], error: null })
  const directory = { store, select: async () => ({ ok: true }) }
  const ui = await mount(t, new Map([['session-1', { directory, calls: [] }]]))
  await ui.open()
  assert.ok(ui.doc.querySelectorAll('button[data-t3mp-row]').length > 0)
})

test('opening Favorites leaves unfavorited providers untouched and virtualized providers skip off-screen ids', async t => {
  const largeModels = Array.from({ length: 200 }, (_, i) => ({ id: `or-${i}`, name: `OR #${i}` }))
  let untouchedReads = 0
  let tailIdReads = 0
  for (let i = 0; i < largeModels.length; i += 1) {
    const idVal = largeModels[i].id
    const isTail = i === largeModels.length - 1
    Object.defineProperty(largeModels[i], 'id', {
      configurable: true, enumerable: true,
      get() {
        untouchedReads += 1
        if (isTail) tailIdReads += 1
        return idVal
      },
    })
  }
  const h = host({ provider: 'deepseek', model: 'ds-0' })
  h.directory.publish({
    groups: [
      { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'ds-0', name: 'DS #0' }, { id: 'ds-1', name: 'DS #1' }] },
      { id: 'openrouter', name: 'OpenRouter', models: largeModels },
    ],
  })
  const ui = await mount(t, sessions(h), [
    ['dsh.t3-model-picker.favorites.v1', JSON.stringify([{ provider: 'deepseek', model: 'ds-0' }])],
  ])
  Object.defineProperty(ui.window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      if (this.classList?.contains('t3mp-trigger')) return 28
      if (this.classList?.contains('t3mp-panel')) return 346
      if (this.classList?.contains('t3mp-row')) return 38
      if (this.classList?.contains('t3mp-section-head')) return 23
      return 0
    },
  })
  Object.defineProperty(ui.window.HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() { return this.classList?.contains('t3mp-list') ? 240 : 0 },
  })
  await ui.open()
  assert.equal(ui.doc.querySelectorAll('button[data-t3mp-row]').length, 1)
  assert.equal(untouchedReads, 0, 'opening Favorites must not read models in unfavorited providers')
  await ui.click(ui.rail('openrouter'))
  assert.ok(ui.doc.querySelectorAll('button[data-t3mp-row]').length > 0)
  assert.equal(tailIdReads, 0, 'opening a virtualized provider must not read off-screen model ids')
})

test('settings star toggles and filters avoid rereading unchanged source models', async t => {
  const largeModels = Array.from({ length: 120 }, (_, i) => ({ id: `or-${i}`, name: `OR #${i}` }))
  let nameReads = 0
  let idReads = 0
  for (const model of largeModels) {
    const idVal = model.id
    const nameVal = model.name
    Object.defineProperty(model, 'id', { configurable: true, enumerable: true, get() { idReads += 1; return idVal } })
    Object.defineProperty(model, 'name', { configurable: true, enumerable: true, get() { nameReads += 1; return nameVal } })
  }
  const h = host({ provider: 'deepseek', model: 'ds-0' })
  h.directory.publish({
    groups: [
      { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'ds-0', name: 'DS #0' }, { id: 'ds-1', name: 'DS #1' }] },
      { id: 'openrouter', name: 'OpenRouter', models: largeModels },
    ],
  })
  const ui = await mount(t, sessions(h), [
    ['dsh.t3-model-picker.favorites.v1', JSON.stringify([{ provider: 'offline', model: 'retired' }])],
  ])
  await ui.settings()
  const visibleProviders = () => [...ui.doc.querySelectorAll('.t3mp-settings [data-t3mp-provider]')].map(n => n.dataset.t3mpProvider)
  assert.deepEqual(visibleProviders(), ['deepseek', 'openrouter', 'offline'])
  await ui.click(providerToggle(ui, 'deepseek'))
  idReads = 0
  nameReads = 0
  const firstStar = ui.doc.querySelector('[data-t3mp-preference] [data-t3mp-favorite]')
  await ui.click(firstStar)
  assert.equal(firstStar.getAttribute('aria-pressed'), 'true')
  assert.equal(idReads, 0, 'toggling an online favorite with offline prefs must not re-scan other providers')
  assert.equal(nameReads, 0, 'toggling an online favorite with offline prefs must not re-read other model names')
  await ui.click(ui.doc.querySelector('[data-t3mp-saved-only] input[type=checkbox]'))
  assert.deepEqual(visibleProviders(), ['deepseek', 'offline'], 'saved-only omits unrecorded providers')
  assert.equal(ui.doc.querySelectorAll('[data-t3mp-preference]').length, 2)
  assert.equal(idReads, 0, 'saved-only skips providers without saved preferences')
  assert.equal(nameReads, 0, 'saved-only skips model name reads for providers without saved preferences')
  await ui.click(ui.doc.querySelector('[data-t3mp-saved-only] input[type=checkbox]'))
  assert.deepEqual(visibleProviders(), ['deepseek', 'openrouter', 'offline'])
  const search = ui.doc.querySelector('.t3mp-settings input[type=search]')
  for (const [q, expectedProviders, expectedCount] of [
    ['o', ['openrouter', 'offline'], '120'],
    ['or', ['openrouter'], '120'],
    ['or-99', ['openrouter'], '1'],
  ]) {
    await searchFor(ui, q, search)
    assert.deepEqual(visibleProviders(), expectedProviders)
    assert.equal(providerToggle(ui, 'openrouter').querySelector('.t3mp-count').textContent, expectedCount)
  }
  assert.equal(ui.doc.querySelectorAll('[data-t3mp-preference]').length, 1)
  assert.equal(ui.doc.querySelector('[data-t3mp-preference]').textContent, 'OR #99')
  assert.ok(nameReads <= largeModels.length, `search should normalize each model name at most once across keystrokes (got ${nameReads})`)
  assert.ok(idReads <= largeModels.length, `search should normalize each model id at most once across keystrokes (got ${idReads})`)
})

test('DSH 0.4 client injects only current services without legacy remote.session dependency', () => {
  const loaded = []
  const savedLoader = globalThis.window
  globalThis.window = { __ModuleLoader__: { load(def) { loaded.push(def) } } }
  try {
    new Function(readFileSync(new URL('../client.js', import.meta.url), 'utf8'))()
  } finally {
    globalThis.window = savedLoader
  }
  const def = loaded.find(entry => entry.id === '@wuzicangjie/dsh-t3-model-picker')
  const plugin = def.factory(name => name === '@deepseek-ai/dsh-client-ui-primitives' ? {} : createRequire(import.meta.url)(name))
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'sessions', 'modelDirectories', 'remote'])
})
