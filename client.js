/**
 * Client half of the T3 model picker.
 *
 * A port of the model selector from T3 Code
 * (https://github.com/pingdotgg/t3code), by the T3 Code authors under MIT.
 * The shape, the search ranking, the favorites model, and the jump chords are
 * theirs; only the data underneath is DeepSeek Harness's.
 *
 * Registers a second occupant of the composer's `conversation.input.model`
 * seat at priority -1, so it shadows the shipped ModelSelect (same cell,
 * different priority = shadowing) while reading the SAME per-session model
 * directory (`ctx.modelDirectories`) that seat and the `/model` popup use.
 * A switch made here is what those surfaces show next.
 *
 * Shape and behavior follow T3 Code's ProviderModelPicker: a 44px provider
 * rail on the left (Favorites first), a borderless search field at the top of
 * the results column, an inline provider icon and a star toggle per row, and
 * Cmd/Ctrl+1..9 jump shortcuts for the first nine rows of
 * the visible list. Four deliberate departures:
 *   - search results are grouped under provider headings, where T3 renders one
 *     flat ranked list;
 *   - a footer row keeps the reasoning-effort selector reachable, since the
 *     shadowed seat was the only surface that exposed it in the composer;
 *   - the row of the model in use carries a check mark, because this seat is
 *     single-select and the trigger is not always in view;
 *   - Cmd/Ctrl+Shift+M opens and closes the card, which T3 leaves to the
 *     trigger alone, so the picker answers a chord while the composer holds
 *     focus.
 */

