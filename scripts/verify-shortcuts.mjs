/**
 * Check the picker's keyboard chords against the real component.
 *
 * Loads `client.js` into a jsdom page, mounts the component React hands the
 * composer, and dispatches real `KeyboardEvent`s at the window. Nothing inside
 * the plugin is mocked. Only the host surfaces it needs are stubbed: the slot
 * registry, the locale, the model directory and the remote catalog. The props
 * come from the seat's own `inject()`, so the component sees what the composer
 * gives it.
 *
 * The plugin itself has no dependencies, so the harness brings its own:
 *
 *   npm install --no-save react react-dom jsdom
 *   node scripts/verify-shortcuts.mjs
 *
 * Exits 0 when every check passes, 1 otherwise.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const CLIENT = new URL('../client.js', import.meta.url)

let failures = 0
let checks = 0

function check(name, ok, detail = '') {
  checks += 1
  if (ok) {
    console.log(`  ok   ${name}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

function load(moduleName) {
  try {
    return require(moduleName)
  } catch {
    console.error(`${moduleName} is missing. Run: npm install --no-save react react-dom jsdom`)
    process.exit(2)
  }
}

const { JSDOM } = load('jsdom')

/** The Host boundary: publish real snapshots and accept or refuse a selection. */
export function createDirectory({ groups = GROUPS, current = CURRENT, onSelect = async () => ({ ok: true }) } = {}) {
  const listeners = new Set()
  let snapshot = { status: 'ready', groups, current, failures: [], error: null }
  const publish = (patch) => {
    snapshot = { ...snapshot, ...patch }
    for (const listener of listeners) listener()
  }
  return {
    store: {
      getSnapshot: () => snapshot,
      subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
    load: async () => {},
    async select(selection) {
      publish({ status: 'selecting' })
      try {
        const result = await onSelect(selection)
        if (result?.ok) publish({ current: { ...selection } })
        return result
      } finally {
        publish({ status: 'ready' })
      }
    },
    publish,
  }
}

const GROUPS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    models: [
      {
        id: 'deepseek-reasoner',
        name: 'DeepSeek Reasoner',
        reasoning: {
          defaultEffort: 'medium',
          efforts: [
            { id: 'low', name: 'Low' },
            { id: 'medium', name: 'Medium' },
            { id: 'high', name: 'High' },
          ],
        },
      },
      { id: 'deepseek-chat', name: 'DeepSeek Chat' },
    ],
  },
  { id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-5', name: 'GPT-5' }] },
]

const CURRENT = { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'medium' }