window.__ModuleLoader__.load({
  id: '@wuzicangjie/dsh-t3-model-picker',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')

    const h = React.createElement
    const {
      useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
    } = React

    /** Dictionary namespace owned by this plugin. */
    const NS = 't3ModelPicker'

    /** Favorites persistence key; the value is a JSON array of `{ provider, model }`. */
    const FAVORITES_KEY = 'dsh.t3-model-picker.favorites.v1'

    const ICONS_KEY = 'dsh.t3-model-picker.provider-icons.v1'
    const ICON_SIDE = 64
    const ICON_INPUT_BYTES = 2 * 1024 * 1024
    const ICON_URL_CHARS = 32 * 1024
    // At most 512 KiB even if the storage implementation counts UTF-16 bytes.
    const ICON_STORE_CHARS = 256 * 1024
    const ICON_COUNT = 64
    const ICON_ACCEPT = 'image/png,image/jpeg,image/webp'
    const PNG_URL = 'data:image/png;base64,'

    // DSH serves these immutable, content-versioned paths via package exports.
    const BUILTIN_ICONS = new Map(Object.entries({
      baseten: ['baseten-light-8653eb3ada2c.svg', 'baseten-dark-2279275058e1.svg'],
      chatgpt: ['chatgpt-light-857636d1428a.svg', 'chatgpt-dark-aa095f5c4302.svg'],
      deepseek: 'deepseek-a9a662c540db.svg',
      lithosai: ['lithosai-light-6a27c7b61b6d.svg', 'lithosai-dark-1f4e95c0f5d0.svg'],
      'opencode-go': ['opencode-go-light-45bf98e296b3.svg', 'opencode-go-dark-8f5859ed6318.svg'],
      openrouter: ['openrouter-light-a682f4d4487f.svg', 'openrouter-dark-88e6da0b6300.svg'],
      radiance: 'radiance-6a67da9597cf.svg',
      'local-inference': ['local-inference-light-40a11887e577.svg', 'local-inference-dark-c8be9b43e51b.svg'],
    }))
    const ICON_ALIASES = new Map([
      ['baseten'],
      ['chatgpt', 'chat-gpt', 'openai', 'open-ai', 'openai-codex'],
      ['deepseek', 'deep-seek', 'deepseek-official', 'deepseek-account'],
      ['lithosai', 'lithos-ai'],
      ['opencode-go', 'opencode', 'opencode-zen', 'open-code-go'],
      ['openrouter', 'open-router'],
      ['radiance'],
      ['local-inference', 'local', 'local-models', 'ollama', 'lm-studio', 'lmstudio', 'llama.cpp', 'llama-cpp', 'vllm', 'mlx-lm'],
    ].flatMap(([icon, ...aliases]) => [icon, ...aliases].map(alias => [alias, icon])))

    const INITIAL_LOADING_DELAY_MS = 200

    /** Number of models reachable through the jump chord (Cmd/Ctrl+1..9). */
    const JUMP_COUNT = 9

    /** Score subtracted from a favorite so favorites win near-ties (T3's boost). */
    const FAVORITE_SCORE_BOOST = 24

    const EN = {
      'trigger.fallback': 'Select model',
      'trigger.aria': 'Select model, current {model}',
      'trigger.ariaEffort': 'Select model, current {model}, reasoning effort {effort}',
      'badge.unavailable': 'Unavailable',
      'search.placeholder': 'Search models...',
      'panel.aria': 'Model picker',
      'rail.aria': 'Providers',
      'rail.favorites': 'Favorites',
      'icon.change': 'Change icon',
      'icon.changeFor': 'Change icon for {name}',
      'icon.hint': 'Choose a local PNG, JPEG, or WebP file (up to 2 MiB).',
      'icon.reset': 'Reset',
      'icon.resetFor': 'Restore default icon for {name}',
      'icon.processing': 'Reading image…',
      'icon.saved': 'Icon saved in this browser.',
      'icon.restored': 'Default icon restored.',
      'icon.format': 'Choose a PNG, JPEG, or WebP image.',
      'icon.size': 'Choose a file no larger than 2 MiB.',
      'icon.dimensions': 'Use an image up to 4096 px per side and 4 megapixels total.',
      'icon.decode': 'Could not read this image. Try another file.',
      'icon.limit': 'Icon storage is full. Reset another provider’s icon first.',
      'icon.storage': 'Could not save the change in browser storage.',
      'favorite.add': 'Add to favorites',
      'favorite.remove': 'Remove from favorites',
      'empty.models': 'No models found',
      'status.loading': 'Loading models…',
      'error.load': 'Catalog failed to load: {message}',
      'error.action': 'Model selection failed: {message}',
      'error.sessionInUse': 'This session is already in use, possibly by another running DSH instance (such as dsh web or the desktop app). Quit other running DSH instances and try again.',
      'action.retry': 'Retry',
      'effort.row': 'Effort',
      'effort.forModel': 'Effort · {model}',
      'effort.notSaved': 'Effort applied, but this browser could not remember it.',
      'effort.providerDefault': 'Default',
      'effort.follow': 'Follow model default',
      'effort.followNamed': 'Follow model default ({level})',
      'effort.back': 'Back to models',
      'warning.groupLoad': '{name} failed to load: {message}',
      'group.models': '{count} models',
      'shortcut.aria': 'Shortcut {label}',
    }

    const ZH = {
      'trigger.fallback': '选择模型',
      'trigger.aria': '选择模型，当前 {model}',
      'trigger.ariaEffort': '选择模型，当前 {model}，推理等级 {effort}',
      'badge.unavailable': '不可用',
      'search.placeholder': '搜索模型...',
      'panel.aria': '模型选择器',
      'rail.aria': '提供方',
      'rail.favorites': '收藏',
      'icon.change': '更换图标',
      'icon.changeFor': '更换 {name} 的图标',
      'icon.hint': '选择本地 PNG、JPEG 或 WebP 图片（最大 2 MiB）。',
      'icon.reset': '恢复默认',
      'icon.resetFor': '恢复 {name} 的默认图标',
      'icon.processing': '正在读取图片…',
      'icon.saved': '图标已保存在此浏览器。',
      'icon.restored': '已恢复默认图标。',
      'icon.format': '请选择 PNG、JPEG 或 WebP 图片。',
      'icon.size': '请选择不超过 2 MiB 的文件。',
      'icon.dimensions': '图片每边不能超过 4096 像素，总计不能超过 400 万像素。',
      'icon.decode': '无法读取这张图片，请选择其他文件。',
      'icon.limit': '图标存储空间已满，请先恢复其他提供方的默认图标。',
      'icon.storage': '无法将更改保存到浏览器存储。',
      'favorite.add': '添加收藏',
      'favorite.remove': '取消收藏',
      'empty.models': '没有匹配的模型',
      'status.loading': '正在加载模型…',
      'error.load': '模型目录加载失败：{message}',
      'error.action': '模型切换失败：{message}',
      'error.sessionInUse': '当前会话已被占用，可能是其他正在运行的 DSH 导致的（如其他 dsh web、桌面端），请退出其他正在运行的 DSH 后重试。',
      'action.retry': '重试',
      'effort.row': '推理等级',
      'effort.forModel': '推理等级 · {model}',
      'effort.notSaved': '推理等级已应用，但未能保存在此浏览器中。',
      'effort.providerDefault': '默认',
      'effort.follow': '跟随模型默认值',
      'effort.followNamed': '跟随模型默认值（{level}）',
      'effort.back': '返回模型列表',
      'warning.groupLoad': '{name} 加载失败：{message}',
      'group.models': '{count} 个模型',
      'shortcut.aria': '快捷键 {label}',
    }

    // ---------------------------------------------------------------- search

    /** Lowercase and trim; the scoring tiers expect pre-normalized inputs. */
    function normalize(value) {
      return typeof value === 'string' ? value.trim().toLowerCase() : ''
    }

    /** Subsequence score with first-index, gap, span, and length penalties. */
    function scoreSubsequence(value, query) {
      if (query === '') return 0
      let queryIndex = 0
      let firstMatchIndex = -1
      let previousMatchIndex = -1
      let gapPenalty = 0
      for (let valueIndex = 0; valueIndex < value.length; valueIndex += 1) {
        if (value[valueIndex] !== query[queryIndex]) continue
        if (firstMatchIndex === -1) firstMatchIndex = valueIndex
        if (previousMatchIndex !== -1) gapPenalty += valueIndex - previousMatchIndex - 1
        previousMatchIndex = valueIndex
        queryIndex += 1
        if (queryIndex === query.length) {
          const spanPenalty = valueIndex - firstMatchIndex + 1 - query.length
          return firstMatchIndex * 2 + gapPenalty * 3 + spanPenalty + lengthPenalty(value, query)
        }
      }
      return null
    }

    function lengthPenalty(value, query) {
      return Math.min(64, Math.max(0, value.length - query.length))
    }

    function boundaryIndex(value, query, markers) {
      let best = null
      for (const marker of markers) {
        const at = value.indexOf(marker + query)
        if (at === -1) continue
        const index = at + marker.length
        if (best === null || index < best) best = index
      }
      return best
    }

    function scoreQueryMatch(input) {
      const { value, query } = input
      if (value === '' || query === '') return null
      if (value === query) return input.exactBase
      if (value.startsWith(query)) return input.prefixBase + lengthPenalty(value, query)
      const boundary = boundaryIndex(value, query, [' ', '-', '_', '/'])
      if (boundary !== null) return input.boundaryBase + boundary * 2 + lengthPenalty(value, query)
      const includes = value.indexOf(query)
      if (includes !== -1) return input.includesBase + includes * 2 + lengthPenalty(value, query)
      if (input.fuzzyBase !== undefined && query.length >= 3) {
        const fuzzy = scoreSubsequence(value, query)
        if (fuzzy !== null) return input.fuzzyBase + fuzzy
      }
      return null
    }

    /** Concatenated searchable text; also the deterministic tie-breaker. */
    function searchText(row) {
      return normalize([
        row.model.name, row.model.description, row.provider, row.providerName,
      ].filter(value => typeof value === 'string' && value.length > 0).join(' '))
    }

    /** Tiered tokenized score over the row's searchable fields; null means no match. */
    function scoreRow(row, query) {
      const tokens = normalize(query).split(/\s+/).filter(token => token.length > 0)
      if (tokens.length === 0) return 0
      const name = normalize(row.model.name)
      const description = normalize(row.model.description)
      const provider = normalize(row.provider)
      const providerName = normalize(row.providerName)
      const combined = searchText(row)
      const fields = description === ''
        ? [name, provider, providerName, combined]
        : [name, description, provider, providerName, combined]
      let score = 0
      for (const token of tokens) {
        let best = null
        for (let index = 0; index < fields.length; index += 1) {
          const value = fields[index]
          if (value === '') continue
          const fieldScore = scoreQueryMatch({
            value,
            query: token,
            exactBase: index * 10,
            prefixBase: index * 10 + 2,
            boundaryBase: index * 10 + 4,
            includesBase: index * 10 + 6,
            ...(token.length >= 3 ? { fuzzyBase: index * 10 + 100 } : {}),
          })
          if (fieldScore !== null && (best === null || fieldScore < best)) best = fieldScore
        }
        if (best === null) return null
        score += best
      }
      return row.favorite ? score - FAVORITE_SCORE_BOOST : score
    }

    // ------------------------------------------------------------- shortcuts

    /** Whether this platform renders the Command glyph. */
    function isCommandPlatform() {
      const platform = typeof navigator === 'undefined' ? '' : String(navigator.platform ?? '')
      return /mac|iphone|ipad|ipod/i.test(platform)
    }

    /** The Cmd/Ctrl+N label for the Nth (0-based) jump slot. */
    function jumpLabel(index) {
      return `${isCommandPlatform() ? '⌘' : 'Ctrl+'}${index + 1}`
    }

    /** The jump index for a keydown event, or null. */
    function jumpIndexFromEvent(event) {
      const primary = isCommandPlatform() ? event.metaKey : event.ctrlKey
      if (!primary || event.shiftKey || event.altKey) return null
      if (!/^[1-9]$/u.test(event.key)) return null
      return Number(event.key) - 1
    }

    /** The Cmd/Ctrl+Shift+M label for the open/close chord. */
    function toggleLabel() {
      return isCommandPlatform() ? '⌘⇧M' : 'Ctrl+Shift+M'
    }

    /**
     * Whether a keydown is the open/close chord: Cmd/Ctrl+Shift+M, with no Alt
     * beside it and no auto-repeat, so holding the chord does not flicker the
     * card. Shift is part of the chord, which keeps the bare Cmd/Ctrl+M text
     * binding in the composer working.
     */
    function isToggleChord(event) {
      const primary = isCommandPlatform() ? event.metaKey : event.ctrlKey
      if (!primary || !event.shiftKey || event.altKey || event.repeat) return false
      return event.code === 'KeyM' || String(event.key).toLowerCase() === 'm'
    }

    // ----------------------------------------------------------- toggle chord

    /** Whether a node is in the document and actually laid out. */
    function isRendered(node) {
      return node?.isConnected === true && node.getClientRects().length > 0
    }

    /**
     * The mounted pickers, in mount order. The chord is document-wide and the
     * card has to answer it while closed, so one listener in `apply` serves
     * every seat; the seat that takes the keystroke is the last mounted one
     * still on screen and not locked.
     */
    const mountedPickers = new Set()

    /** The picker the toggle chord drives, or null when none can take it. */
    function toggleTarget() {
      let target = null
      for (const picker of mountedPickers) {
        if (picker.enabled()) target = picker
      }
      return target
    }

    // ------------------------------------------------------- reasoning effort

    // One origin-local key per exact pair: other sessions/tabs can choose a
    // different model without overwriting this preference. Never key on labels.
    function effortKey(provider, model) {
      return `dsh.t3-model-picker.effort.v1:${JSON.stringify([provider, model])}`
    }

    function effortForSwitch(provider, model) {
      const { reasoning } = model
      if (reasoning === undefined) return undefined
      try {
        const saved = window.localStorage.getItem(effortKey(provider, model.id))
        if (saved !== null && reasoning.efforts.some(level => level.id === saved)) return saved
      } catch (error) {
        console.warn('[t3-model-picker] effort was not readable:', error)
      }
      // Omitting the override lets DSH resolve the model default at call time.
      return undefined
    }

    function rememberEffort({ provider, model, reasoningEffort }) {
      try {
        const key = effortKey(provider, model)
        if (reasoningEffort === undefined) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, reasoningEffort)
        return true
      } catch (error) {
        // Browser preferences are optional; never turn an accepted host
        // selection into a failed action when storage is disabled or full.
        console.warn('[t3-model-picker] effort was not persisted:', error)
        return false
      }
    }

    // ------------------------------------------------------------- favorites

    function readFavorites() {
      try {
        const raw = window.localStorage.getItem(FAVORITES_KEY)
        if (raw === null) return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed
          .filter(entry => entry !== null && typeof entry === 'object'
            && typeof entry.provider === 'string' && typeof entry.model === 'string')
          .map(entry => ({ provider: entry.provider, model: entry.model }))
      } catch (error) {
        console.warn('[t3-model-picker] favorites were not readable:', error)
        return []
      }
    }

    /** Favorites as one subscribable value, persisted to localStorage per toggle. */
    function createFavoritesStore() {
      let value = readFavorites()
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        /**
         * Add or remove one `provider/model` entry.
         * @param provider - the provider id.
         * @param model - the provider-owned model id.
         */
        toggle(provider, model) {
          const present = value.some(entry => entry.provider === provider && entry.model === model)
          value = present
            ? value.filter(entry => !(entry.provider === provider && entry.model === model))
            : [...value, { provider, model }]
          try {
            window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(value))
          } catch (error) {
            console.warn('[t3-model-picker] favorites were not persisted:', error)
          }
          for (const listener of [...listeners]) listener()
        },
      }
    }

    // --------------------------------------------------------- provider icons

    class IconError extends Error {}

    // Check the raster header before handing user bytes to a decoder. A small
    // compressed file can otherwise request a very large decoded bitmap.
    function rasterHeader(bytes) {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const end = bytes.length
      if (end < 24) return null
      if (v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a
        && v.getUint32(8) === 13 && v.getUint32(12) === 0x49484452) { // PNG, IHDR
        return { type: 'image/png', w: v.getUint32(16), h: v.getUint32(20) }
      }
      if (v.getUint16(0) === 0xffd8) { // JPEG: skip length-delimited segments to the frame header.
        let p = 2
        while (p + 4 <= end && bytes[p] === 0xff) {
          while (p < end && bytes[p] === 0xff) p++
          const marker = bytes[p++]
          if (marker === 0xda || marker === 0xd9 || p + 2 > end) return null
          const size = v.getUint16(p)
          if (size < 2 || size > end - p) return null
          if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
            return size < 8 ? null : { type: 'image/jpeg', w: v.getUint16(p + 5), h: v.getUint16(p + 3) }
          }
          p += size
        }
      }
      if (v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) { // RIFF, WEBP
        const kind = v.getUint32(12)
        if (kind === 0x56503858 && end >= 30) { // VP8X canvas, two little-endian 24-bit fields
          const u24 = p => bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16)
          return { type: 'image/webp', w: 1 + u24(24), h: 1 + u24(27) }
        }
        if (kind === 0x5650384c && end >= 25 && bytes[20] === 0x2f) { // VP8L
          const size = v.getUint32(21, true)
          return { type: 'image/webp', w: 1 + (size & 0x3fff), h: 1 + ((size >>> 14) & 0x3fff) }
        }
        if (kind === 0x56503820 && end >= 30 && bytes[23] === 0x9d && v.getUint16(24) === 0x012a) { // VP8
          return { type: 'image/webp', w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff }
        }
      }
      return null
    }

    function checkIconDimensions(w, h) {
      if (!(w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 4_000_000)) {
        throw new IconError('icon.dimensions')
      }
    }

    // Never give <img> an arbitrary src from storage, not even an arbitrary
    // data: URL. Only the small, square PNG representation we produce belongs here.
    function isStoredIcon(url) {
      if (typeof url !== 'string' || url.length > ICON_URL_CHARS || !url.startsWith(PNG_URL)) return false
      const encoded = url.slice(PNG_URL.length)
      if (encoded.length < 60 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) return false
      const bytes = Uint8Array.from(window.atob(encoded.slice(0, 32)), c => c.charCodeAt(0))
      const header = rasterHeader(bytes)
      return header?.type === 'image/png' && header.w === ICON_SIDE && header.h === ICON_SIDE
    }

    async function makeProviderIcon(file) {
      if (file.size > ICON_INPUT_BYTES) throw new IconError('icon.size')
      if (file.type && !ICON_ACCEPT.split(',').includes(file.type)) throw new IconError('icon.format')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const header = rasterHeader(bytes)
      if (!header || (file.type && file.type !== header.type)) throw new IconError('icon.format')
      checkIconDimensions(header.w, header.h)
      // No FileReader URL, object URL, DOM image or network request for input.
      // Re-encoding rendered pixels also discards metadata and animation.
      const bitmap = await window.createImageBitmap(new Blob([bytes], { type: header.type }))
      try {
        checkIconDimensions(bitmap.width, bitmap.height)
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = ICON_SIDE
        const context = canvas.getContext('2d')
        const scale = ICON_SIDE / Math.max(bitmap.width, bitmap.height)
        const w = Math.max(1, Math.round(bitmap.width * scale))
        const h = Math.max(1, Math.round(bitmap.height * scale))
        context.drawImage(bitmap, Math.floor((ICON_SIDE - w) / 2), Math.floor((ICON_SIDE - h) / 2), w, h)
        const url = canvas.toDataURL('image/png')
        if (!isStoredIcon(url)) throw new IconError('icon.decode')
        return url
      } finally { bitmap.close() }
    }

    function parseProviderIcons(raw) {
      const icons = new Map()
      if (!raw || raw.length > ICON_STORE_CHARS) return icons
      let entries
      try { entries = JSON.parse(raw) } catch { return icons }
      if (!Array.isArray(entries) || entries.length > ICON_COUNT) return icons
      for (const pair of entries) {
        if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && isStoredIcon(pair[1])) {
          icons.set(pair[0], pair[1])
        }
      }
      return icons
    }

    function createProviderIconStore() {
      const read = () => parseProviderIcons(window.localStorage.getItem(ICONS_KEY))
      let value = new Map()
      try { value = read() } catch { /* Storage may be unavailable. Keep the initials. */ }
      const listeners = new Set()
      const publish = next => { value = next; for (const listener of listeners) listener() }
      return {
        getSnapshot: () => value,
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        refresh() { try { publish(read()) } catch { /* Keep the last readable snapshot. */ } },
        set(provider, url) {
          try {
            const next = read() // Preserve icons changed in another tab since we mounted.
            if (url === null) next.delete(provider)
            else next.set(provider, url)
            const raw = JSON.stringify([...next])
            if (raw.length > ICON_STORE_CHARS || next.size > ICON_COUNT) throw new IconError('icon.limit')
            if (next.size === 0) window.localStorage.removeItem(ICONS_KEY)
            else window.localStorage.setItem(ICONS_KEY, raw)
            publish(next) // A quota/permission error must not change the on-screen icon.
          } catch (error) { throw error instanceof IconError ? error : new IconError('icon.storage') }
        },
      }
    }

    /** Best-effort branding hints; this never reads settings in the browser. */
    function createProviderBrandStore() {
      let value = new Map()
      let request
      const listeners = new Set()
      const publish = next => { value = next; for (const listener of listeners) listener() }
      const load = () => {
        if (request !== undefined || typeof window.fetch !== 'function') return
        const controller = new AbortController()
        request = controller
        const read = async () => {
          const response = await window.fetch('api/dsh-t3-model-picker/provider-icons', { signal: controller.signal })
          if (!response.ok) throw new Error('Provider icon hints unavailable')
          const entries = await response.json()
          if (!Array.isArray(entries)) throw new Error('Invalid provider icon hints')
          if (request !== controller) return
          publish(new Map(entries.filter(pair => Array.isArray(pair) && pair.length === 2
            && typeof pair[0] === 'string' && BUILTIN_ICONS.has(pair[1]))))
        }
        void read().catch(() => { if (request === controller) request = undefined })
      }
      const cancel = () => { request?.abort(); request = undefined }
      return {
        getSnapshot: () => value,
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        load,
        refresh(clear = false) {
          cancel()
          if (clear) publish(new Map())
          load()
        },
        dispose: cancel,
      }
    }

    // ---------------------------------------------------------- availability

    /**
     * The Host catalog's routable provider list, which is what marks a
     * provider "Unavailable" in the picker. The shared model directory does
     * not carry it, so this reads the same `session/modelCatalog` RPC and
     * keeps the last successful answer on screen during a refresh.
     *
     * @param remote - the client remote service.
     * @returns a snapshot store of `{ providers }`; null until the first successful read.
     */
    function createRoutableStore(remote) {
      let value = { providers: null }
      const listeners = new Set()
      let inflight
      const publish = (next) => {
        value = next
        for (const listener of [...listeners]) listener()
      }
      const load = () => {
        if (inflight !== undefined) return inflight
        inflight = Promise.resolve()
          .then(() => remote.session.modelCatalog())
          .then((response) => {
            if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`)
            publish({ providers: [...response.value.routableProviders] })
          })
          .catch((error) => {
            console.warn('[t3-model-picker] provider availability unavailable:', error)
          })
          .finally(() => { inflight = undefined })
        return inflight
      }
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        load,
      }
    }

    // ------------------------------------------------------------------ icons

    function icon(children, props) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: false,
        ...props,
      }, children)
    }

    function SearchIcon(props) {
      return icon([h('circle', { cx: 11, cy: 11, r: 8, key: 'c' }), h('path', { d: 'm21 21-4.3-4.3', key: 'p' })], props)
    }

    function ChevronDownIcon(props) {
      return icon(h('path', { d: 'm6 9 6 6 6-6' }), props)
    }

    function ChevronRightIcon(props) {
      return icon(h('path', { d: 'm9 18 6-6-6-6' }), props)
    }

    function CheckIcon(props) {
      return icon(h('path', { d: 'M20 6 9 17l-5-5' }), props)
    }

    function StarIcon(props) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        fill: props.filled === true ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: false,
        className: props.className,
      }, h('polygon', {
        points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2',
      }))
    }

    /**
     * T3's provider glyph fallback: up to two initials of the display name,
     * tinted by a per-provider accent derived from the provider id.
     * @param name - the provider display name.
     * @returns the initials.
     */
    function initialsOf(name) {
      const words = String(name ?? '').replace(/[_-]+/gu, ' ').split(/\s+/u).filter(Boolean)
      if (words.length === 0) return '?'
      if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase()
      return words.slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toUpperCase()
    }

    /** A slug-shaped provider name (`command-code`, `opencode_go`) as words. */
    function displayProviderName(name) {
      const value = String(name ?? '')
      if (!/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/u.test(value) || !/[_-]/u.test(value)) return value
      return value
        .split(/[_-]+/u)
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ')
    }

    const ACCENTS = ['#e06c75', '#61afef', '#98c379', '#e5c07b', '#c678dd', '#56b6c2', '#d19a66', '#7f9cf5']

    /** A stable accent color for one provider id. */
    function accentOf(providerId) {
      let hash = 0
      for (let index = 0; index < providerId.length; index += 1) {
        hash = (hash * 31 + providerId.charCodeAt(index)) >>> 0
      }
      return ACCENTS[hash % ACCENTS.length]
    }

    function builtinIcon(providerId, name, brand) {
      const alias = text => ICON_ALIASES.get(text.trim().toLowerCase().replace(/[\s_]+/gu, '-'))
      // A cloud hostname beats a display label, but a loopback endpoint can
      // belong to a named local gateway such as Radiance with its own mark.
      const icon = brand && brand !== 'local-inference'
        ? brand : alias(providerId) ?? alias(name) ?? brand
      const asset = BUILTIN_ICONS.get(icon)
      return asset && {
        icon,
        urls: [].concat(asset).map(file => require.asset(`plugins/@wuzicangjie/dsh-t3-model-picker/assets/provider-icons/${file}`)),
      }
    }

    function ProviderGlyph({ providerId, name, className, image, builtin }) {
      const [brokenImage, setBrokenImage] = useState(null)
      const [brokenBuiltins, setBrokenBuiltins] = useState([])
      const custom = image && image !== brokenImage
      const sources = custom ? [image] : (builtin?.urls ?? []).filter(src => !brokenBuiltins.includes(src))
      const unframed = !custom && sources.length > 0
      return h('span', {
        className,
        'data-t3mp-glyph': providerId,
        'data-t3mp-unframed': unframed ? '' : undefined,
        'data-t3mp-mark': unframed ? builtin.icon : undefined,
        'aria-hidden': true,
        style: { '--t3mp-accent': accentOf(providerId) },
      }, sources.length > 0
        ? sources.map((src, index) => h('img', {
          key: src, src, alt: '', draggable: false,
          'data-t3mp-icon-theme': sources.length === 2 ? (index === 0 ? 'light' : 'dark') : undefined,
          onError: () => {
            if (custom) setBrokenImage(src)
            else setBrokenBuiltins(broken => [...broken, src])
          },
        }))
        : initialsOf(name))
    }

    // Keyed by provider: a late decode after changing panes or closing the
    // picker must not change any provider or return focus to a stale button.
    function ProviderIconEditor({ provider, custom, store, choosing, t }) {
      const changeRef = useRef(null)
      const fileRef = useRef(null)
      const revision = useRef(0)
      const [notice, setNotice] = useState(null)
      useLayoutEffect(() => () => { revision.current++; choosing.current = false }, [choosing])
      const focusChange = () => { changeRef.current?.focus({ preventScroll: true }) }
      const showError = error => setNotice({ error: true, key: error instanceof IconError ? error.message : 'icon.decode' })
      const onFile = async (event) => {
        choosing.current = false
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = '' // Allow choosing the same file after a failure.
        focusChange()
        if (!file) return
        const token = ++revision.current
        setNotice({ key: 'icon.processing' })
        try {
          const image = await makeProviderIcon(file)
          if (revision.current !== token) return
          store.set(provider.id, image)
          setNotice({ key: 'icon.saved' })
        } catch (error) { if (revision.current === token) showError(error) }
      }
      return h('div', { className: 't3mp-icon-editor' },
        h('div', { className: 't3mp-icon-actions' },
          h('span', { className: 't3mp-icon-provider', title: provider.name }, provider.name),
          h('button', {
            ref: changeRef, type: 'button', 'data-t3mp-icon-change': '',
            'aria-label': t('icon.changeFor', { name: provider.name }), title: t('icon.hint'),
            onClick: () => {
              focusChange()
              choosing.current = true
              fileRef.current.click()
            },
          }, t('icon.change')),
          h('input', {
            ref: fileRef, type: 'file', hidden: true, accept: ICON_ACCEPT, 'data-t3mp-icon-file': '',
            // React's bubbling onCancel is not delegated for file inputs.
            onChange: onFile, onCancelCapture: () => { choosing.current = false; focusChange() },
          }),
          custom ? h('button', {
            type: 'button', 'data-t3mp-icon-reset': '',
            'aria-label': t('icon.resetFor', { name: provider.name }),
            onClick: () => {
              revision.current++
              focusChange() // Reset itself disappears on success.
              try { store.set(provider.id, null); setNotice({ key: 'icon.restored' }) }
              catch (error) { showError(error) }
            },
          }, t('icon.reset')) : null,
        ),
        notice ? h('div', {
          className: notice.error ? 't3mp-icon-feedback t3mp-icon-error' : 't3mp-icon-feedback',
          'data-t3mp-icon-status': '', role: notice.error ? 'alert' : 'status',
        }, t(notice.key)) : null,
      )
    }

    // ------------------------------------------------------------------ store

    /** Subscribe a component to one snapshot store. */
    function useSnapshot(store) {
      const subscribe = useCallback(listener => store.subscribe(listener), [store])
      const getSnapshot = useCallback(() => store.getSnapshot(), [store])
      return useSyncExternalStore(subscribe, getSnapshot)
    }

    // ------------------------------------------------------------------- view

    const PANEL_WIDTH = 360
    const PANEL_MAX_HEIGHT = 346
    const PANEL_MARGIN = 12
    // Provider IDs are strings, including legitimate 'favorites' and 'effort' routes.
    const FAVORITES_PANE = Symbol('favorites')
    const EFFORT_PANE = Symbol('effort')

    /**
     * The composer's model seat: trigger plus, while open, the T3-shaped card.
     * @param props - owner share (`locked`), the injected face, and the `t` seat.
     * @returns the seated control.
     */
    function ModelPicker({
      locked, available, directory, load, select, favorites, providerIcons, providerBrands, routable, t,
    }) {
      const iconMap = useSnapshot(providerIcons)
      const brands = useSnapshot(providerBrands)
      const glyph = (providerId, name, className) => h(ProviderGlyph, {
        providerId, name, className, image: iconMap.get(providerId),
        builtin: builtinIcon(providerId, name, brands.get(providerId)),
      })
      const choosingIcon = useRef(false)
      const state = useSnapshot(directory)
      const catalog = useSnapshot(routable)
      const favoriteList = useSnapshot(favorites)

      const [open, setOpen] = useState(false)
      const [pane, setPane] = useState(FAVORITES_PANE)
      const [query, setQuery] = useState('')
      const [activeRow, setActiveRow] = useState(null)
      const [showInitialLoading, setShowInitialLoading] = useState(false)
      const [menuPos, setMenuPos] = useState(null)
      const [toast, setToast] = useState(null)

      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      const panelRef = useRef(null)
      const searchRef = useRef(null)
      const railRef = useRef(null)
      const rowRefs = useRef([])
      const toastSeq = useRef(0)
      const lastActionRef = useRef('load')

      const groups = state.groups
      const current = state.current
      const favoriteKeys = useMemo(
        () => new Set(favoriteList.map(entry => `${entry.provider}\u0000${entry.model}`)),
        [favoriteList],
      )
      const routableKnown = catalog.providers !== null
      const routableSet = useMemo(() => new Set(catalog.providers ?? []), [catalog.providers])

      /** Every advertised model with the provider facts the rows render. */
      const allRows = useMemo(() => {
        const rows = []
        groups.forEach((group, groupIndex) => {
          group.models.forEach((model, modelIndex) => {
            const key = `${group.id}\u0000${model.id}`
            rows.push({
              key,
              provider: group.id,
              providerName: displayProviderName(group.name),
              model,
              groupIndex,
              modelIndex,
              favorite: favoriteKeys.has(key),
              unavailable: routableKnown && !routableSet.has(group.id),
            })
          })
        })
        return rows
      }, [groups, favoriteKeys, routableKnown, routableSet])

      const rowByKey = useMemo(() => new Map(allRows.map(row => [row.key, row])), [allRows])
      const currentRow = current === null
        ? undefined
        : rowByKey.get(`${current.provider}\u0000${current.model}`)
      const reasoning = currentRow?.model.reasoning
      const effectiveEffort = current?.reasoningEffort ?? reasoning?.defaultEffort
      const effortLabel = reasoning === undefined
        ? undefined
        : effectiveEffort === undefined
          ? t('effort.providerDefault')
          : reasoning.efforts.find(level => level.id === effectiveEffort)?.name ?? effectiveEffort

      /** The provider list the rail renders, in catalog order. */
      const providers = useMemo(
        () => groups.map(group => ({ id: group.id, name: displayProviderName(group.name) })),
        [groups],
      )

      const searching = normalize(query).length > 0

      /** The rows the results column shows, plus whether they carry provider headings. */
      const listed = useMemo(() => {
        if (searching) {
          const scored = []
          for (const row of allRows) {
            const score = scoreRow(row, query)
            if (score !== null) scored.push({ row, score })
          }
          scored.sort((left, right) => {
            if (left.score !== right.score) return left.score - right.score
            const leftFavorite = left.row.favorite ? 0 : 1
            const rightFavorite = right.row.favorite ? 0 : 1
            if (leftFavorite !== rightFavorite) return leftFavorite - rightFavorite
            if (left.row.groupIndex !== right.row.groupIndex) return left.row.groupIndex - right.row.groupIndex
            if (left.row.modelIndex !== right.row.modelIndex) return left.row.modelIndex - right.row.modelIndex
            return searchText(left.row).localeCompare(searchText(right.row))
          })
          const sections = []
          const byProvider = new Map()
          for (const { row } of scored) {
            let section = byProvider.get(row.provider)
            if (section === undefined) {
              section = { id: row.provider, name: row.providerName, rows: [], unavailable: row.unavailable }
              byProvider.set(row.provider, section)
              sections.push(section)
            }
            section.rows.push(row)
          }
          return { grouped: true, sections, rows: scored.map(entry => entry.row) }
        }
        if (pane === FAVORITES_PANE) {
          const rows = allRows
            .filter(row => row.favorite)
            .sort((left, right) => (left.groupIndex - right.groupIndex) || (left.modelIndex - right.modelIndex))
          return { grouped: false, sections: [], rows }
        }
        const rows = allRows
          .filter(row => row.provider === pane)
          .sort((left, right) => (Number(right.favorite) - Number(left.favorite)) || (left.modelIndex - right.modelIndex))
        return { grouped: false, sections: [], rows }
      }, [allRows, pane, query, searching])

      const effortChoices = useMemo(() => {
        if (reasoning === undefined) return []
        const level = reasoning.efforts.find(option => option.id === reasoning.defaultEffort)
        const follow = level ? t('effort.followNamed', { level: level.name }) : t('effort.follow')
        return [
          { key: 'provider-default', effort: undefined, label: follow },
          ...reasoning.efforts.map(level => ({ key: `effort:${level.id}`, effort: level.id, label: level.name })),
        ]
      }, [reasoning, t])

      const showEffortRow = reasoning !== undefined && pane !== EFFORT_PANE
      const effortPane = pane === EFFORT_PANE

      /** Flattened display order: what the keyboard and the jump chords index into. */
      const visibleRows = useMemo(() => (effortPane
        ? effortChoices.map(choice => ({ kind: 'effort', choice }))
        : listed.rows.map(row => ({ kind: 'model', row }))), [effortChoices, effortPane, listed.rows])

      /** Cmd/Ctrl+1..9 for the first nine visible rows. */
      const jumpLabels = useMemo(() => {
        const labels = new Map()
        for (let index = 0; index < Math.min(JUMP_COUNT, visibleRows.length); index += 1) {
          const entry = visibleRows[index]
          labels.set(entry.kind === 'model' ? entry.row.key : entry.choice.key, jumpLabel(index))
        }
        return labels
      }, [visibleRows])

      const highlight = activeRow?.index ?? (searching && visibleRows.length > 0 ? 0 : null)
      const busy = state.status === 'selecting'
      const initialLoading = !effortPane && state.status === 'loading' && groups.length === 0

      const modelLabel = currentRow?.model.name
        ?? (current === null ? t('trigger.fallback') : `${current.provider}/${current.model}`)
      const effortContext = currentRow && t('effort.forModel', { model: `${currentRow.providerName} / ${modelLabel}` })
      const triggerLabel = effortLabel === undefined ? modelLabel : `${modelLabel} · ${effortLabel}`
      const triggerAria = current === null
        ? t('trigger.fallback')
        : effortLabel === undefined
          ? t('trigger.aria', { model: modelLabel })
          : t('trigger.ariaEffort', { model: modelLabel, effort: effortLabel })
      const triggerUnavailable = currentRow?.unavailable === true
        || (current !== null && routableKnown && !routableSet.has(current.provider))

      const reload = useCallback(() => {
        lastActionRef.current = 'load'
        load()
      }, [load])

      const close = useCallback((restoreFocus) => {
        setOpen(false)
        setPane(FAVORITES_PANE)
        setQuery('')
        setActiveRow(null)
        if (restoreFocus === true) queueMicrotask(() => { triggerRef.current?.focus() })
      }, [])

      const show = useCallback(() => {
        setToast(null)
        triggerRef.current?.focus()
        setPane(favoriteList.length > 0 ? FAVORITES_PANE : (current?.provider ?? FAVORITES_PANE))
        setQuery('')
        setActiveRow(null)
        setOpen(true)
        reload()
        routable.load()
        providerBrands.load()
      }, [current, favoriteList.length, reload, routable, providerBrands])

      /** What the trigger click and the toggle chord both do. */
      const toggle = useCallback(() => {
        if (open) close(true)
        else show()
      }, [close, open, show])

      const submit = useCallback(async (selection, onAccepted) => {
        lastActionRef.current = 'select'
        triggerRef.current?.focus()
        let text
        try {
          const result = await select(selection)
          if (result === undefined) return
          if (result.ok) {
            onAccepted?.(selection)
            close(true)
            return
          }
          text = result.error.code === 'session/writer-held'
            ? t('error.sessionInUse')
            : t('error.action', { message: `${result.error.code}: ${result.error.message}` })
        } catch (error) {
          text = t('error.action', { message: error?.message ?? String(error) })
        }
        setToast({ seq: ++toastSeq.current, text })
      }, [close, select, t])

      const chooseModel = useCallback((row) => {
        if (current !== null && current.provider === row.provider && current.model === row.model.id) {
          close(true)
          return
        }
        const effort = effortForSwitch(row.provider, row.model)
        void submit({
          provider: row.provider,
          model: row.model.id,
          ...effort === undefined ? {} : { reasoningEffort: effort },
        })
      }, [close, current, submit])

      const saveAcceptedEffort = useCallback(selection => {
        if (!rememberEffort(selection)) {
          setToast({ seq: ++toastSeq.current, text: t('effort.notSaved') })
        }
      }, [t])

      const chooseEffort = useCallback((effort) => {
        if (current === null) return
        const selection = {
          provider: current.provider,
          model: current.model,
          ...effort === undefined ? {} : { reasoningEffort: effort },
        }
        if (current.reasoningEffort === effort) {
          // An explicit click on the already-active level is a preference too.
          saveAcceptedEffort(selection)
          close(true)
          return
        }
        void submit(selection, saveAcceptedEffort)
      }, [close, current, saveAcceptedEffort, submit])

      const activate = useCallback((entry) => {
        if (entry === undefined) return
        if (entry.kind === 'effort') chooseEffort(entry.choice.effort)
        else chooseModel(entry.row)
      }, [chooseEffort, chooseModel])

      // Focus the search field whenever the card opens, mirroring T3.
      useLayoutEffect(() => {
        if (!open) return
        searchRef.current?.focus({ preventScroll: true })
        const frame = window.requestAnimationFrame(() => {
          searchRef.current?.focus({ preventScroll: true })
        })
        return () => { window.cancelAnimationFrame(frame) }
      }, [open])

      // Fast opens and background refreshes never insert a block above rows.
      useEffect(() => {
        if (!open || !initialLoading) {
          setShowInitialLoading(false)
          return
        }
        const timer = window.setTimeout(() => setShowInitialLoading(true), INITIAL_LOADING_DELAY_MS)
        return () => window.clearTimeout(timer)
      }, [open, initialLoading])

      // Reset an explicit highlight when navigating between different lists.
      useEffect(() => {
        if (!open) return
        setActiveRow(null)
      }, [open, pane, query])

      useEffect(() => {
        if (activeRow !== null && activeRow.index >= visibleRows.length) setActiveRow(null)
      }, [activeRow, visibleRows.length])

      // Outside press closes the card.
      useEffect(() => {
        if (!open) return
        const onMouseDown = (event) => {
          if (rootRef.current?.contains(event.target) === true) return
          if (panelRef.current?.contains(event.target) === true) return
          setOpen(false)
        }
        document.addEventListener('mousedown', onMouseDown)
        return () => { document.removeEventListener('mousedown', onMouseDown) }
      }, [open])

      // Jump chords stay document-wide so a keystroke works while the composer
      // editor or a row holds focus.
      useEffect(() => {
        if (!open) return
        const onKeyDown = (event) => {
          if (busy) return
          const index = jumpIndexFromEvent(event)
          if (index === null) return
          const entry = visibleRows[index]
          if (entry === undefined) return
          if (entry.kind === 'model' && entry.row.unavailable && entry.row.provider !== current?.provider) return
          event.preventDefault()
          event.stopPropagation()
          activate(entry)
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => { window.removeEventListener('keydown', onKeyDown, true) }
      }, [activate, busy, current, open, visibleRows])

      // Lend this seat to the document-wide toggle chord. The handle reads the
      // live DOM and the current props, so it is never stale between the
      // keystroke and the render that follows it.
      useEffect(() => {
        if (!available) return undefined
        const handle = {
          enabled: () => locked !== true && isRendered(rootRef.current),
          toggle,
        }
        mountedPickers.add(handle)
        return () => { mountedPickers.delete(handle) }
      }, [available, locked, toggle])

      // Portaled placement above the trigger, right edges aligned.
      useLayoutEffect(() => {
        if (!open) { setMenuPos(null); return }
        const place = () => {
          const rect = triggerRef.current?.getBoundingClientRect()
          if (rect === undefined) return
          const width = panelRef.current?.offsetWidth ?? PANEL_WIDTH
          const height = panelRef.current?.offsetHeight ?? PANEL_MAX_HEIGHT
          let left = rect.right - width
          let top = rect.top - 8 - height
          left = Math.min(Math.max(left, PANEL_MARGIN), window.innerWidth - width - PANEL_MARGIN)
          top = Math.min(Math.max(top, PANEL_MARGIN), window.innerHeight - height - PANEL_MARGIN)
          setMenuPos({ left, top })
        }
        place()
        window.addEventListener('scroll', place, true)
        window.addEventListener('resize', place)
        return () => {
          window.removeEventListener('scroll', place, true)
          window.removeEventListener('resize', place)
        }
      }, [open, pane, query, state, listed])

      if (!available) return null

      const moveHighlight = (delta) => {
        const count = visibleRows.length
        if (count === 0) return
        const next = highlight === null ? (delta > 0 ? 0 : count - 1) : (highlight + delta + count) % count
        setActiveRow({ index: next, source: 'keyboard' })
        // Only keyboard navigation moves the list. Hover just changes the highlight.
        if (next !== highlight) rowRefs.current[next]?.scrollIntoView({ block: 'nearest' })
      }

      const rowPointerEvents = (index, disabled) => disabled ? {} : {
        onPointerMove(event) {
          // Moving within a row can take the highlight back from the keyboard.
          if (event.pointerType !== 'touch' && (activeRow?.source !== 'pointer' || activeRow.index !== index)) {
            setActiveRow({ index, source: 'pointer' })
          }
        },
        onPointerLeave() {
          setActiveRow(row => row?.source === 'pointer' && row.index === index ? null : row)
        },
      }

      const onPanelKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          if (effortPane) {
            setPane(FAVORITES_PANE)
            return
          }
          close(true)
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const active = document.activeElement
          if (active instanceof HTMLButtonElement && active.dataset.t3mpRow !== undefined) {
            const index = rowRefs.current.indexOf(active)
            if (index !== -1) {
              event.preventDefault()
              moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
              return
            }
          }
          if (active instanceof HTMLButtonElement && active.dataset.t3mpRail !== undefined) return
          event.preventDefault()
          moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
          return
        }
        if (event.key === 'Enter') {
          if (document.activeElement === searchRef.current) {
            event.preventDefault()
            if (highlight !== null) activate(visibleRows[highlight])
          }
        }
      }

      const onPanelBlur = (event) => {
        // The native file dialog may temporarily take focus outside the page.
        if (event.relatedTarget === null && choosingIcon.current) return
        if (event.relatedTarget instanceof Node && (
          rootRef.current?.contains(event.relatedTarget) === true
          || panelRef.current?.contains(event.relatedTarget) === true
        )) return
        setOpen(false)
      }

      const railSelect = (id) => {
        setPane(id)
        setQuery('')
        setActiveRow(null)
        searchRef.current?.focus({ preventScroll: true })
      }

      const onRailKeyDown = (event) => {
        if (event.key === 'ArrowRight') {
          event.preventDefault()
          searchRef.current?.focus({ preventScroll: true })
        }
      }

      const onSearchKeyDown = (event) => {
        if (event.key === 'ArrowRight' && query.length === 0 && !searching) {
          event.preventDefault()
          railRef.current?.querySelector('button')?.focus()
          return
        }
        if (event.key === 'Tab' && event.shiftKey && !searching) {
          event.preventDefault()
          railRef.current?.querySelector('button')?.focus()
        }
      }

      rowRefs.current = []

      const renderModelRow = (row, index) => {
        const isFavorite = favoriteKeys.has(row.key)
        const isSelected = current !== null
          && current.provider === row.provider
          && current.model === row.model.id
        const label = jumpLabels.get(row.key)
        const disabled = busy
          || (row.unavailable && current?.provider !== row.provider)
        return h('button', {
          key: row.key,
          ref: (node) => { rowRefs.current[index] = node },
          type: 'button',
          role: 'menuitemradio',
          'aria-label': [row.model.name, row.providerName, row.unavailable && t('badge.unavailable')].filter(Boolean).join(' · '),
          'aria-checked': isSelected,
          'aria-disabled': disabled || undefined,
          'data-t3mp-row': '',
          className: [
            't3mp-row',
            highlight === index && 't3mp-row-active',
            disabled && 't3mp-row-disabled',
          ].filter(Boolean).join(' '),
          disabled,
          ...rowPointerEvents(index, disabled),
          onMouseDown: (event) => { event.preventDefault() },
          onClick: () => { chooseModel(row) },
        },
          h('span', { className: 't3mp-row-main' },
            h('span', { className: 't3mp-row-title' },
              glyph(row.provider, row.providerName, 't3mp-row-glyph'),
              h('span', { className: 't3mp-row-name' }, row.model.name),
              row.unavailable ? h('span', { className: 't3mp-badge' }, t('badge.unavailable')) : null,
            ),
          ),
          h('span', { className: 't3mp-row-end' },
            isSelected ? h(CheckIcon, { className: 't3mp-check' }) : null,
            label !== undefined ? h('kbd', { className: 't3mp-kbd', title: t('shortcut.aria', { label }) }, label) : null,
            h('span', {
              role: 'button',
              tabIndex: -1,
              className: isFavorite ? 't3mp-star t3mp-star-on' : 't3mp-star',
              'aria-label': isFavorite ? t('favorite.remove') : t('favorite.add'),
              'aria-pressed': isFavorite,
              title: isFavorite ? t('favorite.remove') : t('favorite.add'),
              onMouseDown: (event) => { event.preventDefault(); event.stopPropagation() },
              onClick: (event) => {
                event.stopPropagation()
                favorites.toggle(row.provider, row.model.id)
              },
            }, h(StarIcon, { filled: isFavorite, className: 't3mp-star-icon' })),
          ),
        )
      }

      const renderEffortRow = (choice, index) => {
        const isSelected = current?.reasoningEffort === choice.effort
        const label = jumpLabels.get(choice.key)
        return h('button', {
          key: choice.key,
          ref: (node) => { rowRefs.current[index] = node },
          type: 'button',
          role: 'menuitemradio',
          'aria-checked': isSelected,
          'data-t3mp-row': '',
          className: [
            't3mp-row',
            highlight === index && 't3mp-row-active',
          ].filter(Boolean).join(' '),
          disabled: busy,
          ...rowPointerEvents(index, busy),
          onMouseDown: (event) => { event.preventDefault() },
          onClick: () => { chooseEffort(choice.effort) },
        },
          h('span', { className: 't3mp-row-main' },
            h('span', { className: 't3mp-row-title' },
              h('span', { className: 't3mp-row-name' }, choice.label),
            ),
          ),
          h('span', { className: 't3mp-row-end' },
            isSelected ? h(CheckIcon, { className: 't3mp-check' }) : null,
            label !== undefined ? h('kbd', { className: 't3mp-kbd' }, label) : null,
          ),
        )
      }

      const renderSection = (section) => h('div', { className: 't3mp-section', key: section.id },
        h('div', { className: 't3mp-section-head' },
          glyph(section.id, section.name, 't3mp-section-glyph'),
          h('span', { className: 't3mp-section-name' }, section.name),
          section.unavailable ? h('span', { className: 't3mp-badge' }, t('badge.unavailable')) : null,
        ),
        section.rows.map(row => renderModelRow(row, listed.rows.indexOf(row))),
      )

      const resultNodes = effortPane
        ? visibleRows.map((entry, index) => renderEffortRow(entry.choice, index))
        : listed.grouped
          ? listed.sections.map(renderSection)
          : listed.rows.map((row, index) => renderModelRow(row, index))

      const empty = visibleRows.length === 0
        && (state.status === 'ready' || (state.status === 'loading' && groups.length > 0))

      const rail = searching ? null : h('div', {
        ref: railRef,
        className: 't3mp-rail',
        role: 'toolbar',
        'aria-label': t('rail.aria'),
        'aria-orientation': 'vertical',
        onKeyDown: onRailKeyDown,
      },
        h('div', { className: 't3mp-rail-inner' },
          h('button', {
            type: 'button',
            'data-t3mp-rail': 'favorites',
            className: pane === FAVORITES_PANE ? 't3mp-rail-button t3mp-rail-on' : 't3mp-rail-button',
            'aria-pressed': pane === FAVORITES_PANE,
            'aria-label': t('rail.favorites'),
            title: t('rail.favorites'),
            onMouseDown: (event) => { event.preventDefault() },
            onClick: () => { railSelect(FAVORITES_PANE) },
          }, h(StarIcon, { filled: true, className: 't3mp-rail-icon' })),
          h('div', { className: 't3mp-rail-divider' }),
          providers.map(provider => h('button', {
            key: provider.id,
            type: 'button',
            'data-t3mp-rail': provider.id,
            className: pane === provider.id ? 't3mp-rail-button t3mp-rail-on' : 't3mp-rail-button',
            'aria-pressed': pane === provider.id,
            'aria-label': provider.name,
            title: routableKnown && !routableSet.has(provider.id)
              ? `${provider.name} — ${t('badge.unavailable')}`
              : provider.name,
            onMouseDown: (event) => { event.preventDefault() },
            onClick: () => { railSelect(provider.id) },
          }, glyph(provider.id, provider.name, 't3mp-rail-glyph'))),
        ),
      )

      const header = h('div', { className: 't3mp-search' },
        h('div', { className: 't3mp-search-inner' },
          h(SearchIcon, { className: 't3mp-search-icon' }),
          h('input', {
            ref: searchRef,
            className: 't3mp-search-input',
            type: 'text',
            value: query,
            placeholder: t('search.placeholder'),
            'aria-label': t('search.placeholder'),
            autoComplete: 'off',
            spellCheck: false,
            onChange: (event) => { setQuery(event.target.value) },
            onKeyDown: onSearchKeyDown,
            onMouseDown: (event) => { event.stopPropagation() },
          }),
        ),
      )

      const statusNodes = []
      if (effortPane) {
        statusNodes.push(h('div', { className: 't3mp-pane-head', key: 'pane-head' },
          h('button', {
            type: 'button',
            className: 't3mp-back',
            onMouseDown: (event) => { event.preventDefault() },
            onClick: () => { setPane(FAVORITES_PANE) },
          }, h(ChevronRightIcon, { className: 't3mp-back-icon' }), t('effort.back')),
          h('span', { className: 't3mp-pane-title', title: effortContext }, effortContext ?? t('effort.row')),
        ))
      } else {
        if (state.error !== null && lastActionRef.current === 'load') {
          statusNodes.push(h('div', { className: 't3mp-error', key: 'error' },
            h('span', {}, t('error.load', { message: state.error })),
            h('button', { type: 'button', className: 't3mp-retry', onClick: reload }, t('action.retry')),
          ))
        }
        for (const failure of state.failures) {
          statusNodes.push(h('div', { className: 't3mp-warning', key: `failure:${failure.id}` },
            h('span', {}, t('warning.groupLoad', { name: failure.name, message: failure.message })),
            h('button', { type: 'button', className: 't3mp-retry', onClick: reload }, t('action.retry')),
          ))
        }
      }

      const effortRow = showEffortRow && h('button', {
        type: 'button',
        className: 't3mp-effort-row',
        title: effortContext,
        disabled: current === null,
        onMouseDown: (event) => { event.preventDefault() },
        onClick: () => { setPane(EFFORT_PANE) },
      },
        h('span', { className: 't3mp-effort-label' },
          typeof pane === 'string' && pane !== current?.provider ? effortContext : t('effort.row')),
        h('span', { className: 't3mp-effort-value' }, effortLabel ?? ''),
        h(ChevronRightIcon, { className: 't3mp-effort-chevron' }),
      )

      const iconProvider = !searching && !effortPane && pane !== FAVORITES_PANE
        ? providers.find(provider => provider.id === pane) : null
      const panel = h('div', {
        ref: panelRef,
        className: 't3mp-panel',
        style: menuPos ?? { visibility: 'hidden', left: 0, top: 0 },
        role: 'dialog',
        'aria-label': t('panel.aria'),
        onKeyDown: onPanelKeyDown,
        onBlur: onPanelBlur,
      },
        rail,
        h('div', { className: rail === null ? 't3mp-main t3mp-main-full' : 't3mp-main' },
          header,
          iconProvider ? h(ProviderIconEditor, {
            key: iconProvider.id, provider: iconProvider, custom: iconMap.has(iconProvider.id),
            store: providerIcons, choosing: choosingIcon, t,
          }) : null,
          statusNodes,
          h('div', { className: 't3mp-list scrollable' },
            resultNodes,
            initialLoading && showInitialLoading
              ? h('div', { className: 't3mp-status', role: 'status' }, t('status.loading')) : null,
            empty ? h('div', { className: 't3mp-empty' }, t('empty.models')) : null,
          ),
          effortRow,
        ),
      )

      return h('div', {
        ref: rootRef,
        className: 't3mp-root',
        onBlur: onPanelBlur,
        onMouseDown: (event) => {
          if (event.target instanceof Element && event.target.closest('button') !== null) event.preventDefault()
        },
      },
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: 't3mp-trigger',
          'aria-label': triggerAria,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          title: `${triggerLabel} · ${toggleLabel()}`,
          disabled: locked,
          onClick: toggle,
        },
          current !== null
            ? glyph(current.provider, currentRow?.providerName ?? current.provider, 't3mp-trigger-glyph')
            : h(ChevronDownIcon, { className: 't3mp-trigger-fallback' }),
          h('span', { className: 't3mp-trigger-label' }, modelLabel),
          triggerUnavailable
            ? h('span', { className: 't3mp-badge' }, t('badge.unavailable'))
            : null,
          h(ChevronDownIcon, { className: open ? 't3mp-chevron t3mp-chevron-open' : 't3mp-chevron' }),
        ),
        open ? ReactDOM.createPortal(panel, document.body) : null,
        toast === null ? null : h('div', { key: toast.seq, className: 't3mp-toast', role: 'status' }, toast.text),
      )
    }

    // ----------------------------------------------------------------- styles

    const CSS = `
.t3mp-root { position: relative; min-width: 0; }

.t3mp-trigger {
  display: flex; align-items: center; gap: 4px; min-width: 0;
  max-width: 220px; max-width: min(360px, 45cqw); height: 28px; padding: 0 4px 0 8px;
  border: none; border-radius: 24px; outline: none; background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer;
}
.t3mp-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.t3mp-trigger:focus-visible { box-shadow: 0 0 0 2px var(--dsw-alias-border-l3); }
.t3mp-trigger:disabled { color: var(--dsw-alias-label-dimmed); cursor: default; }
.t3mp-trigger-label {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  display: var(--dsh-composer-model-text-display, block);
}
.t3mp-trigger-glyph, .t3mp-trigger-fallback { flex: 0 0 auto; }
.t3mp-chevron { flex: 0 0 auto; color: var(--dsw-alias-label-caption); transition: transform 120ms ease; }
.t3mp-chevron-open { transform: rotate(180deg); }

.t3mp-badge {
  flex: 0 0 auto; padding: 0 5px; border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px; color: var(--dsw-alias-label-caption);
  font-size: 10px; line-height: 15px; font-weight: 500; white-space: nowrap;
}

.t3mp-panel {
  position: fixed; z-index: 1100; display: flex; flex-direction: row;
  width: ${PANEL_WIDTH}px; max-width: calc(100vw - 24px);
  height: ${PANEL_MAX_HEIGHT}px; max-height: calc(100vh - 24px);
  overflow: hidden; padding: 0; border: 0; border-radius: 16px;
  background: var(--dsw-specific-menu);
  backdrop-filter: var(--dsw-menu-backdrop-filter);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-label-primary);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  font-family: var(--dsw-font-family);
}

.t3mp-rail { width: 44px; flex: 0 0 44px; overflow: hidden; background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 55%, transparent); }
.t3mp-rail-inner {
  box-sizing: border-box; display: flex; flex-direction: column; gap: 4px;
  padding: 4px; height: 100%; overflow-y: auto; scrollbar-width: none;
}
.t3mp-rail-inner::-webkit-scrollbar { display: none; }
.t3mp-rail-button {
  position: relative; display: flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex: 0 0 auto; border: none; border-radius: 8px;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; padding: 0;
  transition: background-color 120ms ease;
}
.t3mp-rail-button:hover { background: color-mix(in srgb, var(--dsw-specific-menu) 88%, var(--dsw-alias-label-primary)); }
.t3mp-rail-button:focus-visible { outline: none; background: color-mix(in srgb, var(--dsw-specific-menu) 88%, var(--dsw-alias-label-primary)); }
.t3mp-rail-on::after {
  content: ''; position: absolute; right: -4px; top: 50%; width: 3px; height: 20px;
  transform: translateY(-50%); border-radius: 999px 0 0 999px; background: var(--dsw-alias-brand-primary);
}
.t3mp-rail-divider { height: 1px; margin: 0 2px 4px; background: var(--dsw-alias-border-l1); }
.t3mp-rail-icon { color: var(--dsw-alias-label-primary); }

.t3mp-main { display: flex; flex-direction: column; min-height: 0; flex: 1 1 auto; overflow: hidden; background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 40%, transparent); }
.t3mp-main-full { border-left: none; }
.t3mp-rail + .t3mp-main { border-left: 1px solid var(--dsw-alias-border-l1); }

.t3mp-search { padding: 8px 8px 0; flex: 0 0 auto; }
.t3mp-search-inner {
  display: flex; align-items: center; gap: 6px; height: 30px;
  border-bottom: 1px solid var(--dsw-alias-border-l1); padding-bottom: 10px;
}
.t3mp-search-inner:focus-within { border-bottom-color: var(--dsw-alias-border-l3); }
.t3mp-search-icon { flex: 0 0 auto; color: var(--dsw-alias-label-caption); opacity: 0.7; }
.t3mp-search-input {
  flex: 1 1 auto; min-width: 0; border: none; outline: none; background: transparent;
  color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 26px; font-family: inherit; padding: 0;
}
.t3mp-search-input::placeholder { color: var(--dsw-alias-label-caption); }

.t3mp-icon-editor { flex: 0 0 auto; padding: 4px 10px 0; font-size: 12px; }
.t3mp-icon-actions { display: flex; align-items: center; gap: 6px; }
.t3mp-icon-provider { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--dsw-alias-label-secondary); }
.t3mp-icon-actions button {
  flex: 0 0 auto; border: 0; border-radius: 4px; background: transparent; color: var(--dsw-alias-link);
  font: inherit; padding: 3px 4px; cursor: pointer;
}
.t3mp-icon-actions button:hover { background: var(--dsw-alias-interactive-bg-hover); }
.t3mp-icon-actions button:focus-visible { outline: 2px solid var(--dsw-alias-border-l3); }
.t3mp-icon-feedback { padding: 2px 0; color: var(--dsw-alias-label-secondary); }
.t3mp-icon-error { color: var(--dsw-alias-state-error-primary); }
[data-t3mp-glyph] > img { width: 100%; height: 100%; object-fit: contain; border-radius: inherit; }

.t3mp-list {
  flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  padding: 6px 2px; scrollbar-gutter: stable both-edges;
}
.t3mp-status, .t3mp-empty { padding: 12px 12px; color: var(--dsw-alias-label-caption); font-size: 12px; }
.t3mp-error, .t3mp-warning {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin: 6px 8px; padding: 6px 8px; border-radius: 8px; font-size: 12px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  color: var(--dsw-alias-label-secondary);
}
.t3mp-warning { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
.t3mp-retry {
  border: none; background: transparent; color: var(--dsw-alias-link);
  font: inherit; cursor: pointer; padding: 0 4px; flex: 0 0 auto;
}

.t3mp-section { margin-bottom: 4px; }
.t3mp-section-head { display: flex; align-items: center; gap: 6px; padding: 6px 8px 2px; }
.t3mp-section-glyph { transform: scale(0.875); transform-origin: left center; }
.t3mp-section-name { font-size: 11px; font-weight: 600; letter-spacing: 0.02em; color: var(--dsw-alias-label-caption); text-transform: none; }

.t3mp-row {
  --t3mp-row-gap: 2px;
  position: relative; display: flex; align-items: center; gap: 12px; width: 100%; max-width: 100%; min-width: 0;
  padding: 8px; border: none; border-radius: 8px; background: transparent;
  color: inherit; text-align: left; cursor: pointer; font-family: inherit;
}
.t3mp-row + .t3mp-row { margin-top: var(--t3mp-row-gap); }
/* Keep the painted gap, but let the preceding row own its pointer area. */
.t3mp-row:has(+ .t3mp-row)::after {
  content: ''; position: absolute; inset: 100% 0 auto; height: var(--t3mp-row-gap);
}
.t3mp-row-active { background: color-mix(in srgb, var(--dsw-specific-menu) 88%, var(--dsw-alias-label-primary)); }
.t3mp-row-disabled { opacity: 0.5; cursor: not-allowed; }
.t3mp-row-main { min-width: 0; flex: 1 1 auto; }
.t3mp-row-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
.t3mp-row-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 500; line-height: 1.35; }
.t3mp-row-end { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.t3mp-check { color: var(--dsw-alias-label-primary); flex: 0 0 auto; }
.t3mp-kbd {
  display: inline-flex; align-items: center; height: 16px; padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 4px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 60%, transparent);
  color: var(--dsw-alias-label-caption); font-family: inherit; font-size: 10px; line-height: 1;
}
.t3mp-star {
  display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; border-radius: 6px; cursor: pointer;
  color: var(--dsw-alias-label-caption); opacity: 0.64; transition: opacity 100ms ease, color 100ms ease;
}
.t3mp-row-active .t3mp-star { opacity: 1; }
.t3mp-star-on { opacity: 1; color: #eab308; }

.t3mp-effort-row {
  display: flex; align-items: center; gap: 8px; flex: 0 0 auto;
  margin: 0; padding: 8px 12px; border: none; border-top: 1px solid var(--dsw-alias-border-l1);
  background: transparent; color: var(--dsw-alias-label-secondary);
  font-family: inherit; font-size: 12px; cursor: pointer; text-align: left;
}
.t3mp-effort-row:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-specific-menu) 88%, var(--dsw-alias-label-primary)); }
.t3mp-effort-row:disabled { opacity: 0.5; cursor: default; }
.t3mp-effort-label { flex: 0 1 auto; max-width: 70%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-caption); }
.t3mp-effort-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-primary); }
.t3mp-effort-chevron { flex: 0 0 auto; color: var(--dsw-alias-label-caption); }