/** Boot a page, load the real client half, and hand back what a check needs. */
export async function boot({ platform = 'Linux', locale = 'en', directoryFor, storage = [], fetch, resolver } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  })
  const { window } = dom
  if (fetch !== undefined) window.fetch = fetch
  // A new window gets a fresh plugin factory and only the previous origin's
  // persistent storage, not its React state, module variables or sessionStorage.
  for (const [key, value] of storage) window.localStorage.setItem(key, value)
  Object.defineProperty(window.navigator, 'platform', { value: platform, configurable: true })
  // jsdom does no layout, so the two measurements the component asks for come
  // back empty. Stand in for a laid-out node.
  window.Element.prototype.getClientRects = function getClientRects() { return [{ width: 40, height: 28 }] }
  window.Element.prototype.scrollIntoView = function scrollIntoView() {}

  for (const name of [
    'window', 'document', 'navigator', 'location', 'localStorage', 'Node', 'Element',
    'HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'Event', 'CustomEvent',
    'KeyboardEvent', 'MouseEvent', 'NodeFilter', 'getComputedStyle',
    'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver', 'CSS',
  ]) {
    if (window[name] !== undefined) {
      Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true })
    }
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const React = load('react')
  const ReactDOM = load('react-dom/client')
  const { act } = React
  const h = React.createElement

  let dictionaries, settings
  const disposers = []
  const directory = createDirectory()
  const resolveDirectory = directoryFor ?? (() => directory)
  const currentCatalog = () => {
    const snap = resolveDirectory('session-1').store.getSnapshot()
    return {
      status: 'ready',
      value: {
        groups: snap.groups,
        failures: snap.failures,
        routableProviders: snap.groups.map(group => group.id),
      },
      error: null,
    }
  }
  let seat = null
  const handlers = new Map()
  const on = (type, fn) => {
    handlers.set(type, fn)
    return () => handlers.delete(type)
  }
  const ctx = {
    effect(fn) { disposers.push(fn()) },
    on,
    locale: { register(_ns, dicts) { dictionaries = dicts } },
    remote: { $on: on },
    slots: {
      inject(_name, loadSeat) { return loadSeat() },
      register(options, component) {
        if (options.name === 'plugins.bundle.config') settings = { component, options }
        else if (options.name === 'conversation.input.model') seat = { component, inject: options.inject }
        return () => {}
      },
    },
    modelDirectories: {
      directoryFor: resolveDirectory,
      catalogState: { subscribe: () => () => {} },
      readCatalog: async () => currentCatalog(),
      refreshCatalog: async () => {},
      ...resolver,
    },
    sessions: { subagentAddress: () => undefined },
  }

  const loaded = []
  window.__ModuleLoader__ = { load: (definition) => { loaded.push(definition) } }
  new Function(readFileSync(CLIENT, 'utf8'))()

  const definition = loaded.find(entry => entry.id === '@wuzicangjie/dsh-t3-model-picker')
  if (definition === undefined) throw new Error('client.js did not register its module')
  // Host-provided atoms: mirror prop/ref boundaries, not DSH styles or menu placement.
  const icon = ({ className }) => h('svg', { className, 'aria-hidden': true })
  const primitives = {
    Button: React.forwardRef(({ variant, size, icon, children, ...props }, ref) =>
      h('button', { type: 'button', ...props, ref }, icon, children)),
    Input: React.forwardRef(({ className, icon, ...props }, ref) =>
      h('span', { className }, icon, h('input', { ...props, ref }))),
    Checkbox: ({ label, checked, onChange }) => h('label', null,
      h('input', { type: 'checkbox', checked, onChange: event => onChange(event.target.checked) }), label),
    Menu: ({ anchor, open, children, portal }) => {
      const list = open && h('div', { role: 'menu' }, children)
      return h('span', null, anchor, portal ? load('react-dom').createPortal(list, window.document.body) : list)
    },
    MenuSurface: React.forwardRef((props, ref) => h('div', { ...props, ref })),
    ShortcutKeys: ({ keys }) => h('kbd', null, keys.join('')),
    Tag: ({ className, children }) => h('span', { className }, children),
    IconCheckOutlineRegular: icon, IconSearchOutlineRegular: icon, IconChevronDownOutlineRegular: icon,
    IconChevronLeftOutlineRegular: icon, IconChevronRightOutlineRegular: icon, IconWarningOutlineRegular: icon,
    IconRefreshOutlineRegular: icon, IconUploadOutlineRegular: icon,
  }
  const loadModule = Object.assign(name => name === '@deepseek-ai/dsh-client-ui-primitives'
    ? primitives : require(name), { asset: reference => reference })
  definition.factory(loadModule).apply(ctx)

  const t = (key, params) => String(dictionaries[locale][key] ?? key).replace(
    /\{(\w+)\}/gu,
    (_, name) => String(params?.[name] ?? ''),
  )

  const container = window.document.createElement('div')
  window.document.body.appendChild(container)
  const root = ReactDOM.createRoot(container)

  let seats = 0, view
  const render = async (count, overrides = {}) => {
    seats = count
    await act(async () => {
      root.render(h(
        'div',
        null,
        ...Array.from({ length: count }, (_, index) => h(
          seat.component,
          { ...seat.inject(`session-${index + 1}`), t, key: `seat-${index}`, ...overrides },
        )),
        view && settings ? h(settings.component, { ...settings.options.inject?.(), t, view, key: 'settings' }) : null,
      ))
    })
  }

  /** Dispatch a real keydown, flushed through React, and hand back the event. */
  const press = async (init, from) => {
    const event = new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    await act(async () => { (from ?? window).dispatchEvent(event) })
    return event
  }

  const click = async (node) => { await act(async () => { node.click() }) }

  return {
    window, act, render, press, click, t,
    settingsKey: settings?.options.key,
    settings: async (next = 'page', language = locale) => {
      view = next
      locale = language
      await render(seats)
    },
    emit: type => act(async () => { handlers.get(type)?.() }),
    panels: () => window.document.querySelectorAll('.t3mp-panel').length,
    triggers: () => window.document.querySelectorAll('.t3mp-trigger'),
    expanded: () => window.document.querySelectorAll('.t3mp-trigger[aria-expanded="true"]').length,
    search: () => window.document.querySelector('.t3mp-search input'),
    unmount: async () => { await act(async () => { root.unmount() }) },
    dispose: () => {
      for (const dispose of disposers.reverse()) {
        if (typeof dispose === 'function') dispose()
      }
      window.close()
    },
  }
}

const MAC = { metaKey: true, shiftKey: true, code: 'KeyM', key: 'M' }
const OTHER = { ctrlKey: true, shiftKey: true, code: 'KeyM', key: 'M' }