.t3mp-pane-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px 4px; flex: 0 0 auto; }
.t3mp-back {
  display: inline-flex; align-items: center; gap: 4px; border: none; background: transparent;
  color: var(--dsw-alias-link); font-family: inherit; font-size: 12px; cursor: pointer; padding: 0;
}
.t3mp-back-icon { transform: rotate(180deg); }
.t3mp-pane-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-caption); }

.t3mp-trigger-glyph, .t3mp-rail-glyph, .t3mp-row-glyph, .t3mp-section-glyph {
  display: inline-flex; align-items: center; justify-content: center;
  width: 16px; height: 16px; border-radius: 4px; flex: 0 0 auto;
  background: color-mix(in srgb, var(--t3mp-accent) 22%, transparent);
  color: var(--t3mp-accent);
  font-size: 8px; font-weight: 700; line-height: 1; letter-spacing: -0.02em;
}
.t3mp-rail-glyph { width: 24px; height: 24px; border-radius: 6px; font-size: 10px; }
.t3mp-section-glyph { width: 12px; height: 12px; font-size: 7px; border-radius: 3px; }

[data-t3mp-glyph][data-t3mp-unframed] { background: transparent; }
/* Size the artwork rather than its slot. Keep one correction for both theme variants. */
[data-t3mp-unframed] > img {
  width: var(--t3mp-mark-size, 88%); height: var(--t3mp-mark-size, 88%); border-radius: 0;
  transform: translate(var(--t3mp-mark-x, 0%), var(--t3mp-mark-y, 0%));
}
[data-t3mp-mark="opencode-go"] { --t3mp-mark-size: 74%; }
[data-t3mp-mark="openrouter"] { --t3mp-mark-size: 82%; --t3mp-mark-x: -2%; }
[data-t3mp-mark="deepseek"] { --t3mp-mark-x: 2%; --t3mp-mark-y: 1%; }
[data-t3mp-mark="lithosai"] { --t3mp-mark-size: 94%; --t3mp-mark-y: 1%; }
[data-t3mp-mark="baseten"] { --t3mp-mark-size: 84%; --t3mp-mark-x: -3%; --t3mp-mark-y: 4%; }
[data-t3mp-mark="radiance"] { --t3mp-mark-x: 3%; --t3mp-mark-y: 2%; }
[data-t3mp-mark="local-inference"] { --t3mp-mark-size: 92%; }
body:not([data-ds-dark-theme]) [data-t3mp-icon-theme="dark"],
body[data-ds-dark-theme] [data-t3mp-icon-theme="light"] { display: none; }

.t3mp-toast {
  position: absolute; bottom: calc(100% + 8px); right: 0; z-index: 1200;
  max-width: 320px; padding: 8px 10px; border-radius: 10px;
  background: var(--dsw-alias-bg-overlay); box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.4;
}
`

    // ------------------------------------------------------------------ apply

    /**
     * Required client services: the seat registry, locale, the model faces, and
     * the remote namespaces. `remote.session` is listed because
     * `modelDirectories.directoryFor` runs behind the caller-context tracker,
     * and because this plugin reads the catalog for provider availability.
     */
    const inject = ['slots', 'locale', 'sessions', 'modelDirectories', 'remote', 'remote.session']

    /**
     * Client plugin body: register the plugin's dictionaries and shadow the
     * composer model seat with the T3 picker.
     * @param ctx - the plugin's client context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 't3-model-picker: dictionaries')
      ctx.effect(() => {
        const tag = document.createElement('style')
        tag.dataset.t3ModelPicker = ''
        tag.textContent = CSS
        document.head.appendChild(tag)
        return () => { tag.remove() }
      }, 't3-model-picker: styles')

      const favorites = createFavoritesStore()
      const providerIcons = createProviderIconStore()
      ctx.effect(() => {
        const refreshIcons = event => { if (event.key === ICONS_KEY || event.key === null) providerIcons.refresh() }
        window.addEventListener('storage', refreshIcons)
        return () => { window.removeEventListener('storage', refreshIcons) }
      }, 't3-model-picker: provider icons')
      const routable = createRoutableStore(ctx.remote)
      const providerBrands = createProviderBrandStore()
      ctx.effect(() => {
        providerBrands.load()
        return providerBrands.dispose
      }, 't3-model-picker: provider icon hints')

      const refresh = () => {
        void routable.load()
        providerBrands.refresh()
      }
      ctx.on('connection/reset', () => {
        void routable.load()
        providerBrands.refresh(true)
      })
      ctx.remote.$on('llm/adapters-updated', refresh)
      ctx.remote.$on('settings/document-updated', refresh)

      // Cmd/Ctrl+Shift+M opens and closes the card. It has to be
      // document-wide and live while the card is closed, so it lives here
      // rather than in the component, and it claims the chord with
      // stopImmediatePropagation so a host binding on the same keys never also
      // runs.
      ctx.effect(() => {
        const onKeyDown = (event) => {
          if (!isToggleChord(event)) return
          const target = toggleTarget()
          if (target === null) return
          event.preventDefault()
          event.stopImmediatePropagation()
          target.toggle()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => { window.removeEventListener('keydown', onKeyDown, true) }
      }, 't3-model-picker: toggle chord')

      ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
        name: 'conversation.input.model',
        // Lower than the shipped seat's default 0: same cell, different
        // priority, so this entry is the one the composer renders.
        priority: -1,
        locale: NS,
        inject: (sessionId) => {
          const directory = ctx.modelDirectories.directoryFor(sessionId)
          const sessions = ctx.sessions
          const available = sessions.subagentAddress(sessionId) === undefined
          return {
            available,
            directory: directory.store,
            load: () => {
              if (available) directory.load().catch(() => { /* surfaced on the store */ })
            },
            select: selection => available
              ? directory.select(selection)
              : Promise.resolve(undefined),
            favorites,
            providerIcons,
            providerBrands,
            routable,
          }
        },
      }, ModelPicker))
    }

    return { inject, apply }
  },
})