async function main() {
  console.log('\nmacOS, Cmd+Shift:')
  const mac = await boot({ platform: 'MacIntel' })
  await mac.render(1)

  check('the card starts closed', mac.panels() === 0)

  const opened = await mac.press(MAC)
  check('Cmd+Shift+M opens the card', mac.panels() === 1, `panels=${mac.panels()}`)
  check('the chord is consumed, not passed on to the host', opened.defaultPrevented)
  check('the search field takes focus on open', mac.search() !== null
    && mac.window.document.activeElement === mac.search())

  // Moving focus to the editor dismisses the card. Flush that blur before
  // sending another chord so the assertions do not depend on React batching.
  const editor = mac.window.document.createElement('textarea')
  mac.window.document.body.appendChild(editor)
  await mac.act(async () => { editor.focus() })
  await mac.press(MAC, editor)
  check('Cmd+Shift+M opens the card from the focused editor', mac.panels() === 1)
  await mac.press(MAC, mac.search())
  check('Cmd+Shift+M closes the card again', mac.panels() === 0, `panels=${mac.panels()}`)

  // The bare Cmd+M text binding is not the chord, so it must survive.
  const bare = await mac.press({ metaKey: true, code: 'KeyM', key: 'm' }, editor)
  check('a bare Cmd+M is left to the text field', bare.defaultPrevented === false)
  check('a bare Cmd+M leaves the card closed', mac.panels() === 0, `panels=${mac.panels()}`)

  await mac.press({ code: 'KeyM', key: 'm' })
  check('a bare M does nothing', mac.panels() === 0)

  await mac.press({ metaKey: true, code: 'KeyM', key: 'm' })
  check('Cmd+M without Shift does nothing', mac.panels() === 0)

  await mac.press({ ...MAC, altKey: true })
  check('Cmd+Alt+Shift+M does nothing', mac.panels() === 0)

  await mac.press({ ...MAC, repeat: true })
  check('a held chord does not flicker the card open', mac.panels() === 0)

  await mac.press(OTHER)
  check('Ctrl+Shift+M does nothing on macOS', mac.panels() === 0)

  await mac.press({ metaKey: true, shiftKey: true, code: 'KeyN', key: 'N' })
  check('Cmd+Shift+N does nothing', mac.panels() === 0)

  // The trigger click path, which shares `toggle` with the chord.
  await mac.click(mac.triggers()[0])
  check('clicking the trigger opens the card', mac.panels() === 1, `panels=${mac.panels()}`)
  await mac.click(mac.triggers()[0])
  check('clicking the trigger again closes it', mac.panels() === 0, `panels=${mac.panels()}`)

  mac.window.innerWidth = 400
  await mac.press(MAC)
  const effortRow = mac.window.document.querySelector('.t3mp-effort-row')
  check('the effort footer is reachable while open', effortRow !== null)
  await mac.click(effortRow)
  const effortHead = mac.window.document.querySelector('.t3mp-pane-head')
  const back = effortHead?.querySelector('button.t3mp-back') ?? null
  check('the effort pane header contains only Back', back !== null
    && effortHead.childElementCount === 1 && effortHead.textContent === 'Back')
  check('Back is styled not to wrap', back !== null
    && mac.window.getComputedStyle(back).whiteSpace === 'nowrap')
  check('the effort dialog names the model for assistive technology',
    mac.window.document.querySelector('.t3mp-panel')?.getAttribute('aria-label')
      === mac.t('effort.forModel', { model: 'DeepSeek / DeepSeek Reasoner' }))
  check('first effort choice is Default (Medium)', mac.window.document
    .querySelector('[role="menuitemradio"][data-t3mp-index="0"] .t3mp-row-name')?.textContent === 'Default (Medium)')
  await mac.click(back)
  check('Back restores the model list without closing the picker', mac.panels() === 1
    && mac.window.document.querySelector('.t3mp-pane-head') === null)
  await mac.click(mac.window.document.querySelector('.t3mp-effort-row'))
  await mac.press(MAC)
  check('the chord closes the card from the effort pane too', mac.panels() === 0, `panels=${mac.panels()}`)

  await mac.press(MAC)
  await mac.press({ key: 'Escape' }, mac.search())
  check('Escape still closes the card', mac.panels() === 0, `panels=${mac.panels()}`)

  // Two seats mounted, as two live sessions would: one keystroke, one card.
  await mac.render(2)
  await mac.press(MAC)
  check('two mounted seats open exactly one card', mac.panels() === 1, `panels=${mac.panels()}`)
  check('exactly one seat reports itself open', mac.expanded() === 1, `expanded=${mac.expanded()}`)
  await mac.press(MAC)
  check('the chord closes it again', mac.panels() === 0, `panels=${mac.panels()}`)

  await mac.render(1, { locked: true })
  await mac.press(MAC)
  check('a locked seat ignores the chord', mac.panels() === 0, `panels=${mac.panels()}`)
  check('a locked seat shows a disabled trigger', mac.triggers()[0]?.disabled === true)

  await mac.render(1, { available: false })
  await mac.press(MAC)
  check('an unavailable seat ignores the chord', mac.panels() === 0, `panels=${mac.panels()}`)

  await mac.render(1)
  check('the trigger tooltip advertises ⌘⇧M on macOS', mac.triggers()[0].title.endsWith('⌘⇧M'), mac.triggers()[0].title)

  await mac.unmount()
  await mac.press(MAC)
  check('an unmounted seat releases the chord', mac.panels() === 0, `panels=${mac.panels()}`)
  mac.dispose()

  console.log('\nWindows and Linux, Ctrl+Shift:')
  const pc = await boot({ platform: 'Win32', locale: 'zh' })
  pc.window.innerWidth = 400
  await pc.render(1)
  check('the tooltip advertises Ctrl+Shift+M off macOS', pc.triggers()[0].title.endsWith('Ctrl+Shift+M'), pc.triggers()[0].title)
  await pc.press(MAC)
  check('Cmd+Shift+M does nothing off macOS', pc.panels() === 0, `panels=${pc.panels()}`)
  await pc.press(OTHER)
  check('Ctrl+Shift+M opens the card', pc.panels() === 1, `panels=${pc.panels()}`)
  await pc.click(pc.window.document.querySelector('.t3mp-effort-row'))
  const zhBack = pc.window.document.querySelector('.t3mp-back')
  check('Chinese effort pane uses the short back label', zhBack?.textContent === '返回')
  check('first effort choice is 默认（Medium）', pc.window.document
    .querySelector('[role="menuitemradio"][data-t3mp-index="0"] .t3mp-row-name')?.textContent === '默认（Medium）')
  await pc.click(zhBack)
  await pc.press(OTHER)
  check('Ctrl+Shift+M closes the card', pc.panels() === 0, `panels=${pc.panels()}`)

  // A layout where M is not the letter m, such as Dvorak or a non-Latin one.
  pc.window.innerWidth = 1024
  await pc.press({ ctrlKey: true, shiftKey: true, code: 'KeyM', key: 'ь' })
  check('the chord follows the physical key, not the layout', pc.panels() === 1, `panels=${pc.panels()}`)
  check('Chinese effort column opens beside the models',
    pc.window.document.querySelector('.t3mp-effort-title')?.textContent === '推理等级')

  const scrolled = []
  pc.window.Element.prototype.scrollIntoView = function () { scrolled.push(this) }
  const [first, second] = pc.window.document.querySelectorAll('button[data-t3mp-row]')
  const active = () => [...pc.window.document.querySelectorAll('.t3mp-row-active')]
  const point = row => pc.act(async () => row.dispatchEvent(new pc.window.MouseEvent('pointermove', { bubbles: true })))
  check('the idle picker uses only a check mark for its current model', active().length === 0
    && first.querySelector('.t3mp-check') !== null && !first.classList.contains('t3mp-row-selected'))
  check('model rows have an inline provider icon and no repeated provider text',
    first.querySelector('.t3mp-row-title > .t3mp-row-glyph') !== null
    && first.querySelector('.t3mp-row-provider') === null && first.getAttribute('aria-label')?.includes(' · DeepSeek'))
  await point(second)
  check('hover highlights the model row', active().length === 1 && active()[0] === second)
  check('hover does not scroll the list', scrolled.length === 0)
  await pc.press({ key: 'ArrowUp' }, pc.search())
  await pc.press({ key: 'ArrowDown' }, pc.search())
  check('arrow navigation still scrolls to each highlighted row',
    scrolled.length === 2 && scrolled[0] === first && scrolled[1] === second && active().length === 1 && active()[0] === second)
  await pc.press({ key: 'ArrowUp' }, pc.search())
  await point(second)
  check('moving the parked pointer takes the single highlight back from the keyboard', active().length === 1 && active()[0] === second)
  await pc.act(async () => second.dispatchEvent(new pc.window.MouseEvent('pointerout', { bubbles: true, relatedTarget: pc.search() })))
  check('a pointer highlight clears when the mouse leaves the row', active().length === 0)

  await pc.unmount()
  pc.dispose()

  console.log(`\n${checks - failures} of ${checks} checks passed`)
  process.exit(failures === 0 ? 0 : 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
