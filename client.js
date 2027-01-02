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
 * Shape and behavior follow T3 Code's ProviderModelPicker: a 52px provider
 * rail on the left (Favorites first), a search field at the top of
 * the results column, an inline provider icon and a star toggle per row, and
 * Cmd/Ctrl+1..9 jump shortcuts for the first nine rows of
 * the visible list. Four deliberate departures:
 *   - search results are grouped under provider headings, where T3 renders one
 *     flat ranked list;
 *   - reasoning effort sits beside the models, or in a footer submenu when
 *     the viewport cannot fit both lists;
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
    const {
      Button, Checkbox, Input, Menu, MenuSurface, ShortcutKeys, Tag,
      IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular,
      IconChevronRightOutlineRegular, IconSearchOutlineRegular, IconRefreshOutlineRegular,
      IconUploadOutlineRegular, IconWarningOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')

    const h = React.createElement
    const {
      memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
    } = React

    /** Dictionary namespace owned by this plugin. */
    const NS = 't3ModelPicker'

    // Only plugin-owned literals go into the line. Inspect errors solely to skip cancellation.
    function warnFailure(purpose, stage, code, error) {
      try {
        if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return
        console.warn(`[t3-model-picker] purpose=${purpose} stage=${stage} code=${code}`)
      } catch { /* A missing or throwing console must not affect the picker. */ }
    }

    /** Favorites persistence key; the value is a JSON array of `{ provider, model }`. */
    const FAVORITES_KEY = 'dsh.t3-model-picker.favorites.v1'
    const TTL_KEY = 'dsh.t3-model-picker.catalog-ttl.v1'
    const TTL_OPTIONS = [1, 5, 15, 30, 60]

    const ICONS_KEY = 'dsh.t3-model-picker.provider-icons.v1'
    const ICON_SIDE = 64
    const ICON_INPUT_BYTES = 2 * 1024 * 1024
    const ICON_URL_CHARS = 32 * 1024
    // At most 512 KiB even if the storage implementation counts UTF-16 bytes.
    const ICON_STORE_CHARS = 256 * 1024
    const ICON_COUNT = 64
    const ICON_ACCEPT = 'image/png,image/jpeg,image/webp'
    const ICON_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
    const PNG_URL = 'data:image/png;base64,'
    const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/u
    const SLUG_RE = /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/u
    const SEP_RE = /[_-]+/u
    const SEP_GLOBAL_RE = /[_-]+/gu
    const SPACE_RE = /\s+/u
    const ALIAS_SEP_RE = /[\s_]+/gu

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
    const REFRESH_FEEDBACK_MS = 1800

    /** Number of models reachable through the jump chord (Cmd/Ctrl+1..9). */
    const JUMP_COUNT = 9

    /** Score subtracted from a favorite so favorites win near-ties (T3's boost). */
    const FAVORITE_SCORE_BOOST = 24

    const EMPTY_ARRAY = Object.freeze([])

    /** Virtualization thresholds and layout constants for large catalogs. */
    const VIRTUAL_THRESHOLD = 64
    const VIRTUAL_OVERSCAN = 8
    const VIRTUAL_MARGIN = 3
    const DEFAULT_ROW_HEIGHT = 38
    const DEFAULT_HEAD_HEIGHT = 23
    const ROW_GAP = 2
    const SECTION_GAP = 4
    const LIST_PADDING_Y = 6
    const DEFAULT_VIEWPORT_HEIGHT = 264

    const EN = {
      'settings.saved': 'Saved only',
      'settings.previous': 'Previous',
      'settings.next': 'Next',
      'settings.noSaved': 'No favorites or saved reasoning efforts.',
      'settings.effort': 'Reasoning effort: ',
      'settings.clear': 'Clear',
      'settings.clearFor': 'Clear saved reasoning effort for {name}',
      'settings.read': 'Could not read saved preferences.',
      'settings.low': 'Low',
      'settings.medium': 'Medium',
      'settings.high': 'High',
      'settings.minimal': 'Minimal',
      'settings.xhigh': 'Extra high',
      'settings.max': 'Max',
      'settings.none': 'None',
      'settings.off': 'Off',
      'settings.search': 'Search models or providers…',
      'settings.ttl': 'Model list cache duration',
      'settings.minute': '1 minute',
      'settings.minutes': '{count} minutes',
      'settings.refresh': 'Refresh now',
      'settings.refreshing': 'Refreshing…',
      'settings.failed': 'Refresh failed. Try again later.',
      'settings.busy': 'Wait for model selection to finish.',
      'settings.updated': 'Refreshed',
      'settings.storage': 'Could not save changes in this browser.',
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
      'trigger.setup': 'Set up models',
      'empty.setup': 'No models available',
      'empty.guide': 'Connect a provider in Settings → Models.',
      'status.details': 'Provider details',
      'empty.favorites': 'No favorites here yet. Star a model to add it.',
      'empty.models': 'No models found',
      'status.loading': 'Loading models…',
      'error.load': 'Catalog failed to load: {message}',
      'error.action': 'Model selection failed: {message}',
      'error.sessionInUse': 'This session is already in use, possibly by another running DSH instance (such as dsh web or the desktop app). Quit other running DSH instances and try again.',
      'action.retry': 'Retry',
      'effort.row': 'Effort',
      'effort.title': 'Reasoning effort',
      'effort.fixed': 'Not adjustable for this model',
      'effort.fixedShort': 'Not adjustable',
      'effort.forModel': 'Effort · {model}',
      'effort.notSaved': 'Effort applied, but this browser could not remember it.',
      'effort.providerDefault': 'Default',
      'effort.follow': 'Default',
      'effort.followNamed': 'Default ({level})',
      'effort.back': 'Back',
      'warning.groupLoad': '{name} failed to load: {message}',
      'group.oneModel': '1 model',
      'group.models': '{count} models',
      'shortcut.aria': 'Shortcut {label}',
    }

    const ZH = {
      'settings.saved': '仅看已保存',
      'settings.previous': '上一页',
      'settings.next': '下一页',
      'settings.noSaved': '暂无收藏或已记住的推理强度。',
      'settings.effort': '推理强度：',
      'settings.clear': '清除',
      'settings.clearFor': '清除 {name} 记住的推理强度',
      'settings.read': '无法读取已保存的偏好。',
      'settings.low': '低',
      'settings.medium': '中',
      'settings.high': '高',
      'settings.minimal': '最低',
      'settings.xhigh': '超高',
      'settings.max': '最高',
      'settings.none': '无',
      'settings.off': '关闭',
      'settings.search': '搜索模型或提供方…',
      'settings.ttl': '模型列表缓存时间',
      'settings.minute': '1 分钟',
      'settings.minutes': '{count} 分钟',
      'settings.refresh': '立即刷新',
      'settings.refreshing': '正在刷新…',
      'settings.failed': '刷新失败，请稍后重试。',
      'settings.busy': '请等待模型切换完成。',
      'settings.updated': '已刷新',
      'settings.storage': '无法在此浏览器保存更改。',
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
      'trigger.setup': '设置模型',
      'empty.setup': '暂无可用模型',
      'empty.guide': '请前往「设置 → 模型」连接提供方。',
      'status.details': '提供方详情',
      'empty.favorites': '暂无可用收藏。为模型加星即可收藏。',
      'empty.models': '没有匹配的模型',
      'status.loading': '正在加载模型…',
      'error.load': '模型目录加载失败：{message}',
      'error.action': '模型切换失败：{message}',
      'error.sessionInUse': '当前会话已被占用，可能是其他正在运行的 DSH 导致的（如其他 dsh web、桌面端），请退出其他正在运行的 DSH 后重试。',
      'action.retry': '重试',
      'effort.row': '推理等级',
      'effort.title': '推理等级',
      'effort.fixed': '此模型不支持调整',
      'effort.fixedShort': '不支持调整',
      'effort.forModel': '推理等级 · {model}',
      'effort.notSaved': '推理等级已应用，但未能保存在此浏览器中。',
      'effort.providerDefault': '默认',
      'effort.follow': '默认',
      'effort.followNamed': '默认（{level}）',
      'effort.back': '返回',
      'warning.groupLoad': '{name} 加载失败：{message}',
      'group.oneModel': '1 个模型',
      'group.models': '{count} 个模型',
      'shortcut.aria': '快捷键 {label}',
    }

    // ---------------------------------------------------------------- search

    /** Lowercase and trim; the scoring tiers expect pre-normalized inputs. */
    function normalize(value) {
      return typeof value === 'string' ? value.trim().toLowerCase() : ''
    }

    /** 96-bit ASCII character presence bitmask (codes 32..127) for O(1) rejection. */
    function asciiMasks(text, target) {
      let m0 = target[0]
      let m1 = target[1]
      let m2 = target[2]
      for (let i = 0; i < text.length; i += 1) {
        const c = text.charCodeAt(i)
        if (c >= 32 && c < 128) {
          if (c < 64) m0 |= 1 << (c - 32)
          else if (c < 96) m1 |= 1 << (c - 64)
          else m2 |= 1 << (c - 96)
        }
      }
      target[0] = m0
      target[1] = m1
      target[2] = m2
    }

    /** Subsequence score with first-index, gap, span, and length penalties. */
    function scoreSubsequence(value, query) {
      const qLen = query.length
      if (qLen === 0) return 0
      const vLen = value.length
      if (vLen < qLen) return null
      let queryIndex = 0
      let targetCode = query.charCodeAt(0)
      let firstMatchIndex = -1
      let previousMatchIndex = -1
      let gapPenalty = 0
      for (let valueIndex = 0; valueIndex < vLen; valueIndex += 1) {
        if (vLen - valueIndex < qLen - queryIndex) return null
        if (value.charCodeAt(valueIndex) !== targetCode) continue
        if (firstMatchIndex === -1) firstMatchIndex = valueIndex
        if (previousMatchIndex !== -1) gapPenalty += valueIndex - previousMatchIndex - 1
        previousMatchIndex = valueIndex
        queryIndex += 1
        if (queryIndex === qLen) {
          const spanPenalty = valueIndex - firstMatchIndex + 1 - qLen
          const diff = vLen - qLen
          return firstMatchIndex * 2 + gapPenalty * 3 + spanPenalty + (diff > 64 ? 64 : diff)
        }
        targetCode = query.charCodeAt(queryIndex)
      }
      return null
    }

    /**
     * Score one normalized field against one normalized token.
     * Returns `[score, matchedSubstring]` packed as an integer: non-negative
     * score for substring matches, negative `-(score + 1)` for fuzzy matches,
     * or `NaN` for no match — avoiding object allocations in the hot loop.
     */
    function scoreField(value, token, base, allowFuzzy, best) {
      const first = value.indexOf(token)
      if (first !== -1) {
        const diff = value.length - token.length
        if (first === 0) {
          if (diff === 0) return base
          return base + 2 + (diff > 64 ? 64 : diff)
        }
        const lenPen = diff > 64 ? 64 : diff
        let pos = first
        while (pos !== -1) {
          const prev = value.charCodeAt(pos - 1)
          if (prev === 32 || prev === 45 || prev === 95 || prev === 47) {
            return base + 4 + pos * 2 + lenPen
          }
          pos = value.indexOf(token, pos + 1)
        }
        return base + 6 + first * 2 + lenPen
      }
      if (allowFuzzy && (best === null || base + 100 < best)) {
        const fuzzy = scoreSubsequence(value, token)
        if (fuzzy !== null) return -(base + 100 + fuzzy + 1)
      }
      return NaN
    }

    /** Tiered tokenized score over one pre-indexed row; null means no match. */
    function scoreIndexedRow(row, tokens, qm0, qm1, qm2) {
      if ((row.m0 & qm0) !== qm0 || (row.m1 & qm1) !== qm1 || (row.m2 & qm2) !== qm2) return null
      const fields = row.fields
      const lastIdx = fields.length - 1
      const combined = fields[lastIdx]
      let score = 0
      for (let tIdx = 0; tIdx < tokens.length; tIdx += 1) {
        const token = tokens[tIdx]
        const allowFuzzy = token.length >= 3
        if (!allowFuzzy && combined.indexOf(token) === -1) return null
        let best = null
        let matchedSubstring = false
        for (let index = 0; index < lastIdx; index += 1) {
          const base = index * 10
          if (best !== null && base >= best) break
          const value = fields[index]
          if (value === '') continue
          const raw = scoreField(value, token, base, allowFuzzy, best)
          if (raw !== raw) continue // NaN => no match
          let fieldScore
          if (raw < 0) {
            fieldScore = -raw - 1
          } else {
            fieldScore = raw
            matchedSubstring = true
          }
          if (best === null || fieldScore < best) best = fieldScore
        }
        // `combined` is individual fields joined by spaces and tokens have no
        // spaces, so any substring match in `combined` was already beaten by
        // its source field. Only cross-field fuzzy matching can win here.
        if (allowFuzzy && !matchedSubstring) {
          const lastBase = lastIdx * 10
          if (best === null || lastBase + 100 < best) {
            const fuzzy = scoreSubsequence(combined, token)
            if (fuzzy !== null) {
              const combinedScore = lastBase + 100 + fuzzy
              if (best === null || combinedScore < best) best = combinedScore
            }
          }
        }
        if (best === null) return null
        score += best
      }
      return score
    }

    // ------------------------------------------------------------- shortcuts

    /** Whether this platform renders the Command glyph (resolved once per window). */
    const IS_COMMAND_PLATFORM = (() => {
      const platform = typeof navigator === 'undefined' ? '' : String(navigator.platform ?? '')
      return /mac|iphone|ipad|ipod/i.test(platform)
    })()

    /** Precomputed Cmd/Ctrl+1..9 labels. */
    const JUMP_LABELS = Array.from(
      { length: JUMP_COUNT },
      (_, index) => `${IS_COMMAND_PLATFORM ? '⌘' : 'Ctrl+'}${index + 1}`,
    )

    /** The Cmd/Ctrl+Shift+M label for the open/close chord. */
    const TOGGLE_LABEL = IS_COMMAND_PLATFORM ? '⌘⇧M' : 'Ctrl+Shift+M'

    function composing(event) {
      // Safari can report only the IME process key on the final Enter.
      return event.isComposing || event.keyCode === 229
    }

    /** The jump index for a keydown event, or null. */
    function jumpIndexFromEvent(event) {
      if (composing(event) || event.shiftKey || event.altKey) return null
      const primary = IS_COMMAND_PLATFORM ? event.metaKey : event.ctrlKey
      if (!primary) return null
      const key = event.key
      if (typeof key !== 'string' || key.length !== 1) return null
      const code = key.charCodeAt(0)
      return code >= 49 && code <= 57 ? code - 49 : null
    }

    /**
     * Whether a keydown is the open/close chord: Cmd/Ctrl+Shift+M, with no Alt
     * beside it and no auto-repeat, so holding the chord does not flicker the
     * card. Shift is part of the chord, which keeps the bare Cmd/Ctrl+M text
     * binding in the composer working.
     */
    function isToggleChord(event) {
      if (composing(event) || !event.shiftKey || event.altKey || event.repeat) return false
      const primary = IS_COMMAND_PLATFORM ? event.metaKey : event.ctrlKey
      if (!primary) return false
      return event.code === 'KeyM' || (typeof event.key === 'string' && event.key.toLowerCase() === 'm')
    }

    // ----------------------------------------------------------- toggle chord

    /** Whether a node is in the document and actually laid out. */
    function isRendered(node) {
      return node?.isConnected === true && node.getClientRects().length > 0
    }

    /**
     * The mounted pickers, in mount order. The chord is document-wide and the
     * card has to answer it while closed, so one listener in `apply` serves
     * every seat; the seat that takes the keystroke is an already-open enabled
     * seat if any, else the last mounted one still on screen and not locked.
     */
    const mountedPickers = new Set()

    /** The picker the toggle chord drives, or null when none can take it. */
    function toggleTarget() {
      // enabled() can force layout. Check open seats first, then work back
      // from the most recently mounted closed seat until one is visible.
      for (const picker of mountedPickers) {
        if (mountedPickers.size === 1) return picker.enabled() ? picker : null
        if (picker.isOpen() && picker.enabled()) return picker
      }
      const pickers = [...mountedPickers]
      for (let i = pickers.length - 1; i >= 0; i -= 1) {
        const picker = pickers[i]
        if (!picker.isOpen() && picker.enabled()) return picker
      }
      return null
    }

    // ------------------------------------------------------- reasoning effort

    // One origin-local key per exact pair: other sessions/tabs can choose a
    // different model without overwriting this preference. Never key on labels.
    const EFFORT_PREFIX = 'dsh.t3-model-picker.effort.v1:'
    const effortListeners = new Set()
    function effortKey(provider, model) {
      return EFFORT_PREFIX + JSON.stringify([provider, model])
    }

    // Include saved overrides for models no longer offered, without reading
    // other applications' values or rewriting any of the original keys.
    function readEfforts() {
      const efforts = new Map()
      try {
        const storage = window.localStorage
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i)
          if (key === null || !key.startsWith(EFFORT_PREFIX)) continue
          const id = key.slice(EFFORT_PREFIX.length)
          let pair
          try { pair = JSON.parse(id) } catch { continue }
          if (!Array.isArray(pair) || pair.length !== 2
            || typeof pair[0] !== 'string' || typeof pair[1] !== 'string'
            || key !== effortKey(pair[0], pair[1])) continue
          const level = storage.getItem(key)
          if (level) efforts.set(id, { provider: pair[0], model: pair[1], level })
        }
        return efforts
      } catch (error) {
        warnFailure('effort', 'read', 'storage', error)
        return null
      }
    }

    function effortForSwitch(provider, model) {
      const { reasoning } = model
      if (reasoning === undefined) return undefined
      try {
        const saved = window.localStorage.getItem(effortKey(provider, model.id))
        if (saved !== null && reasoning.efforts.some(level => level.id === saved)) return saved
      } catch (error) {
        warnFailure('effort', 'read', 'storage', error)
      }
      // Omitting the override lets DSH resolve the model default at call time.
      return undefined
    }

    function rememberEffort({ provider, model, reasoningEffort }) {
      try {
        const key = effortKey(provider, model)
        if (reasoningEffort === undefined) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, reasoningEffort)
        for (const listener of effortListeners) listener()
        return true
      } catch (error) {
        // Browser preferences are optional; never turn an accepted host
        // selection into a failed action when storage is disabled or full.
        warnFailure('effort', 'write', 'storage', error)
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
        const list = []
        for (let i = 0; i < parsed.length; i += 1) {
          const entry = parsed[i]
          if (entry !== null && typeof entry === 'object'
            && typeof entry.provider === 'string' && typeof entry.model === 'string') {
            list.push({ provider: entry.provider, model: entry.model })
          }
        }
        return list
      } catch (error) {
        warnFailure('favorites', 'read', 'storage', error)
        return []
      }
    }

    const routeKey = (provider, model) => `${provider}\u0000${model}`

    function makeFavoritesSnapshot(list) {
      const keys = new Set()
      const providers = new Set()
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i]
        keys.add(routeKey(item.provider, item.model))
        providers.add(item.provider)
      }
      return { list, keys, providers }
    }

    /** Favorites as one subscribable value, persisted to localStorage per toggle. */
    function createFavoritesStore() {
      let value = makeFavoritesSnapshot(readFavorites())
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
          const key = routeKey(provider, model)
          const nextList = value.keys.has(key)
            ? value.list.filter(entry => !(entry.provider === provider && entry.model === model))
            : [...value.list, { provider, model }]
          value = makeFavoritesSnapshot(nextList)
          let saved = true
          try {
            window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(nextList))
          } catch (error) {
            warnFailure('favorites', 'write', 'storage', error)
            saved = false
          }
          for (const listener of [...listeners]) listener()
          return saved
        },
      }
    }

    // --------------------------------------------------------- provider icons

    function mapsEqual(left, right) {
      if (left === right) return true
      if (left.size !== right.size) return false
      for (const [key, val] of left) {
        if (!right.has(key) || right.get(key) !== val) return false
      }
      return true
    }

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
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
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
      if (encoded.length < 60 || encoded.length % 4 !== 0 || !BASE64_RE.test(encoded)) return false
      const decoded = window.atob(encoded.slice(0, 32))
      const bytes = new Uint8Array(decoded.length)
      for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i)
      const header = rasterHeader(bytes)
      return header?.type === 'image/png' && header.w === ICON_SIDE && header.h === ICON_SIDE
    }

    async function makeProviderIcon(file) {
      if (file.size > ICON_INPUT_BYTES) throw new IconError('icon.size')
      if (file.type && !ICON_TYPES.has(file.type)) throw new IconError('icon.format')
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
      for (let i = 0; i < entries.length; i += 1) {
        const pair = entries[i]
        if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && isStoredIcon(pair[1])) {
          icons.set(pair[0], pair[1])
        }
      }
      return icons
    }

    function createProviderIconStore() {
      const read = () => parseProviderIcons(window.localStorage.getItem(ICONS_KEY))
      let value = new Map()
      try { value = read() } catch (error) { warnFailure('provider-icons', 'read', 'storage', error) }
      const listeners = new Set()
      const publish = next => { value = next; for (const listener of [...listeners]) listener() }
      return {
        getSnapshot: () => value,
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        refresh() {
          try {
            const next = read()
            if (!mapsEqual(value, next)) publish(next)
          } catch (error) { warnFailure('provider-icons', 'read', 'storage', error) }
        },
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
          } catch (error) {
            if (error instanceof IconError) throw error
            warnFailure('provider-icons', 'write', 'storage', error)
            throw new IconError('icon.storage')
          }
        },
      }
    }

    /** Best-effort branding hints; this never reads settings in the browser. */
    function createProviderBrandStore() {
      let value = new Map()
      let request
      const listeners = new Set()
      const publish = next => {
        if (mapsEqual(value, next)) return
        value = next
        for (const listener of [...listeners]) listener()
      }
      const load = () => {
        if (request !== undefined || typeof window.fetch !== 'function') return
        const controller = new AbortController()
        request = controller
        const read = async () => {
          const response = await window.fetch('api/dsh-t3-model-picker/provider-icons', { signal: controller.signal })
          // The optional owner-only route may be absent or inaccessible to this viewer.
          if (response.status === 403 || response.status === 404) {
            if (request === controller) request = undefined
            return
          }
          if (!response.ok) throw new Error('Provider icon hints unavailable')
          const entries = await response.json()
          if (!Array.isArray(entries)) throw new Error('Invalid provider icon hints')
          if (request !== controller) return
          const next = new Map()
          for (let i = 0; i < entries.length; i += 1) {
            const pair = entries[i]
            if (Array.isArray(pair) && pair.length === 2
              && typeof pair[0] === 'string' && BUILTIN_ICONS.has(pair[1])) {
              next.set(pair[0], pair[1])
            }
          }
          publish(next)
        }
        void read().catch(error => {
          if (request !== controller) return
          request = undefined
          warnFailure('provider-icons', 'fetch', 'failed', error)
        })
      }
      const cancel = () => { request?.abort(); request = undefined }
      return {
        getSnapshot: () => value,
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        load,
        refresh(clear = false) {
          cancel()
          if (clear && value.size > 0) publish(new Map())
          load()
        },
        dispose: cancel,
      }
    }

    // ---------------------------------------------------------- availability

    /** Keep the last good provider routes while the Host catalog refreshes. */
    function createRoutableStore(ctx) {
      let value = null
      const listeners = new Set()
      const mounted = new Map()
      let latest
      let outstanding = 0
      let pending
      let cycle = 0
      let hostUpdate = false
      const settingsListeners = new Set()
      const active = () => mounted.size || settingsListeners.size
      let minutes = 5
      try {
        const saved = Number(window.localStorage.getItem(TTL_KEY))
        if (TTL_OPTIONS.includes(saved)) minutes = saved
      } catch (error) { warnFailure('catalog', 'read', 'storage', error) }
      let settings = { minutes, groups: EMPTY_ARRAY, failures: EMPTY_ARRAY, phase: 'idle' }
      const update = patch => {
        settings = { ...settings, ...patch }
        for (const listener of settingsListeners) listener()
      }
      let expiresFrom = Date.now()
      let cached = false
      let retryAt = 0
      let expiryTimer
      let openCount = 0

      const deadline = () => retryAt || expiresFrom + minutes * 60000
      const armExpiry = () => {
        window.clearTimeout(expiryTimer)
        if (!openCount || document.hidden || latest?.pending || pending !== undefined) return
        expiryTimer = window.setTimeout(() => {
          if (!document.hidden && openCount) void load(true)
        }, Math.max(0, deadline() - Date.now()))
      }

      const publish = providers => {
        const next = new Set(providers)
        if (value?.size === next.size && providers.every(id => value.has(id))) return
        value = next
        for (const listener of [...listeners]) listener()
      }

      const resolver = ctx.modelDirectories
      function acceptCatalog(result, requestId) {
        const validGroups = Array.isArray(result.groups) && result.groups.every(group =>
          typeof group?.id === 'string' && typeof group.name === 'string' && Array.isArray(group.models))
        if (!Array.isArray(result.routableProviders) || !validGroups) {
          warnFailure('availability', 'catalog', 'invalid')
          return false
        }
        cached = true
        expiresFrom = Date.now()
        retryAt = 0
        publish(result.routableProviders)
        update({ phase: 'ready', requestId, groups: result.groups,
          failures: Array.isArray(result.failures) ? result.failures : EMPTY_ARRAY })
        return true
      }
      const read = async (fresh) => {
        // 0.4 resolves refresh even on failure. An error can retain a stale value.
        if (fresh) await resolver.refreshCatalog()
        const state = await resolver.readCatalog()
        if (state?.status !== 'ready' || !state.value) return warnFailure('availability', 'catalog', 'failed')
        return state.value
      }

      const load = async (fresh = false, replace = false) => {
        if (!active()) return false
        // A wake or host event already queued a read. A manual retry can
        // bring it forward; ordinary opens just wait for that generation.
        if (!replace && pending !== undefined) {
          if (!fresh || latest?.pending) return false
          cancel()
        }
        for (const store of mounted.keys()) {
          if (selectionPending(store.getSnapshot())) {
            update({ phase: 'busy' })
            retryAt = Date.now() + 1500
            armExpiry()
            return false
          }
        }
        if (!replace && !fresh) {
          if (Date.now() < retryAt) return false
          if (Date.now() >= deadline()) fresh = true
          else if (cached) return true
        }
        // Catalog RPCs do not accept AbortSignal. Allow a replacement for a hung
        // pre-sleep operation, but never let a stream of signals pile up reads.
        if (latest?.pending && !replace) return false
        if (outstanding >= 2) {
          update({ phase: 'failed' })
          retryAt = Date.now() + 30000
          armExpiry()
          return false
        }
        const request = { pending: true }
        latest = request
        outstanding++
        update({ phase: 'loading', requestId: Symbol() })
        let ok = false
        try {
          const result = await read(fresh)
          if (result && latest === request) ok = acceptCatalog(result, settings.requestId)
        } catch (error) {
          if (latest === request) warnFailure('availability', 'catalog', 'failed', error)
        } finally {
          outstanding--
        }
        request.pending = false
        if (latest !== request) return false
        if (!ok) {
          retryAt = Date.now() + 30000
          update({ phase: 'failed' })
        }
        armExpiry()
        if (!ok || value.size === 0) return false
        for (const store of mounted.keys()) {
          const state = store.getSnapshot()
          if (state.status !== 'ready' || state.groups.length === 0
            || (state.current && !value.has(state.current.provider))) return false
        }
        return true
      }

      const cancel = () => {
        cycle++
        window.clearTimeout(pending)
        pending = undefined
      }
      const stopIfUnused = () => {
        if (active()) return
        cancel()
        if (latest?.pending) {
          latest = undefined
          cached = false
          update({ phase: 'idle' })
        }
      }
      const delays = [150, 1500, 5000, 15000]
      const schedule = attempt => {
        const id = ++cycle
        pending = window.setTimeout(async () => {
          pending = undefined
          if (document.hidden || !active()) return
          // The resolver already invalidates its generation on Host events.
          const fresh = !hostUpdate
          hostUpdate = false
          const retry = attempt + 1 < delays.length
          // A transport restored before the network can hang rather than reject.
          if (retry) pending = window.setTimeout(() => schedule(attempt + 1), 8000)
          const ready = await load(fresh, true)
          if (id !== cycle) return
          cancel()
          if (retry && !ready) schedule(attempt + 1)
          else armExpiry()
        }, delays[attempt])
      }
      const recover = (fromHost = false) => {
        cancel()
        window.clearTimeout(expiryTimer)
        cached = false
        latest = undefined
        if (document.hidden || !active()) {
          hostUpdate = false
          return
        }
        if (fromHost) hostUpdate = true
        schedule(0)
      }
      const listen = () => {
        let last = Date.now()
        const wake = event => {
          if (event?.type === 'pageshow' && event.persisted === false) return
          last = Date.now()
          recover()
        }
        // A foreground laptop can resume without blur, visibility or focus events.
        const timer = window.setInterval(() => {
          const now = Date.now()
          if (now - last > 25000) wake()
          last = now
        }, 10000)
        // Other DSH controls can refresh the shared catalog between our TTL checks.
        // A pending read already joins the latest host generation.
        const { catalogState } = resolver
        const unsubscribe = catalogState.subscribe(() => {
          if (latest?.pending) return
          const state = catalogState.getSnapshot()
          if (state.status === 'ready' && state.value && acceptCatalog(state.value)) armExpiry()
        })
        const signals = [[window, 'focus'], [window, 'pageshow'], [window, 'online'],
          [document, 'visibilitychange'], [document, 'resume']]
        for (const [target, type] of signals) target.addEventListener(type, wake)
        return () => {
          unsubscribe()
          window.clearInterval(timer)
          window.clearTimeout(expiryTimer)
          latest = undefined
          cancel()
          for (const [target, type] of signals) target.removeEventListener(type, wake)
        }
      }
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        listen,
        recover,
        settings: {
          getSnapshot: () => settings,
          refresh() {
            // load publishes the new request synchronously, before awaiting the catalog.
            const previous = settings.requestId
            void load(true)
            return settings.requestId === previous ? null : settings.requestId
          },
          isCurrentProvider(id) {
            for (const store of mounted.keys()) {
              if (store.getSnapshot().current?.provider === id) return true
            }
            return false
          },
          subscribe(listener) {
            settingsListeners.add(listener)
            return () => {
              settingsListeners.delete(listener)
              stopIfUnused()
            }
          },
          setMinutes(next) {
            if (!TTL_OPTIONS.includes(next)) return false
            try { window.localStorage.setItem(TTL_KEY, String(next)) }
            catch (error) { warnFailure('catalog', 'write', 'storage', error); return false }
            minutes = next
            update({ minutes })
            armExpiry()
            return true
          },
        },
        watch() {
          openCount++
          armExpiry()
          return () => { openCount--; armExpiry() }
        },
        mount(store) {
          mounted.set(store, (mounted.get(store) ?? 0) + 1)
          return () => {
            const count = mounted.get(store) - 1
            if (count) mounted.set(store, count)
            else mounted.delete(store)
            stopIfUnused()
          }
        },
        load,
      }
    }

    // ------------------------------------------------------------------ icons

    // Neither supported host exports a favorite star.
    function makeStarIcon(filled, className) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: false,
        className,
      }, h('polygon', {
        points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2',
      }))
    }

    // Constant icon elements so React short-circuits reconciliation by identity.
    const SEARCH_ICON_EL = h(IconSearchOutlineRegular, { size: 16 })
    const CHANGE_ICON_EL = h(IconUploadOutlineRegular, { size: 16 })
    const REFRESH_ICON_EL = h(IconRefreshOutlineRegular, { size: 16 })
    const REFRESHED_ICON_EL = h(IconCheckOutlineRegular, { size: 16, 'aria-hidden': true })
    const CHEVRON_CLOSED_EL = h(IconChevronDownOutlineRegular, { className: 't3mp-chevron' })
    const CHEVRON_OPEN_EL = h(IconChevronDownOutlineRegular, { className: 't3mp-chevron t3mp-chevron-open' })
    const EFFORT_CHEVRON_EL = h(IconChevronRightOutlineRegular, { className: 't3mp-effort-chevron' })
    const BACK_CHEVRON_EL = h(IconChevronLeftOutlineRegular)
    const ROW_CHECK_EL = h(IconCheckOutlineRegular, { className: 't3mp-check' })
    const BADGE_WARNING_ICON_EL = h(IconWarningOutlineRegular, { size: 14 })
    const TOAST_WARNING_ICON_EL = h(IconWarningOutlineRegular)
    const TTL_ARROW_ICON_EL = h(IconChevronDownOutlineRegular, { size: 16, 'aria-hidden': true, className: 't3mp-ttl-arrow' })
    const TTL_CHECK_ICON_EL = h(IconCheckOutlineRegular, { size: 14, 'aria-hidden': true })
    const JUMP_SHORTCUTS = JUMP_LABELS.map((_, index) => `${IS_COMMAND_PLATFORM ? 'Meta' : 'Control'}+${index + 1}`)
    const JUMP_HINTS = JUMP_LABELS.map(label => h(ShortcutKeys, { keys: [label] }))
    const ROW_STAR_ON_EL = makeStarIcon(true, 't3mp-star-icon')
    const ROW_STAR_OFF_EL = makeStarIcon(false, 't3mp-star-icon')
    const RAIL_STAR_EL = makeStarIcon(true, 't3mp-rail-icon')

    const initialsCache = new Map()
    /**
     * T3's provider glyph fallback: up to two initials of the display name,
     * tinted by a per-provider accent derived from the provider id.
     * @param name - the provider display name.
     * @returns the initials.
     */
    function initialsOf(name) {
      const key = String(name ?? '')
      const cached = initialsCache.get(key)
      if (cached !== undefined) return cached
      const words = key.replace(SEP_GLOBAL_RE, ' ').split(SPACE_RE).filter(Boolean)
      let result
      if (words.length === 0) result = '?'
      else if (words.length === 1) result = Array.from(words[0]).slice(0, 2).join('').toUpperCase()
      else result = words.slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toUpperCase()
      if (initialsCache.size >= 512) initialsCache.clear()
      initialsCache.set(key, result)
      return result
    }

    const displayNameCache = new Map()
    /** A slug-shaped provider name (`command-code`, `opencode_go`) as words. */
    function displayProviderName(name) {
      const value = String(name ?? '')
      const cached = displayNameCache.get(value)
      if (cached !== undefined) return cached
      const result = SLUG_RE.test(value)
        ? value.split(SEP_RE).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
        : value
      if (displayNameCache.size >= 512) displayNameCache.clear()
      displayNameCache.set(value, result)
      return result
    }

    const ACCENTS = ['#e06c75', '#61afef', '#98c379', '#e5c07b', '#c678dd', '#56b6c2', '#d19a66', '#7f9cf5']
    const ACCENT_STYLES = ACCENTS.map(color => Object.freeze({ '--t3mp-accent': color }))

    /** A stable accent style object for one provider id. */
    function accentStyleOf(providerId) {
      let hash = 0
      for (let index = 0; index < providerId.length; index += 1) {
        hash = (hash * 31 + providerId.charCodeAt(index)) >>> 0
      }
      return ACCENT_STYLES[hash % ACCENTS.length]
    }

    const resolvedBuiltinIcons = new Map()
    function resolveBuiltinAsset(icon) {
      if (!icon) return undefined
      const cached = resolvedBuiltinIcons.get(icon)
      if (cached !== undefined) return cached
      const asset = BUILTIN_ICONS.get(icon)
      if (asset === undefined) return undefined
      const files = Array.isArray(asset) ? asset : [asset]
      const urls = Object.freeze(files.map(
        file => require.asset(`plugins/@wuzicangjie/dsh-t3-model-picker/assets/provider-icons/${file}`),
      ))
      const resolved = Object.freeze({ icon, urls })
      resolvedBuiltinIcons.set(icon, resolved)
      return resolved
    }

    function iconAlias(text) {
      return ICON_ALIASES.get(text.trim().toLowerCase().replace(ALIAS_SEP_RE, '-'))
    }

    function builtinIcon(providerId, name, brand) {
      // A cloud hostname beats a display label, but a loopback endpoint can
      // belong to a named local gateway such as Radiance with its own mark.
      const icon = brand && brand !== 'local-inference'
        ? brand : iconAlias(providerId) ?? iconAlias(name) ?? brand
      return resolveBuiltinAsset(icon)
    }

    const ProviderGlyph = memo(function ProviderGlyph({
      providerId, name, className, image, builtin, accentStyle, initials,
    }) {
      const [brokenImage, setBrokenImage] = useState(null)
      const [brokenBuiltins, setBrokenBuiltins] = useState(null)
      const onCustomError = useCallback((event) => {
        const src = event.currentTarget.getAttribute('src')
        if (src) setBrokenImage(src)
      }, [])
      const onBuiltinError = useCallback((event) => {
        const src = event.currentTarget.getAttribute('src')
        if (!src) return
        setBrokenBuiltins(prev => {
          const same = prev !== null && prev.id === providerId
          if (same && prev.srcs.has(src)) return prev
          const next = new Set(same ? prev.srcs : undefined)
          next.add(src)
          return { id: providerId, srcs: next }
        })
      }, [providerId])

      const custom = image && image !== brokenImage
      let content
      let unframed = false
      if (custom) {
        content = h('img', {
          key: image, src: image, alt: '', draggable: false, decoding: 'async',
          onError: onCustomError,
        })
      } else {
        const rawUrls = builtin?.urls
        const brokenSet = brokenBuiltins !== null && brokenBuiltins.id === providerId ? brokenBuiltins.srcs : null
        const sources = rawUrls === undefined
          ? EMPTY_ARRAY
          : brokenSet === null
            ? rawUrls
            : rawUrls.filter(src => !brokenSet.has(src))
        if (sources.length > 0) {
          unframed = true
          content = sources.length === 1
            ? h('img', {
              key: sources[0], src: sources[0], alt: '', draggable: false, decoding: 'async',
              onError: onBuiltinError,
            })
            : [
              h('img', {
                key: sources[0], src: sources[0], alt: '', draggable: false, decoding: 'async',
                'data-t3mp-icon-theme': 'light',
                onError: onBuiltinError,
              }),
              h('img', {
                key: sources[1], src: sources[1], alt: '', draggable: false, decoding: 'async',
                'data-t3mp-icon-theme': 'dark',
                onError: onBuiltinError,
              }),
            ]
        } else {
          content = initials ?? initialsOf(name)
        }
      }

      return h('span', {
        className,
        'data-t3mp-glyph': providerId,
        'data-t3mp-unframed': unframed ? '' : undefined,
        'data-t3mp-mark': unframed ? builtin.icon : undefined,
        'aria-hidden': true,
        style: unframed ? undefined : (accentStyle ?? accentStyleOf(providerId)),
      }, content)
    })

    // Keyed by provider so a late decode cannot change a different row.
    function ProviderSettings({ provider, custom, store, brand, t, expanded, onToggle, children }) {
      const name = provider.name === provider.id ? provider.name : `${provider.name} (${provider.id})`
      const count = provider.rows.length
      const countLabel = t(count === 1 ? 'group.oneModel' : 'group.models', { count })
      const changeRef = useRef(null)
      const fileRef = useRef(null)
      const revision = useRef(0)
      const [notice, setNotice] = useState(null)
      useLayoutEffect(() => () => { revision.current++ }, [])
      const focusChange = () => { changeRef.current?.focus({ preventScroll: true }) }
      const showError = error => setNotice({ error: true, key: error instanceof IconError ? error.message : 'icon.decode' })
      const onFile = async (event) => {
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
      return h('div', { 'data-t3mp-provider': provider.id },
        h('div', { className: 't3mp-setting-row' },
          h(Button, {
            size: 'sm', className: 't3mp-provider-toggle', 'aria-expanded': expanded,
            title: name, 'aria-label': `${name} · ${countLabel}`, disabled: !count,
            onClick: () => onToggle(provider.id),
          },
            expanded ? CHEVRON_CLOSED_EL : EFFORT_CHEVRON_EL,
            h(ProviderGlyph, {
              className: 't3mp-rail-glyph', providerId: provider.id, name: provider.name,
              image: custom, builtin: builtinIcon(provider.id, provider.name, brand),
            }),
            h('span', { className: 't3mp-grow' }, provider.duplicate ? name : provider.name),
            h('span', { className: 't3mp-count', title: countLabel }, count),
          ),
          h(Button, {
            ref: changeRef, size: 'sm', variant: 'outline', 'data-t3mp-icon-change': '',
            'aria-label': t('icon.changeFor', { name }), title: t('icon.hint'),
            onClick: () => {
              focusChange()
              fileRef.current.click()
            },
          }, CHANGE_ICON_EL, h('span', null, t('icon.change'))),
          h('input', {
            ref: fileRef, type: 'file', hidden: true, accept: ICON_ACCEPT, 'data-t3mp-icon-file': '',
            // React's bubbling onCancel is not delegated for file inputs.
            'aria-label': t('icon.changeFor', { name }), onChange: onFile, onCancelCapture: focusChange,
          }),
          custom ? h(Button, {
            size: 'sm', variant: 'outline', 'data-t3mp-icon-reset': '',
            'aria-label': t('icon.resetFor', { name }), title: t('icon.reset'),
            onClick: () => {
              revision.current++
              focusChange() // Reset itself disappears on success.
              try { store.set(provider.id, null); setNotice({ key: 'icon.restored' }) }
              catch (error) { showError(error) }
            },
          }, REFRESH_ICON_EL, h('span', null, t('icon.reset'))) : null,
        ),
        notice ? h('div', {
          'data-t3mp-icon-status': '', role: notice.error ? 'alert' : 'status',
        }, t(notice.key)) : null,
        children,
      )
    }

    // ------------------------------------------------------------------ store

    /** Subscribe a component to one snapshot store (preserves `this` binding for host stores). */
    function useSnapshot(store) {
      const subscribe = useCallback(listener => store.subscribe(listener), [store])
      const getSnapshot = useCallback(() => store.getSnapshot(), [store])
      return useSyncExternalStore(subscribe, getSnapshot)
    }

    function computeRange(scrollTop, layout, vpHeight, padding = LIST_PADDING_Y) {
      const count = layout.count
      if (count === 0) return { start: 0, end: 0, visStart: 0, visEnd: 0 }
      const contentTop = Math.max(0, scrollTop - padding)
      let visStart
      let visEnd
      if (!layout.grouped) {
        visStart = Math.max(0, Math.floor(contentTop / layout.stride))
        visEnd = Math.min(count, Math.ceil((contentTop + vpHeight) / layout.stride))
      } else {
        visStart = findOffsetIndex(layout.offsets, count, contentTop)
        visEnd = Math.min(count, findOffsetIndex(layout.offsets, count, contentTop + vpHeight) + 1)
      }
      return {
        start: Math.max(0, visStart - VIRTUAL_OVERSCAN),
        end: Math.min(count, visEnd + VIRTUAL_OVERSCAN),
        visStart,
        visEnd,
      }
    }

    const PROVIDERS_PER_PAGE = 8
    const PREFERENCE_HEIGHT = 40
    const PREFERENCE_VISIBLE = 6
    const PREFERENCE_OVERSCAN = 3
    const PREFERENCE_LIST_STYLE = Object.freeze({ maxHeight: PREFERENCE_VISIBLE * PREFERENCE_HEIGHT })
    const PREFERENCE_ROW_STYLE = Object.freeze({ height: PREFERENCE_HEIGHT })
    const EFFORT_LABELS = new Set(['low', 'medium', 'high', 'minimal', 'xhigh', 'max', 'none', 'off'])

    const prefKey = row => row.id ??= JSON.stringify([row.provider, row.model])
    const prefFavKey = row => row.favKey ??= routeKey(row.provider, row.model)
    const prefNormName = row => row.normName ??= normalize(row.name)
    const prefNormModel = row => row.normModel ??= normalize(row.model)

    function makePreferenceRow(provider, model, name = model) {
      return { id: null, favKey: null, provider, model, name, normName: null, normModel: null }
    }

    const PreferenceRow = memo(function PreferenceRow({
      row, id, count, posInSet, favorite, favLabel, effortPrefix, effortLabel,
      clearText, clearLabel, ambiguous, onFavorite, onClear,
    }) {
      const { provider, model, name } = row
      const route = `${provider} / ${model}`
      return h('div', {
        className: 't3mp-setting-row', 'data-t3mp-preference': id, style: PREFERENCE_ROW_STYLE,
        role: 'listitem', 'aria-setsize': count, 'aria-posinset': posInSet,
      },
        h(Button, {
          size: 'sm', 'data-t3mp-favorite': '', 'aria-pressed': favorite,
          'aria-label': `${favLabel} · ${route}`, title: favLabel,
          onClick: event => onFavorite(event.currentTarget, provider, model),
        }, favorite ? ROW_STAR_ON_EL : ROW_STAR_OFF_EL),
        h('span', { className: 't3mp-grow', title: name === model ? route : `${name} · ${route}` },
          ambiguous ? `${name} (${model})` : name),
        effortLabel ? h('span', { className: 't3mp-saved-level', title: effortPrefix + effortLabel },
          h('span', null, effortPrefix), effortLabel) : null,
        effortLabel ? h(Button, {
          size: 'sm', 'data-t3mp-clear': '', 'aria-label': clearLabel,
          onClick: event => onClear(event.currentTarget, provider, model),
        }, clearText) : null,
      )
    })

    // Fixed-height, single-line rows keep the scrollbar independent of which models have overrides.
    function PreferenceList({ filterKey, group, favorites, saved, efforts, onEdit, t }) {
      const { rows, names } = group
      const count = rows.length
      const [first, setFirst] = useState(0)
      const clampedFirst = Math.max(0, Math.min(first, count - PREFERENCE_VISIBLE))
      const start = count === 0 ? 0 : Math.max(0, clampedFirst - PREFERENCE_OVERSCAN)
      const end = count === 0 ? 0 : Math.min(count, clampedFirst + PREFERENCE_VISIBLE + PREFERENCE_OVERSCAN)
      const listRef = useRef(null)
      const pendingFocus = useRef(null)
      useLayoutEffect(() => {
        pendingFocus.current = null
        if (listRef.current && listRef.current.scrollTop !== 0) listRef.current.scrollTop = 0
        setFirst(0)
      }, [filterKey])
      useLayoutEffect(() => {
        if (pendingFocus.current === null) return
        listRef.current.querySelector(pendingFocus.current)?.focus()
        pendingFocus.current = null
      }, [first])
      const onFavorite = useCallback(
        (button, provider, model) => onEdit(button, favorites.toggle(provider, model)),
        [favorites, onEdit],
      )
      const onClear = useCallback(
        (button, provider, model) => onEdit(button, rememberEffort({ provider, model })),
        [onEdit],
      )
      function navigate(event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        const row = event.target.closest('[aria-posinset]')
        const current = row ? Number(row.getAttribute('aria-posinset')) - 1 : first
        let index
        switch (event.key) {
          case 'Home': index = 0; break
          case 'End': index = count - 1; break
          case 'ArrowUp': index = current - 1; break
          case 'ArrowDown': index = row ? current + 1 : current; break
          case 'PageUp': index = current - PREFERENCE_VISIBLE; break
          case 'PageDown': index = current + PREFERENCE_VISIBLE; break
          default: return
        }
        event.preventDefault()
        index = Math.max(0, Math.min(count - 1, index))
        const selector = `[aria-posinset="${index + 1}"] [data-t3mp-favorite]`
        const target = listRef.current.querySelector(selector)
        if (target) target.focus()
        else {
          // Mount the new window before transferring keyboard focus.
          pendingFocus.current = selector
          listRef.current.scrollTop = index * PREFERENCE_HEIGHT
          setFirst(index)
        }
      }
      const hasFavs = saved.providers.has(group.id)
      const favAddText = t('favorite.add')
      const favRemoveText = t('favorite.remove')
      const effortPrefix = efforts ? t('settings.effort') : ''
      const clearText = efforts ? t('settings.clear') : ''
      const items = []
      for (let i = start; i < end; i += 1) {
        const row = rows[i]
        const id = prefKey(row)
        const favorite = hasFavs && saved.keys.has(prefFavKey(row))
        const level = efforts ? efforts.get(id)?.level : undefined
        const effortLabel = level ? (EFFORT_LABELS.has(level) ? t(`settings.${level}`) : level) : undefined
        items.push(h(PreferenceRow, {
          key: id,
          row,
          id,
          count,
          posInSet: i + 1,
          favorite,
          favLabel: favorite ? favRemoveText : favAddText,
          effortPrefix,
          effortLabel,
          clearText,
          clearLabel: level ? t('settings.clearFor', { name: `${row.provider} / ${row.model}` }) : undefined,
          ambiguous: names.get(row.name) > 1 && row.name !== row.model,
          onFavorite,
          onClear,
        }))
      }
      return h('div', {
        ref: listRef, className: 't3mp-preference-list scrollable', role: 'list', 'aria-label': group.name,
        onKeyDown: navigate,
        tabIndex: count > PREFERENCE_VISIBLE ? 0 : undefined, style: PREFERENCE_LIST_STYLE,
        onScroll: event => setFirst(Math.max(0, Math.floor(event.currentTarget.scrollTop / PREFERENCE_HEIGHT))),
      }, h('div', {
        className: 't3mp-virtual',
        style: { paddingTop: start * PREFERENCE_HEIGHT, paddingBottom: (count - end) * PREFERENCE_HEIGHT },
      }, items))
    }

    // Catalog labels win, but entries left behind by offline providers remain editable.
    function buildPreferenceCatalog(groups) {
      const byId = new Map()
      const providerNames = new Map()
      for (const group of groups) {
        let entry = byId.get(group.id)
        if (entry === undefined) {
          const name = displayProviderName(group.name) || group.id
          entry = {
            id: group.id, name, terms: [normalize(group.id), normalize(name), normalize(group.name)],
            models: new Set(), names: new Map(), rows: [], duplicate: false,
          }
          byId.set(group.id, entry)
          providerNames.set(name, (providerNames.get(name) ?? 0) + 1)
        }
        for (const model of group.models) {
          if (entry.models.has(model.id)) continue
          entry.models.add(model.id)
          const label = model.name || model.id
          entry.rows.push(makePreferenceRow(entry.id, model.id, label))
          entry.names.set(label, (entry.names.get(label) ?? 0) + 1)
        }
      }
      const rows = [...byId.values()]
      for (const entry of rows) entry.duplicate = providerNames.get(entry.name) > 1
      return { rows, byId, providerNames }
    }

    function mergeOfflinePreferences(catalog, saved, efforts, icons) {
      let extraModels = null
      let extraProviders = null
      const addModel = (provider, model) => {
        const online = catalog.byId.get(provider)
        if (online?.models.has(model)) return
        if (online === undefined) (extraProviders ??= new Set()).add(provider)
        const map = extraModels ??= new Map()
        let set = map.get(provider)
        if (set === undefined) map.set(provider, set = new Set())
        set.add(model)
      }
      for (const item of saved.list) addModel(item.provider, item.model)
      if (efforts) for (const item of efforts.values()) addModel(item.provider, item.model)
      for (const id of icons.keys()) if (!catalog.byId.has(id)) (extraProviders ??= new Set()).add(id)
      if (extraModels === null && extraProviders === null) return catalog.rows

      const appendRows = (providerId, added, rows, names) => {
        for (const model of added) {
          rows.push(makePreferenceRow(providerId, model))
          names.set(model, (names.get(model) ?? 0) + 1)
        }
      }
      const result = catalog.rows.map(provider => {
        const added = extraModels?.get(provider.id)
        const dup = !provider.duplicate && extraProviders?.has(provider.name)
        if (!added && !dup) return provider
        if (!added) return { ...provider, duplicate: true }
        const rows = provider.rows.slice()
        const names = new Map(provider.names)
        appendRows(provider.id, added, rows, names)
        return { ...provider, duplicate: provider.duplicate || Boolean(dup), rows, names }
      })
      if (extraProviders !== null) {
        for (const id of extraProviders) {
          const rows = []
          const names = new Map()
          const added = extraModels?.get(id)
          if (added) appendRows(id, added, rows, names)
          result.push({ id, name: id, terms: [normalize(id)], duplicate: catalog.providerNames.has(id), rows, names })
        }
      }
      return result
    }

    function ModelPreferences({ t, groups, favorites, saved, loading, providerIcons, providerBrands }) {
      const icons = useSnapshot(providerIcons)
      const brands = useSnapshot(providerBrands)
      const [query, setQuery] = useState('')
      const [savedOnly, setSavedOnly] = useState(false)
      const [expanded, setExpanded] = useState(() => new Set())
      const [foldedMatches, setFoldedMatches] = useState(() => new Set())
      const [page, setPage] = useState(0)
      const [matchPage, setMatchPage] = useState(0)
      const savedOnlyRef = useRef(null)
      const editedRow = useRef(null)
      const [efforts, setEfforts] = useState(readEfforts)
      const [error, setError] = useState(false)
      useEffect(() => {
        const refresh = () => setEfforts(readEfforts())
        const storage = event => { if (event.key === null || event.key.startsWith(EFFORT_PREFIX)) refresh() }
        effortListeners.add(refresh)
        window.addEventListener('storage', storage)
        return () => { effortListeners.delete(refresh); window.removeEventListener('storage', storage) }
      }, [])
      // Clearing an override can remove the button, its row or the entire provider.
      const onEdit = useCallback((button, ok) => {
        editedRow.current = ok && document.activeElement === button ? button.closest('[data-t3mp-preference]') : null
        setError(!ok)
      }, [])
      useLayoutEffect(() => {
        const row = editedRow.current
        editedRow.current = null
        if (!row || document.activeElement !== document.body) return
        const target = row.isConnected ? row.querySelector('[data-t3mp-favorite]')
          : savedOnlyRef.current?.querySelector('input[type=checkbox]')
        target?.focus()
      }, [saved, efforts])
      const effortProviders = useMemo(() => {
        const set = new Set()
        if (efforts) for (const item of efforts.values()) set.add(item.provider)
        return set
      }, [efforts])
      // Favorite and effort changes normally affect only the visible rows. Merge
      // offline preferences on top of the catalog without rebuilding online groups.
      const catalog = useMemo(() => buildPreferenceCatalog(groups), [groups])
      const providers = useMemo(
        () => mergeOfflinePreferences(catalog, saved, efforts, icons),
        [catalog, saved, efforts, icons],
      )
      const needle = normalize(query)
      const filtering = Boolean(needle || savedOnly)
      const filterKey = `${savedOnly}:${needle}`
      const filtered = useMemo(() => {
        if (!filtering) return providers
        const result = []
        for (let i = 0; i < providers.length; i += 1) {
          const provider = providers[i]
          const hasFav = saved.providers.has(provider.id)
          const hasEff = effortProviders.has(provider.id)
          if (savedOnly && !hasFav && !hasEff) continue
          const match = !needle || provider.terms.some(term => term.includes(needle))
          if (!savedOnly && match) {
            result.push(provider)
            continue
          }
          const rows = []
          const source = provider.rows
          for (let j = 0; j < source.length; j += 1) {
            const row = source[j]
            if (savedOnly && !(hasFav && saved.keys.has(prefFavKey(row)))
              && !(hasEff && efforts.has(prefKey(row)))) continue
            if (match || prefNormName(row).includes(needle) || prefNormModel(row).includes(needle)) {
              rows.push(row)
            }
          }
          if (rows.length > 0) result.push({ ...provider, rows })
        }
        return result
      }, [providers, filtering, savedOnly, needle, saved, efforts, effortProviders])
      function resetMatches() {
        setFoldedMatches(prev => prev.size === 0 ? prev : new Set())
        setMatchPage(0)
      }
      const toggle = useCallback(id => {
        const update = filtering ? setFoldedMatches : setExpanded
        update(previous => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [filtering])

      const pages = Math.ceil(filtered.length / PROVIDERS_PER_PAGE)
      const current = Math.min(filtering ? matchPage : page, Math.max(0, pages - 1))
      const goTo = filtering ? setMatchPage : setPage
      const offset = current * PROVIDERS_PER_PAGE
      const visible = filtered.slice(offset, offset + PROVIDERS_PER_PAGE)
      const emptyKey = needle ? 'empty.models' : savedOnly ? 'settings.noSaved' : loading ? 'status.loading' : 'empty.setup'
      return h('section', null,
        h('div', { className: 't3mp-setting-row' },
          h(Input, {
            className: 't3mp-grow t3mp-filter', icon: SEARCH_ICON_EL, type: 'search', value: query,
            placeholder: t('settings.search'), 'aria-label': t('settings.search'),
            onChange: event => { setQuery(event.target.value); resetMatches() },
            onKeyDown: event => {
              if (event.key !== 'Escape' || !query || composing(event.nativeEvent)) return
              event.preventDefault()
              event.stopPropagation()
              setQuery('')
              resetMatches()
            },
          }),
          h('span', { ref: savedOnlyRef, 'data-t3mp-saved-only': '' },
            h(Checkbox, {
              label: t('settings.saved'), checked: savedOnly,
              onChange: checked => { setSavedOnly(checked); resetMatches() },
            }),
          ),
        ),
        error || !efforts ? h('div', { role: 'alert' }, t(error ? 'settings.storage' : 'settings.read')) : null,
        pages > 1 ? h('div', { className: 't3mp-setting-row t3mp-pages' },
          h(Button, {
            size: 'sm', 'data-t3mp-prev': '', disabled: current === 0, onClick: () => goTo(current - 1),
          }, BACK_CHEVRON_EL, t('settings.previous')),
          h('span', { 'aria-live': 'polite' }, `${current + 1} / ${pages}`),
          h(Button, {
            size: 'sm', 'data-t3mp-next': '', disabled: current === pages - 1, onClick: () => goTo(current + 1),
          }, t('settings.next'), EFFORT_CHEVRON_EL),
        ) : null,
        visible.length ? visible.map(provider => {
          const open = provider.rows.length > 0 && (filtering ? !foldedMatches.has(provider.id) : expanded.has(provider.id))
          return h(ProviderSettings, {
            key: provider.id, provider, store: providerIcons, custom: icons.get(provider.id),
            brand: brands.get(provider.id), t, expanded: open, onToggle: toggle,
          }, open ? h(PreferenceList, {
            filterKey, group: provider, favorites, saved,
            efforts: effortProviders.has(provider.id) ? efforts : null,
            onEdit, t,
          }) : null)
        }) : h('p', null, t(emptyKey)),
      )
    }

    // The host gives no failure code. Keep providers in use visible in the picker;
    // optional disconnected providers belong in the cache diagnostics instead.
    function relatedProvider(id, routes, catalog, saved) {
      return routes?.has(id) || catalog.providerMetaById.has(id) || saved.providers.has(id)
    }

    function CacheDurationMenu({ t, minutes, onChange }) {
      const [open, setOpen] = useState(false)
      const trigger = useRef(null)
      const rows = useRef([])
      const field = t('settings.ttl')
      const label = count => t(count === 1 ? 'settings.minute' : 'settings.minutes', { count })
      const value = label(minutes)

      function close() {
        setOpen(false)
        trigger.current?.focus({ preventScroll: true })
      }

      function navigate(event, index) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
        if (event.key === 'Tab') {
          // DSH Menu commits on Tab. Start native traversal at the trigger instead.
          event.stopPropagation()
          close()
          return
        }
        const length = TTL_OPTIONS.length
        let next
        switch (event.key) {
          case 'ArrowDown': next = (index + 1) % length; break
          case 'ArrowUp': next = (index + length - 1) % length; break
          case 'Home': next = 0; break
          case 'End': next = length - 1; break
          default: return
        }
        event.stopPropagation()
        event.preventDefault()
        rows.current[next]?.focus()
      }

      return h(Menu, {
        open, portal: true, autoFocus: false, maxVisibleRows: TTL_OPTIONS.length,
        onClose: () => setOpen(false), returnFocus: () => trigger.current,
        anchor: h(Button, {
          ref: trigger, type: 'button', size: 'sm', variant: 'outline', 'data-t3mp-ttl': '',
          'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-label': `${field}: ${value}`,
          onClick: () => setOpen(!open),
          onKeyDown: event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            setOpen(true)
          },
        },
          h('span', { className: 't3mp-ttl-label' }, value),
          TTL_ARROW_ICON_EL,
        ),
      }, h('div', { className: 't3mp-ttl-options', role: 'group', 'aria-label': field },
        TTL_OPTIONS.map((count, index) => {
          const checked = minutes === count
          return h(Button, {
            key: count, type: 'button', variant: 'ghost', role: 'menuitemradio', 'aria-checked': checked,
            ref: node => { rows.current[index] = node }, autoFocus: checked, tabIndex: -1,
            onKeyDown: event => navigate(event, index),
            onClick: () => {
              if (!checked) onChange(count)
              close()
            },
          },
            h('span', { className: 't3mp-ttl-label' }, label(count)),
            checked ? TTL_CHECK_ICON_EL : null,
          )
        }),
      ))
    }

    function Preferences({ t, routable, providerIcons, providerBrands, favorites }) {
      const { minutes, phase, requestId, groups, failures } = useSnapshot(routable.settings)
      const saved = useSnapshot(favorites)
      let other = EMPTY_ARRAY
      if (failures.length > 0) {
        const routes = routable.getSnapshot()
        const catalog = getCatalogIndex(groups)
        other = failures.filter(({ id }) => !routable.settings.isCurrentProvider(id)
          && !relatedProvider(id, routes, catalog, saved))
      }
      const [storageError, setStorageError] = useState(false)
      const [manualRequest, setManualRequest] = useState(null)
      useEffect(() => { void routable.load() }, [routable])
      const loading = phase === 'loading'
      const refreshed = phase === 'ready' && manualRequest === requestId
      useEffect(() => {
        if (!refreshed) return
        const timer = window.setTimeout(() => setManualRequest(null), REFRESH_FEEDBACK_MS)
        return () => window.clearTimeout(timer)
      }, [refreshed, manualRequest])
      const refresh = () => {
        setStorageError(false)
        setManualRequest(routable.settings.refresh())
      }
      const problem = storageError ? 'storage' : phase === 'failed' || phase === 'busy' ? phase : null
      return h('div', { className: 't3mp-settings' },
        h('section', null,
          h('div', { className: 't3mp-setting-row' },
            h('span', { className: 't3mp-grow' }, t('settings.ttl')),
            h(CacheDurationMenu, {
              t, minutes,
              onChange: next => {
                setManualRequest(null)
                setStorageError(!routable.settings.setMinutes(next))
              },
            }),
            h(Button, {
              size: 'sm', variant: 'outline', 'data-t3mp-refresh': '', disabled: loading,
              icon: refreshed ? REFRESHED_ICON_EL : REFRESH_ICON_EL,
              'aria-label': t('settings.refresh'), 'aria-busy': loading, onClick: refresh,
            }, h('span', { 'aria-live': 'polite' },
              t(loading ? 'settings.refreshing' : refreshed ? 'settings.updated' : 'settings.refresh'))),
          ),
          problem ? h('div', { role: 'alert' }, t(`settings.${problem}`)) : null,
          other.length ? h('details', { className: 't3mp-details' },
            h('summary', null, t('status.details')),
            other.map(failure => h('div', { key: failure.id }, t('warning.groupLoad', failure))),
            h(Button, { size: 'sm', className: 't3mp-retry', disabled: loading, onClick: refresh }, t('action.retry')),
          ) : null,
        ),
        h(ModelPreferences, { groups, t, loading, favorites, saved, providerIcons, providerBrands }),
      )
    }

    // -------------------------------------------------------- catalog helpers

    /** Index the rail first. Most opens need rows for only one provider. */
    function buildCatalogIndex(groups) {
      const providers = []
      const providerMetaById = new Map()
      let offset = 0
      for (const group of groups) {
        const name = displayProviderName(group.name)
        const meta = {
          id: group.id,
          name,
          initials: initialsOf(name),
          accentStyle: accentStyleOf(group.id),
          models: group.models,
          offset,
          rows: null,
        }
        providers.push(meta)
        providerMetaById.set(group.id, meta)
        offset += group.models.length
      }
      return { providers, providerMetaById, count: offset, allRows: null, searchReady: false }
    }

    const rowKey = row => row.key ??= routeKey(row.provider, row.model.id)

    function ensureProviderRows(meta) {
      if (meta.rows !== null) return meta.rows
      const { id: provider, name: providerName, offset } = meta
      meta.rows = meta.models.map((model, i) => ({
        key: null,
        provider,
        providerName,
        model,
        flatIndex: offset + i,
        fields: null,
        m0: 0,
        m1: 0,
        m2: 0,
      }))
      return meta.rows
    }

    function ensureAllRows(index) {
      if (index.allRows === null) index.allRows = index.providers.flatMap(ensureProviderRows)
      return index.allRows
    }

    const catalogIndexCache = new WeakMap()
    function getCatalogIndex(groups) {
      let index = catalogIndexCache.get(groups)
      if (index === undefined) {
        index = buildCatalogIndex(groups)
        catalogIndexCache.set(groups, index)
      }
      return index
    }



    function ensureSearchIndex(index) {
      if (index.searchReady) return
      const rows = ensureAllRows(index)
      const maskScratch = [0, 0, 0]
      let lastProvider = null
      let providerNorm = ''
      let providerNameNorm = ''
      let providerRawSuffix = ''
      let pm0 = 0
      let pm1 = 0
      let pm2 = 0
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]
        if (row.provider !== lastProvider) {
          lastProvider = row.provider
          providerNorm = normalize(row.provider)
          providerNameNorm = normalize(row.providerName)
          providerRawSuffix = typeof row.provider === 'string' && row.provider.length > 0 ? row.provider : ''
          if (row.providerName.length > 0) {
            providerRawSuffix = providerRawSuffix ? `${providerRawSuffix} ${row.providerName}` : row.providerName
          }
          maskScratch[0] = 0
          maskScratch[1] = 0
          maskScratch[2] = 0
          if (providerNorm !== '') asciiMasks(providerNorm, maskScratch)
          if (providerNameNorm !== '') asciiMasks(providerNameNorm, maskScratch)
          pm0 = maskScratch[0]
          pm1 = maskScratch[1]
          pm2 = maskScratch[2]
        }
        const { name, description } = row.model
        const nameNorm = normalize(name)
        const descNorm = normalize(description)
        let combinedRaw = typeof name === 'string' && name.length > 0 ? name : ''
        if (typeof description === 'string' && description.length > 0) {
          combinedRaw = combinedRaw ? `${combinedRaw} ${description}` : description
        }
        if (providerRawSuffix !== '') {
          combinedRaw = combinedRaw ? `${combinedRaw} ${providerRawSuffix}` : providerRawSuffix
        }
        const combined = normalize(combinedRaw)
        row.fields = descNorm === ''
          ? [nameNorm, providerNorm, providerNameNorm, combined]
          : [nameNorm, descNorm, providerNorm, providerNameNorm, combined]
        maskScratch[0] = pm0
        maskScratch[1] = pm1
        maskScratch[2] = pm2
        if (nameNorm !== '') asciiMasks(nameNorm, maskScratch)
        if (descNorm !== '') asciiMasks(descNorm, maskScratch)
        row.m0 = maskScratch[0]
        row.m1 = maskScratch[1]
        row.m2 = maskScratch[2]
      }
      index.searchReady = true
    }

    /** Find the current model and display provider name directly without indexing the full catalog. */
    function findCurrentEntry(groups, provider, modelId) {
      if (provider === null) return null
      for (let i = 0; i < groups.length; i += 1) {
        const group = groups[i]
        if (group.id !== provider) continue
        const models = group.models
        for (let j = 0; j < models.length; j += 1) {
          if (models[j].id === modelId) {
            return { model: models[j], providerName: displayProviderName(group.name) }
          }
        }
        return null
      }
      return null
    }

    /** Binary search largest index `i` in `0..count-1` with `offsets[i] <= target`. */
    function findOffsetIndex(offsets, count, target) {
      let lo = 0
      let hi = count - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (offsets[mid] <= target) lo = mid
        else hi = mid - 1
      }
      return lo
    }

    // ------------------------------------------------------------------- view

    const PANEL_WIDTH = 360
    const EFFORT_WIDTH = 152
    const PANEL_MAX_HEIGHT = 346
    const PANEL_MARGIN = 12
    const fitsEffortColumn = () => window.innerWidth >= PANEL_WIDTH + EFFORT_WIDTH + 2 * PANEL_MARGIN
    // Provider IDs are strings, including legitimate 'favorites' and 'effort' routes.
    const FAVORITES_PANE = Symbol('favorites')

    // Both buttons share one logical row. Effort choices have no sibling action.
    function rowButton(target) {
      const button = target.closest('button')
      if (!button) return null
      if (button.classList.contains('t3mp-star')) return button.previousElementSibling
      return button.hasAttribute('data-t3mp-row') ? button : null
    }

    function setRowTabIndex(row, index) {
      if (!row) return
      row.tabIndex = index
      if (row.nextElementSibling?.classList.contains('t3mp-star')) row.nextElementSibling.tabIndex = index
    }

    const defaultVirtualEnd = rowHeight => Math.ceil(DEFAULT_VIEWPORT_HEIGHT / (rowHeight + ROW_GAP)) + VIRTUAL_OVERSCAN

    function searchCatalogRows(catalogIndex, normalizedQuery, favSnap) {
      ensureSearchIndex(catalogIndex)
      const tokens = normalizedQuery.split(SPACE_RE)
      const qMasks = [0, 0, 0]
      for (let i = 0; i < tokens.length; i += 1) asciiMasks(tokens[i], qMasks)
      const [qm0, qm1, qm2] = qMasks
      const allRows = catalogIndex.allRows
      const scored = []
      for (let i = 0; i < allRows.length; i += 1) {
        const row = allRows[i]
        const score = scoreIndexedRow(row, tokens, qm0, qm1, qm2)
        if (score === null) continue
        const isFav = favSnap.providers.has(row.provider) && favSnap.keys.has(rowKey(row))
        // Reuse the ranked entry in its section and in the virtual window.
        scored.push({ kind: 'row', row, score: isFav ? score - FAVORITE_SCORE_BOOST : score, isFav, index: -1 })
      }
      scored.sort((left, right) => {
        if (left.score !== right.score) return left.score - right.score
        if (left.isFav !== right.isFav) return left.isFav ? -1 : 1
        return left.row.flatIndex - right.row.flatIndex
      })
      const sections = []
      const byProvider = new Map()
      const rows = new Array(scored.length)
      for (let i = 0; i < scored.length; i += 1) {
        const entry = scored[i]
        entry.index = i
        const row = entry.row
        rows[i] = row
        let section = byProvider.get(row.provider)
        if (section === undefined) {
          section = { id: row.provider, name: row.providerName, items: [] }
          byProvider.set(row.provider, section)
          sections.push(section)
        }
        section.items.push(entry)
      }
      return { grouped: true, sections, rows }
    }

    /** Single-pass stable partition: favorites first, then non-favorites. */
    function partitionFavorites(groupRows, favoriteKeys) {
      let favs = null
      let rest = null
      for (let i = 0; i < groupRows.length; i += 1) {
        const row = groupRows[i]
        if (favoriteKeys.has(rowKey(row))) {
          if (favs === null) {
            favs = [row]
            if (i > 0) rest = groupRows.slice(0, i)
          } else {
            favs.push(row)
          }
        } else if (favs !== null) {
          if (rest === null) rest = [row]
          else rest.push(row)
        }
      }
      return favs === null ? groupRows : (rest === null ? favs : favs.concat(rest))
    }

    function buildVirtualLayout(listed, rowH, headH) {
      if (!listed.grouped) {
        const count = listed.rows.length
        const stride = rowH + ROW_GAP
        return {
          grouped: false,
          count,
          stride,
          rowH,
          totalHeight: count === 0 ? 0 : count * stride - ROW_GAP,
        }
      }
      const sections = listed.sections
      const itemCount = listed.rows.length + sections.length
      const items = new Array(itemCount)
      const offsets = new Float64Array(itemCount + 1)
      const rowToFlat = new Int32Array(listed.rows.length)
      let k = 0
      let y = 0
      for (let s = 0; s < sections.length; s += 1) {
        const section = sections[s]
        if (s > 0) y += SECTION_GAP
        offsets[k] = y
        items[k] = { kind: 'head', section }
        y += headH
        k += 1
        const secItems = section.items
        for (let r = 0; r < secItems.length; r += 1) {
          if (r > 0) y += ROW_GAP
          const entry = secItems[r]
          offsets[k] = y
          rowToFlat[entry.index] = k
          items[k] = entry
          y += rowH
          k += 1
        }
      }
      offsets[k] = y
      return {
        grouped: true,
        count: itemCount,
        items,
        offsets,
        rowToFlat,
        rowH,
        headH,
        totalHeight: y,
      }
    }

    function unavailableBadge(label) {
      return h(Tag, { className: 't3mp-badge', tone: 'warning' },
        h('span', null, label), BADGE_WARNING_ICON_EL,
      )
    }

    const ModelRow = memo(function ModelRow({
      row, index, isFavorite, isSelected, unavailable, disabled, busy, rowRef,
      image, builtin, accentStyle, initials, unavailableText, favLabel, shortcutTitle,
    }) {
      const name = row.model.name
      const ariaBase = name && row.providerName ? `${name} · ${row.providerName}` : (name || row.providerName)
      const ariaLabel = unavailable
        ? (ariaBase ? `${ariaBase} · ${unavailableText}` : unavailableText)
        : ariaBase
      return h('div', { ref: rowRef, className: 't3mp-model-row', role: 'none' },
        h(Button, {
          size: 'sm', role: 'menuitemradio', tabIndex: -1,
          'aria-label': ariaLabel, 'aria-keyshortcuts': shortcutTitle ? JUMP_SHORTCUTS[index] : undefined,
          title: unavailable ? ariaLabel : undefined,
          'aria-checked': isSelected,
          'aria-disabled': disabled || busy || undefined,
          'data-t3mp-row': '',
          'data-t3mp-index': index,
          className: 't3mp-row',
          disabled,
        },
          h('span', { className: 't3mp-row-title' },
            h(ProviderGlyph, {
              providerId: row.provider,
              name: row.providerName,
              className: 't3mp-row-glyph',
              image,
              builtin,
              accentStyle,
              initials,
            }),
            h('span', { className: 't3mp-row-name' }, name),
            unavailable ? unavailableBadge(unavailableText) : null,
          ),
          isSelected ? ROW_CHECK_EL : null,
          shortcutTitle ? h('span', { title: shortcutTitle }, JUMP_HINTS[index]) : null,
        ),
        h(Button, {
          size: 'sm', role: 'menuitemcheckbox', tabIndex: -1, disabled,
          'aria-disabled': busy || undefined,
          className: isFavorite ? 't3mp-star t3mp-star-on' : 't3mp-star',
          'aria-label': `${favLabel} · ${ariaBase} · ${row.provider} / ${row.model.id}`,
          'aria-checked': isFavorite,
          title: favLabel,
        }, isFavorite ? ROW_STAR_ON_EL : ROW_STAR_OFF_EL),
      )
    })

    const EffortRow = memo(function EffortRow({ choice, index, isSelected, busy, onChoose, tabStop, shortcuts }) {
      return h(Button, {
        size: 'sm', role: 'menuitemradio', tabIndex: tabStop ? 0 : -1,
        title: choice.label,
        'aria-checked': isSelected, 'aria-keyshortcuts': shortcuts ? JUMP_SHORTCUTS[index] : undefined,
        'data-t3mp-row': '',
        'data-t3mp-index': index,
        className: 't3mp-row',
        'aria-disabled': busy || undefined,
        onClick: onChoose ? () => onChoose(choice.effort) : undefined,
      },
        h('span', { className: 't3mp-row-title' },
          h('span', { className: 't3mp-row-name' }, choice.label),
        ),
        isSelected ? ROW_CHECK_EL : null,
        shortcuts ? JUMP_HINTS[index] : null,
      )
    })

    const SectionHead = memo(function SectionHead({
      sectionId, name, unavailable, image, builtin, accentStyle, initials, unavailableText,
    }) {
      return h('div', { className: 't3mp-section-head', 'aria-hidden': true },
        h(ProviderGlyph, {
          providerId: sectionId,
          name,
          className: 't3mp-section-glyph',
          image,
          builtin,
          accentStyle,
          initials,
        }),
        h('span', { className: 't3mp-section-name' }, name),
        unavailable ? h(Tag, { className: 't3mp-badge', tone: 'warning' }, unavailableText) : null,
      )
    })

    function selectionPending(state) {
      return state.status === 'selecting' || Boolean(state.pending)
    }

    /**
     * The portaled picker card, mounted ONLY while open so closed seats carry
     * zero search/index/DOM/listener overhead.
     */
    function ModelPickerPanel({
      initialPane, state, busy, isBusy, currentEntry, reasoning, effortLabel, effortContext,
      favorites, providerIcons, providerBrands, routable,
      triggerRef, panelRef, searchRef, lastActionRef,
      reload, close, chooseModel, chooseEffort, t,
    }) {
      const iconMap = useSnapshot(providerIcons)
      const brands = useSnapshot(providerBrands)
      const routableSet = useSnapshot(routable)
      const favSnap = useSnapshot(favorites)

      const [requestedPane, setPane] = useState(initialPane)
      const [wide, setWide] = useState(fitsEffortColumn)
      const [submenu, setSubmenu] = useState(false)
      const [focusedEffort, setFocusedEffort] = useState(null)
      const [query, setQuery] = useState('')
      const [showInitialLoading, setShowInitialLoading] = useState(false)
      // Captured once on panel mount so renders never read synchronous layout.
      const [hasLayout] = useState(() => (triggerRef.current?.offsetHeight ?? 0) > 0)
      const [metrics, setMetrics] = useState(() => ({
        rowHeight: DEFAULT_ROW_HEIGHT,
        headHeight: DEFAULT_HEAD_HEIGHT,
      }))
      const [virtualRange, setVirtualRange] = useState(() => ({
        start: 0,
        end: defaultVirtualEnd(DEFAULT_ROW_HEIGHT),
      }))

      const railRef = useRef(null)
      const listRef = useRef(null)
      const effortListRef = useRef(null)
      const rowNodesRef = useRef(new Map())
      const activeRowRef = useRef(null)
      const highlightedNodeRef = useRef(null)
      const editedStarRef = useRef(null)
      const tabRowRef = useRef(null)
      const pendingFocusRef = useRef(null)
      const rowMeasuredRef = useRef(false)
      const headMeasuredRef = useRef(false)
      const virtualRangeRef = useRef(virtualRange)
      virtualRangeRef.current = virtualRange

      const groups = state.groups
      const current = state.current
      const favoriteKeys = favSnap.keys
      const routableKnown = routableSet !== null

      const catalogIndex = useMemo(() => getCatalogIndex(groups), [groups])

      const compact = catalogIndex.count === 0
      // An empty or replaced directory can gain providers while the panel is open.
      const pane = requestedPane === FAVORITES_PANE
        || catalogIndex.providerMetaById.get(requestedPane)?.models.length
        ? requestedPane
        : catalogIndex.providers.find(provider => provider.models.length)?.id
      const providerBuiltins = useMemo(() => {
        const map = new Map()
        const providers = catalogIndex.providers
        for (let i = 0; i < providers.length; i += 1) {
          const p = providers[i]
          map.set(p.id, builtinIcon(p.id, p.name, brands.get(p.id)))
        }
        return map
      }, [catalogIndex.providers, brands])

      const normalizedQuery = normalize(query)
      const searching = normalizedQuery.length > 0
      const hasEfforts = reasoning?.efforts.length > 0
      const effortPane = submenu && !wide && hasEfforts
      // Reserve the same space across model changes, even without selectable levels.
      const showEffortSlot = !compact && currentEntry !== null
      const effortColumn = wide && showEffortSlot
      const showEffortRow = !wide && showEffortSlot && !effortPane
      const inEfforts = effortColumn && hasEfforts && focusedEffort !== null

      /** The rows the results column shows, plus whether they carry provider headings. */
      const listed = useMemo(() => {
        if (effortPane) return { grouped: false, sections: EMPTY_ARRAY, rows: EMPTY_ARRAY }
        if (normalizedQuery.length > 0) return searchCatalogRows(catalogIndex, normalizedQuery, favSnap)
        if (pane === FAVORITES_PANE) {
          const rows = []
          for (const provider of catalogIndex.providers) {
            if (!favSnap.providers.has(provider.id)) continue
            for (const row of ensureProviderRows(provider)) {
              if (favSnap.keys.has(rowKey(row))) rows.push(row)
            }
          }
          return { grouped: false, sections: EMPTY_ARRAY, rows }
        }
        const provider = catalogIndex.providerMetaById.get(pane)
        const groupRows = provider ? ensureProviderRows(provider) : EMPTY_ARRAY
        const rows = !favSnap.providers.has(pane) || groupRows.length <= 1
          ? groupRows
          : partitionFavorites(groupRows, favSnap.keys)
        return { grouped: false, sections: EMPTY_ARRAY, rows }
      }, [catalogIndex, effortPane, favSnap, normalizedQuery, pane])

      const effortChoices = useMemo(() => {
        if (!hasEfforts) return EMPTY_ARRAY
        const level = reasoning.efforts.find(option => option.id === reasoning.defaultEffort)
        const follow = level ? t('effort.followNamed', { level: level.name }) : t('effort.follow')
        return [
          { key: 'provider-default', effort: undefined, label: follow },
          ...reasoning.efforts.map(item => ({ key: `effort:${item.id}`, effort: item.id, label: item.name })),
        ]
      }, [hasEfforts, reasoning, t])

      const visibleCount = effortPane ? effortChoices.length : listed.rows.length
      const initialLoading = !effortPane && state.status === 'loading' && groups.length === 0

      // A catalog refresh can remove the focused option without emitting blur.
      useLayoutEffect(() => {
        if (!hasEfforts && submenu) setSubmenu(false)
        if (focusedEffort !== null && !effortListRef.current?.contains(document.activeElement)) {
          setFocusedEffort(null)
          searchRef.current?.focus({ preventScroll: true })
        }
      }, [effortChoices, effortColumn, focusedEffort, hasEfforts, submenu])

      // Only virtualize large lists when real browser layout exists (never in jsdom).
      const shouldVirtualize = !effortPane && hasLayout && listed.rows.length > VIRTUAL_THRESHOLD

      const virtualLayout = useMemo(
        () => shouldVirtualize ? buildVirtualLayout(listed, metrics.rowHeight, metrics.headHeight) : null,
        [listed, metrics.headHeight, metrics.rowHeight, shouldVirtualize],
      )



      const syncVirtualRange = useCallback((scrollTop, vpHeight, forceIncludeFlatIndex = -1, forceSync = false) => {
        if (virtualLayout === null) return
        const next = computeRange(scrollTop, virtualLayout, vpHeight)
        const cur = virtualRangeRef.current
        const needInclude = forceIncludeFlatIndex >= 0
          && (forceIncludeFlatIndex < cur.start || forceIncludeFlatIndex >= cur.end)
        if (!forceSync && !needInclude) {
          const topOk = cur.start === 0 || next.visStart >= cur.start + VIRTUAL_MARGIN
          const botOk = cur.end >= virtualLayout.count || next.visEnd <= cur.end - VIRTUAL_MARGIN
          if (topOk && botOk) return
        }
        let start = next.start
        let end = next.end
        // A disjoint scroll jump remounts every row. Keep full overscan ahead
        // and the usual safety margin behind; leave keyboard and resize sync alone.
        if (!forceSync) {
          if (start >= cur.end) start = next.visStart - VIRTUAL_MARGIN
          else if (end <= cur.start) end = next.visEnd + VIRTUAL_MARGIN
        }
        if (forceIncludeFlatIndex >= 0) {
          if (forceIncludeFlatIndex < start) start = Math.max(0, forceIncludeFlatIndex - VIRTUAL_MARGIN)
          if (forceIncludeFlatIndex >= end) end = Math.min(virtualLayout.count, forceIncludeFlatIndex + VIRTUAL_MARGIN + 1)
        }
        if (start !== cur.start || end !== cur.end) {
          setVirtualRange({ start, end })
        }
      }, [virtualLayout])

      const effectiveHighlight = useCallback(() => {
        const active = activeRowRef.current
        if (active !== null) {
          if (active.index < visibleCount) return active.index
          activeRowRef.current = null
        }
        return searching && visibleCount > 0 ? 0 : null
      }, [searching, visibleCount])

      const applyHighlightDom = useCallback(() => {
        const index = effectiveHighlight()
        const nextNode = index === null ? null : (rowNodesRef.current.get(index) ?? null)
        // Keep a single pair in the Tab order, including after virtual window changes.
        let tabRow = nextNode
        if (!tabRow || tabRow.disabled) {
          tabRow = null
          for (const row of rowNodesRef.current.values()) {
            if (!row.disabled) { tabRow = row; break }
          }
        }
        if (tabRowRef.current !== tabRow) {
          setRowTabIndex(tabRowRef.current, -1)
          setRowTabIndex(tabRow, 0)
          tabRowRef.current = tabRow
        }
        const prevNode = highlightedNodeRef.current
        if (prevNode !== nextNode) {
          if (prevNode !== null) prevNode.classList.remove('t3mp-row-active')
          if (nextNode !== null) nextNode.classList.add('t3mp-row-active')
          highlightedNodeRef.current = nextNode
        } else if (nextNode !== null && !nextNode.classList.contains('t3mp-row-active')) {
          nextNode.classList.add('t3mp-row-active')
        }
        // A virtual jump can only transfer focus once its target has mounted.
        if (pendingFocusRef.current && nextNode) {
          const action = pendingFocusRef.current
          pendingFocusRef.current = null
          const target = action === 'star' ? nextNode.nextElementSibling : nextNode
          if (!target || target.disabled) searchRef.current?.focus({ preventScroll: true })
          else target.focus({ preventScroll: true })
        }
      }, [effectiveHighlight])

      const resetListScroll = useCallback((queryChanged = false) => {
        activeRowRef.current = null
        // Immediately sync DOM highlight so no-op query/pane updates never
        // leave a stale `.t3mp-row-active` out of sync with `activeRowRef`.
        applyHighlightDom()
        if (listRef.current !== null && listRef.current.scrollTop !== 0) {
          listRef.current.scrollTop = 0
        }
        const initialEnd = defaultVirtualEnd(metrics.rowHeight)
        // A new query reconciles the measured window in layout. At the top,
        // keep that range instead of bouncing through the default on each key.
        // For a no-op query or tab click, still trim excess rows after scrolling.
        const { start, end } = virtualRangeRef.current
        if (start !== 0 || (end > initialEnd && !queryChanged)) {
          setVirtualRange({ start: 0, end: initialEnd })
        }
      }, [applyHighlightDom, metrics.rowHeight])

      // Reserve native disabled for unavailable routes. A pending selection locks
      // actions without dimming every button or dropping hover and keyboard focus.
      function modelDisabled(provider, unavailable = routableKnown && !routableSet.has(provider)) {
        return unavailable && current?.provider !== provider
      }

      function canActivate(index) {
        if (!Number.isInteger(index) || index < 0 || index >= visibleCount) return false
        return effortPane || !modelDisabled(listed.rows[index].provider)
      }

      function activateIndex(index, shortcut) {
        if (isBusy()) return
        // Only the focused column advertises and handles the shared number chords.
        const sideJump = inEfforts && shortcut !== undefined
        if (sideJump) {
          if (index >= effortChoices.length) return
        } else if (!canActivate(index)) return
        shortcut?.preventDefault()
        shortcut?.stopPropagation()
        if (effortPane || sideJump) chooseEffort(effortChoices[index].effort)
        else chooseModel(listed.rows[index], shortcut !== undefined)
      }

      // Keep latest values in a ref so window listeners never churn while typing.
      const latestRef = useRef(null)
      latestRef.current = { activateIndex, listed, resetListScroll, syncVirtualRange }

      // Position panel directly via DOM styles (no React state double-render!)
      // and focus search input immediately once visible.
      useLayoutEffect(() => {
        const panel = panelRef.current
        if (panel === null) return undefined
        let lastLeft = NaN
        let lastTop = NaN
        let rafId = 0

        const place = () => {
          rafId = 0
          const rect = triggerRef.current?.getBoundingClientRect()
          if (rect === undefined) return
          const width = panel.offsetWidth || (effortColumn ? PANEL_WIDTH + EFFORT_WIDTH : PANEL_WIDTH)
          const height = panel.offsetHeight || PANEL_MAX_HEIGHT
          // Anchor the original two columns; only shift left if the extension hits the edge.
          let left = rect.right - (effortColumn ? PANEL_WIDTH : width)
          let top = rect.top - 8 - height
          // Changing the trigger label can shift its baseline by a fraction of a pixel.
          // Stabilize the anchor before clamping so viewport bounds still win.
          if (Math.abs(left - lastLeft) < 1) left = lastLeft
          if (Math.abs(top - lastTop) < 1) top = lastTop
          left = Math.min(Math.max(left, PANEL_MARGIN), window.innerWidth - width - PANEL_MARGIN)
          top = Math.min(Math.max(top, PANEL_MARGIN), window.innerHeight - height - PANEL_MARGIN)
          if (left !== lastLeft || top !== lastTop) {
            lastLeft = left
            lastTop = top
            panel.style.left = `${left}px`
            panel.style.top = `${top}px`
          }
          if (panel.style.visibility !== 'visible') panel.style.visibility = 'visible'
        }

        const schedulePlace = () => {
          if (rafId === 0) rafId = window.requestAnimationFrame(place)
        }

        const onScroll = (event) => {
          // Scrolling inside the picker list or rail never moves the trigger.
          if (event.target instanceof Node && panel.contains(event.target)) return
          schedulePlace()
        }

        const onResize = () => {
          const fits = fitsEffortColumn()
          if (fits !== wide) {
            const active = document.activeElement
            if (effortPane || effortListRef.current?.contains(active) || active?.classList.contains('t3mp-effort-row')) {
              searchRef.current?.focus({ preventScroll: true })
            }
            if (effortPane) latestRef.current.resetListScroll()
            setSubmenu(false)
          }
          // The previous resize may still be queued when we cross back.
          setWide(fits)
          rowMeasuredRef.current = false
          headMeasuredRef.current = false
          // A taller viewport can expose unmounted rows without firing a scroll event.
          const list = listRef.current
          if (list) latestRef.current.syncVirtualRange(list.scrollTop, list.clientHeight || DEFAULT_VIEWPORT_HEIGHT)
          schedulePlace()
        }

        place()
        const target = searchRef.current ?? panel
        if (panel === document.activeElement || !panel.contains(document.activeElement)) target.focus({ preventScroll: true })
        const focusFrame = window.requestAnimationFrame(() => {
          if (!panel.contains(document.activeElement)) target.focus({ preventScroll: true })
        })

        let triggerObserver = null
        if (typeof window.ResizeObserver === 'function' && triggerRef.current !== null) {
          triggerObserver = new window.ResizeObserver(schedulePlace)
          triggerObserver.observe(triggerRef.current)
          triggerObserver.observe(panel)
        }

        window.addEventListener('scroll', onScroll, { capture: true, passive: true })
        window.addEventListener('resize', onResize, { passive: true })
        return () => {
          window.cancelAnimationFrame(focusFrame)
          if (rafId !== 0) window.cancelAnimationFrame(rafId)
          triggerObserver?.disconnect()
          window.removeEventListener('scroll', onScroll, true)
          window.removeEventListener('resize', onResize)
        }
      }, [compact, effortColumn, effortPane, panelRef, triggerRef, wide])

      // Reconcile virtual window whenever `virtualLayout` appears or resizes
      // (e.g. a background catalog refresh grows past VIRTUAL_THRESHOLD or
      // shrinks while the user is scrolled near the bottom).
      useLayoutEffect(() => {
        if (virtualLayout === null || listRef.current === null) return
        const listEl = listRef.current
        const viewH = listEl.clientHeight || DEFAULT_VIEWPORT_HEIGHT
        const maxScroll = Math.max(0, virtualLayout.totalHeight + LIST_PADDING_Y * 2 - viewH)
        if (listEl.scrollTop > maxScroll) listEl.scrollTop = maxScroll
        syncVirtualRange(listEl.scrollTop, viewH, -1, true)
      }, [showEffortRow, syncVirtualRange, virtualLayout])

      const activeEffortChoices = effortPane ? effortChoices : EMPTY_ARRAY

      // Index mounted row DOM elements when the rendered list changes; measure
      // actual fractional row/head heights at most once per mount (or resize).
      useLayoutEffect(() => {
        const listEl = listRef.current
        const map = rowNodesRef.current
        map.clear()
        if (listEl !== null) {
          let firstRow = null
          let firstHead = null
          if (shouldVirtualize) {
            const container = listEl.firstElementChild
            if (container !== null) {
              const children = container.children
              for (let i = 0; i < children.length; i += 1) {
                const el = children[i]
                if (el.className === 't3mp-model-row') {
                  const button = el.firstElementChild
                  if (firstRow === null) firstRow = button
                  map.set(Number(button.dataset.t3mpIndex), button)
                } else if (firstHead === null && el.className === 't3mp-section-head') {
                  firstHead = el
                }
              }
            }
          } else {
            const buttons = listEl.querySelectorAll('button[data-t3mp-row]')
            for (let i = 0; i < buttons.length; i += 1) {
              const btn = buttons[i]
              map.set(Number(btn.dataset.t3mpIndex), btn)
            }
          }
          if (shouldVirtualize && (!rowMeasuredRef.current || (listed.grouped && !headMeasuredRef.current))) {
            let nextRowH = metrics.rowHeight
            let nextHeadH = metrics.headHeight
            if (!rowMeasuredRef.current && firstRow !== null) {
              const hRow = firstRow.getBoundingClientRect().height || firstRow.offsetHeight
              if (hRow > 0) {
                rowMeasuredRef.current = true
                nextRowH = hRow
              }
            }
            if (listed.grouped && !headMeasuredRef.current && firstHead !== null) {
              const hHead = firstHead.getBoundingClientRect().height || firstHead.offsetHeight
              if (hHead > 0) {
                headMeasuredRef.current = true
                nextHeadH = hHead
              }
            }
            if (Math.abs(nextRowH - metrics.rowHeight) > 0.25 || Math.abs(nextHeadH - metrics.headHeight) > 0.25) {
              setMetrics({ rowHeight: nextRowH, headHeight: nextHeadH })
            }
          }
        }
      }, [
        activeEffortChoices, effortPane, listed,
        metrics.headHeight, metrics.rowHeight,
        shouldVirtualize, virtualRange.start, virtualRange.end,
      ])

      // Re-apply `.t3mp-row-active` after any commit that can change row
      // presence or rewrite a row's `className` (e.g. `disabled` flip).
      useLayoutEffect(() => {
        const star = editedStarRef.current
        if (star) {
          editedStarRef.current = null
          if (star.isConnected) {
            activeRowRef.current = { index: Number(rowButton(star).dataset.t3mpIndex), source: 'keyboard' }
            star.focus({ preventScroll: true })
            star.scrollIntoView({ block: 'nearest' })
          } else {
            activeRowRef.current = null
            searchRef.current?.focus({ preventScroll: true })
          }
        }
        applyHighlightDom()
      }, [
        applyHighlightDom, current, activeEffortChoices, effortPane, listed,
        routableKnown, routableSet, shouldVirtualize, virtualRange.start, virtualRange.end,
      ])

      // Fast opens and background refreshes never insert a block above rows.
      useEffect(() => {
        if (!initialLoading) {
          setShowInitialLoading(false)
          return undefined
        }
        const timer = window.setTimeout(() => setShowInitialLoading(true), INITIAL_LOADING_DELAY_MS)
        return () => window.clearTimeout(timer)
      }, [initialLoading])

      // Jump chords stay document-wide so a keystroke works while the composer
      // editor or a row holds focus. Registered once per panel open.
      useEffect(() => {
        const onKeyDown = (event) => {
          const index = jumpIndexFromEvent(event)
          if (index !== null) latestRef.current.activateIndex(index, event)
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => { window.removeEventListener('keydown', onKeyDown, true) }
      }, [])

      function nextEnabled(prev, delta) {
        let index = prev ?? (delta > 0 ? -1 : 0)
        for (let i = 0; i < visibleCount; i += 1) {
          index = (index + delta + visibleCount) % visibleCount
          if (canActivate(index)) return index
        }
        return null
      }

      const moveHighlight = (delta) => {
        if (busy || visibleCount === 0) return
        const focused = document.activeElement
        const row = listRef.current.contains(focused) ? rowButton(focused) : null
        const prev = row ? Number(row.dataset.t3mpIndex) : effectiveHighlight()
        const next = nextEnabled(prev, delta)
        if (next === null) return
        activeRowRef.current = { index: next, source: 'keyboard' }
        if (row) pendingFocusRef.current = row === focused ? 'choice' : 'star'
        const nextNode = rowNodesRef.current.get(next)
        if (nextNode !== undefined) {
          applyHighlightDom()
          if (next !== prev) nextNode.scrollIntoView({ block: 'nearest' })
          return
        }
        // Off-screen row in a virtualized list: scroll to it and update the window.
        if (virtualLayout !== null && listRef.current !== null) {
          const listEl = listRef.current
          const flatIdx = virtualLayout.grouped ? virtualLayout.rowToFlat[next] : next
          const rawTop = virtualLayout.grouped ? virtualLayout.offsets[flatIdx] : flatIdx * virtualLayout.stride
          const itemTop = rawTop + LIST_PADDING_Y
          const itemBottom = itemTop + virtualLayout.rowH
          const viewTop = listEl.scrollTop
          const viewH = listEl.clientHeight || DEFAULT_VIEWPORT_HEIGHT
          let targetScroll = viewTop
          if (itemTop < viewTop) targetScroll = rawTop
          else if (itemBottom > viewTop + viewH) targetScroll = itemBottom + LIST_PADDING_Y - viewH
          if (targetScroll !== viewTop) listEl.scrollTop = targetScroll
          syncVirtualRange(listEl.scrollTop, viewH, flatIdx, true)
        }
      }

      const onListPointerMove = useCallback((event) => {
        if (event.pointerType === 'touch') return
        const target = event.target
        if (!(target instanceof Element)) return
        const rowEl = rowButton(target)
        if (rowEl === null || rowEl.disabled) return
        const index = Number(rowEl.dataset.t3mpIndex)
        const cur = activeRowRef.current
        if (cur !== null && cur.source === 'pointer' && cur.index === index) return
        activeRowRef.current = { index, source: 'pointer' }
        applyHighlightDom()
      }, [applyHighlightDom])

      const onListPointerOut = useCallback((event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        const rowEl = rowButton(target)
        if (rowEl === null) return
        if (event.relatedTarget instanceof Element && rowButton(event.relatedTarget) === rowEl) return
        const index = Number(rowEl.dataset.t3mpIndex)
        const cur = activeRowRef.current
        if (cur !== null && cur.source === 'pointer' && cur.index === index) {
          activeRowRef.current = null
          applyHighlightDom()
        }
      }, [applyHighlightDom])

      const onListMouseDown = useCallback((event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        if (target.closest('.t3mp-star') !== null) {
          event.preventDefault()
          event.stopPropagation()
        } else if (target.closest('button[data-t3mp-row]') !== null) {
          event.preventDefault()
        }
      }, [])

      const onListClick = useCallback((event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        const rowEl = rowButton(target)
        if (rowEl === null || rowEl.disabled) return
        const index = Number(rowEl.dataset.t3mpIndex)
        const star = target.closest('.t3mp-star')
        if (star) {
          event.stopPropagation()
          if (isBusy()) return
          const row = latestRef.current.listed.rows[index]
          if (!row) return
          // Filtering or sorting can move this pair outside the mounted window.
          if (document.activeElement === star) editedStarRef.current = star
          favorites.toggle(row.provider, row.model.id)
          return
        }
        latestRef.current.activateIndex(index)
      }, [favorites, isBusy])

      const onListScroll = useCallback((event) => {
        if (virtualLayout === null) return
        syncVirtualRange(event.currentTarget.scrollTop, event.currentTarget.clientHeight || DEFAULT_VIEWPORT_HEIGHT)
      }, [syncVirtualRange, virtualLayout])

      const onPanelKeyDown = (event) => {
        if (composing(event.nativeEvent)) return
        if (event.key === 'Escape') {
          event.preventDefault()
          if (effortPane) {
            backToModels()
            return
          }
          close(true)
          return
        }
        const side = effortListRef.current
        if (side?.contains(event.target)) {
          if (event.key === 'ArrowLeft') {
            event.preventDefault()
            searchRef.current?.focus({ preventScroll: true })
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const row = rowButton(event.target)
            if (!row) return
            const next = event.key === 'ArrowDown'
              ? row.nextElementSibling ?? side.firstElementChild
              : row.previousElementSibling ?? side.lastElementChild
            next.focus()
          }
          return
        }
        if (side && event.key === 'ArrowRight' && listRef.current.contains(event.target)) {
          event.preventDefault()
          side.querySelector('button[tabindex="0"]')?.focus()
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const active = document.activeElement
          if (active instanceof HTMLButtonElement && active.dataset.t3mpRail !== undefined) return
          event.preventDefault()
          moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
          return
        }
        if (event.key === 'Enter') {
          if (document.activeElement === searchRef.current) {
            event.preventDefault()
            const hi = effectiveHighlight()
            if (hi !== null) activateIndex(hi)
          }
        }
      }

      const railSelect = useCallback((id) => {
        resetListScroll()
        setSubmenu(false)
        setPane(id)
        setQuery('')
        searchRef.current?.focus({ preventScroll: true })
      }, [resetListScroll])

      const onRailKeyDown = useCallback((event) => {
        if (composing(event.nativeEvent)) return
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          const buttons = event.currentTarget.querySelectorAll('button[data-t3mp-rail]')
          const index = Array.from(buttons).indexOf(event.target)
          const delta = event.key === 'ArrowDown' ? 1 : -1
          buttons[(index + delta + buttons.length) % buttons.length]?.focus()
        } else if (event.key === 'ArrowRight') {
          event.preventDefault()
          searchRef.current?.focus({ preventScroll: true })
        }
      }, [])

      const emptyQuery = query.length === 0
      const onSearchKeyDown = useCallback((event) => {
        if (composing(event.nativeEvent)) return
        if (event.key === 'ArrowRight' && emptyQuery) {
          event.preventDefault()
          const side = effortListRef.current
          if (side) side.querySelector('button[tabindex="0"]')?.focus()
          else railRef.current?.querySelector('button')?.focus()
          return
        }
        if ((event.key === 'ArrowLeft' && emptyQuery) || (event.key === 'Tab' && event.shiftKey && !searching)) {
          event.preventDefault()
          railRef.current?.querySelector('button')?.focus()
        }
      }, [emptyQuery, searching])

      const onSearchChange = useCallback((event) => {
        const next = event.target.value
        resetListScroll(normalize(next) !== normalizedQuery)
        setQuery(next)
      }, [normalizedQuery, resetListScroll])

      const preventMouseDown = useCallback((event) => { event.preventDefault() }, [])
      const stopMouseDown = useCallback((event) => { event.stopPropagation() }, [])
      const openEffortPane = useCallback(() => {
        if (isBusy()) return
        resetListScroll()
        setSubmenu(true)
        searchRef.current?.focus({ preventScroll: true })
      }, [isBusy, resetListScroll])
      const backToModels = useCallback(() => {
        resetListScroll()
        setSubmenu(false)
        searchRef.current?.focus({ preventScroll: true })
      }, [resetListScroll])

      const unavailableText = t('badge.unavailable')
      const favAddText = t('favorite.add')
      const favRemoveText = t('favorite.remove')
      const shortcutTitles = useMemo(
        () => JUMP_LABELS.map(label => t('shortcut.aria', { label })),
        [t],
      )

      // Virtual scrolling or a catalog refresh can remove the focused row or
      // narrow effort button. Keep Escape and pending shortcuts in this panel.
      const restoreFocusRef = useCallback(node => () => {
        if (node.contains(document.activeElement)) searchRef.current?.focus({ preventScroll: true })
      }, [searchRef])

      const renderModelRow = (row, index) => {
        const isFavorite = favoriteKeys.has(rowKey(row))
        const isSelected = current !== null
          && current.provider === row.provider
          && current.model === row.model.id
        const unavailable = routableKnown && !routableSet.has(row.provider)
        const disabled = modelDisabled(row.provider, unavailable)
        const meta = catalogIndex.providerMetaById.get(row.provider)
        return h(ModelRow, {
          key: rowKey(row),
          rowRef: restoreFocusRef,
          row,
          index,
          isFavorite,
          isSelected,
          unavailable,
          disabled,
          busy,
          image: iconMap.get(row.provider),
          builtin: providerBuiltins.get(row.provider),
          accentStyle: meta?.accentStyle,
          initials: meta?.initials,
          unavailableText,
          favLabel: isFavorite ? favRemoveText : favAddText,
          shortcutTitle: !inEfforts && index < JUMP_COUNT ? shortcutTitles[index] : undefined,
        })
      }

      const renderSectionHead = (section, key) => {
        const meta = catalogIndex.providerMetaById.get(section.id)
        return h(SectionHead, {
          key,
          sectionId: section.id,
          name: section.name,
          unavailable: routableKnown && !routableSet.has(section.id),
          image: iconMap.get(section.id),
          builtin: providerBuiltins.get(section.id),
          accentStyle: meta?.accentStyle,
          initials: meta?.initials,
          unavailableText,
        })
      }

      const currentEffort = current?.reasoningEffort
      const effortRows = useMemo(() => {
        if (effortChoices.length === 0) return EMPTY_ARRAY
        const selected = effortChoices.findIndex(choice => choice.effort === currentEffort)
        const tabKey = focusedEffort ?? effortChoices[Math.max(0, selected)]?.key
        return effortChoices.map((choice, index) => h(EffortRow, {
          key: choice.key,
          choice,
          index,
          isSelected: index === selected,
          tabStop: effortColumn && choice.key === tabKey,
          shortcuts: !effortColumn || inEfforts,
          busy,
          onChoose: effortColumn ? chooseEffort : undefined,
        }))
      }, [busy, chooseEffort, currentEffort, effortChoices, effortColumn, focusedEffort, inEfforts])

      let resultNodes
      if (effortPane) {
        resultNodes = effortRows
      } else if (virtualLayout !== null) {
        const count = virtualLayout.count
        const minWindow = Math.min(count, defaultVirtualEnd(metrics.rowHeight))
        let start = Math.min(virtualRange.start, Math.max(0, count - minWindow))
        let end = Math.min(count, Math.max(virtualRange.end, start + minWindow))
        if (!virtualLayout.grouped) {
          const paddingTop = start * virtualLayout.stride
          const paddingBottom = Math.max(0, (count - end) * virtualLayout.stride)
          const slice = []
          for (let i = start; i < end; i += 1) {
            slice.push(renderModelRow(listed.rows[i], i))
          }
          resultNodes = h('div', {
            className: 't3mp-virtual',
            style: { paddingTop, paddingBottom },
          }, slice)
        } else {
          const items = virtualLayout.items
          const offsets = virtualLayout.offsets
          const paddingTop = start < count ? offsets[start] : 0
          let paddingBottom = 0
          if (end > start && end <= count) {
            const lastItem = items[end - 1]
            const lastH = lastItem.kind === 'head' ? virtualLayout.headH : virtualLayout.rowH
            paddingBottom = Math.max(0, virtualLayout.totalHeight - (offsets[end - 1] + lastH))
          }
          const slice = []
          for (let k = start; k < end; k += 1) {
            const item = items[k]
            if (item.kind === 'head') slice.push(renderSectionHead(item.section, `sec:${item.section.id}`))
            else slice.push(renderModelRow(item.row, item.index))
          }
          resultNodes = h('div', {
            className: 't3mp-virtual',
            style: { paddingTop, paddingBottom },
          }, slice)
        }
      } else if (listed.grouped) {
        resultNodes = listed.sections.map(section => h('div', { className: 't3mp-section', key: section.id },
          renderSectionHead(section),
          section.items.map(item => renderModelRow(item.row, item.index)),
        ))
      } else {
        resultNodes = listed.rows.map((row, index) => renderModelRow(row, index))
      }

      const empty = visibleCount === 0
        && (state.status === 'ready' || (state.status === 'loading' && groups.length > 0))

      // Memoize static sibling subtrees so virtualized list scrolling never
      // recreates or reconciles the rail, search header, status bar, or footer.
      const rail = useMemo(() => (searching ? null : h('div', {
        ref: railRef,
        className: 't3mp-rail',
        role: 'toolbar',
        'aria-label': t('rail.aria'),
        'aria-orientation': 'vertical',
        onKeyDown: onRailKeyDown,
      },
        h('div', { className: 't3mp-rail-header' },
          h(Button, {
            size: 'sm',
            'data-t3mp-rail': 'favorites',
            className: pane === FAVORITES_PANE ? 't3mp-rail-button t3mp-rail-on' : 't3mp-rail-button',
            'aria-pressed': pane === FAVORITES_PANE,
            'aria-label': t('rail.favorites'),
            title: t('rail.favorites'),
            onMouseDown: preventMouseDown,
            onClick: () => { railSelect(FAVORITES_PANE) },
          }, RAIL_STAR_EL),
          h('div', { className: 't3mp-rail-divider' }),
        ),
        h('div', { className: 't3mp-rail-inner' },
          catalogIndex.providers.map(provider => h(Button, {
            key: provider.id, size: 'sm', tabIndex: -1,
            'data-t3mp-rail': provider.id,
            className: pane === provider.id ? 't3mp-rail-button t3mp-rail-on' : 't3mp-rail-button',
            'aria-pressed': pane === provider.id,
            'aria-label': provider.name,
            title: routableKnown && !routableSet.has(provider.id)
              ? `${provider.name} — ${unavailableText}`
              : provider.name,
            onMouseDown: preventMouseDown,
            onClick: () => { railSelect(provider.id) },
          }, h(ProviderGlyph, {
            providerId: provider.id,
            name: provider.name,
            className: 't3mp-rail-glyph',
            image: iconMap.get(provider.id),
            builtin: providerBuiltins.get(provider.id),
            accentStyle: provider.accentStyle,
            initials: provider.initials,
          }))),
        ),
      )), [
        catalogIndex.providers, iconMap, onRailKeyDown, pane, preventMouseDown,
        providerBuiltins, railSelect, routableKnown, routableSet, searching, t, unavailableText,
      ])

      const header = useMemo(() => h('div', { className: 't3mp-search' },
        h(Input, {
          ref: searchRef,
          icon: SEARCH_ICON_EL,
          className: 't3mp-search-input',
          type: 'text',
          value: query,
          placeholder: t('search.placeholder'),
          'aria-label': t('search.placeholder'),
          autoComplete: 'off',
          spellCheck: false,
          onChange: onSearchChange,
          onKeyDown: onSearchKeyDown,
          onMouseDown: stopMouseDown,
        }),
      ), [onSearchChange, onSearchKeyDown, query, stopMouseDown, t])

      // Background reloads can follow a selection without reopening the picker.
      useEffect(() => {
        if (state.status === 'loading') lastActionRef.current = 'load'
      }, [state.status, lastActionRef])
      const showLoadError = !effortPane && state.error !== null
        && (lastActionRef.current === 'load' || state.routable === null)
      const statusNodes = useMemo(() => {
        const showSetup = compact && state.status === 'ready'
        if (!effortPane && !showLoadError && state.failures.length === 0 && !showSetup) return EMPTY_ARRAY
        const nodes = []
        let retry = null
        const getRetry = () => retry ??= h(Button, { size: 'sm', className: 't3mp-retry', onClick: reload }, t('action.retry'))
        if (effortPane) {
          nodes.push(h('div', { className: 't3mp-pane-head', key: 'pane-head' },
            h(Button, {
              size: 'sm',
              className: 't3mp-back',
              onMouseDown: preventMouseDown,
              onClick: backToModels,
            }, BACK_CHEVRON_EL, t('effort.back')),
          ))
        } else {
          if (showLoadError) {
            nodes.push(h('div', { className: 't3mp-error', key: 'error' },
              h('span', { role: 'alert' }, t('error.load', { message: state.error })),
              getRetry(),
            ))
          }
          for (const failure of state.failures) {
            if (failure.id !== current?.provider
              && !relatedProvider(failure.id, routableSet, catalogIndex, favSnap)) continue
            nodes.push(h('div', { className: 't3mp-warning', key: `failure:${failure.id}` },
              h('span', { role: 'status' }, t('warning.groupLoad', { name: failure.name, message: failure.message })),
              getRetry(),
            ))
          }
          if (showSetup) {
            nodes.unshift(h('div', { className: 't3mp-setup', key: 'setup' },
              h('strong', {}, t('empty.setup')),
              h('div', {}, t('empty.guide')),
              nodes.length ? null : getRetry(),
            ))
          }
        }
        return nodes.length ? nodes : EMPTY_ARRAY
      }, [backToModels, catalogIndex, compact, current?.provider, effortPane, favSnap, preventMouseDown,
        reload, routableSet, showLoadError, state.error, state.failures, state.status, t])

      const effortRow = useMemo(() => {
        if (!showEffortRow) return null
        if (!hasEfforts) return h('div', { className: 't3mp-effort-row t3mp-effort-static', role: 'status' },
          t('effort.row'), ' · ', t('effort.fixedShort'))
        return h(Button, {
          size: 'sm',
          ref: restoreFocusRef,
          className: 't3mp-effort-row',
          title: effortContext,
          disabled: current === null,
          'aria-disabled': busy || undefined,
          onMouseDown: preventMouseDown,
          onClick: openEffortPane,
        },
          h('span', { className: 't3mp-effort-label' },
            typeof pane === 'string' && pane !== current?.provider ? effortContext : t('effort.row')),
          h('span', { className: 't3mp-effort-value' }, effortLabel ?? ''),
          EFFORT_CHEVRON_EL,
        )
      }, [busy, current, restoreFocusRef, effortContext, effortLabel, hasEfforts, openEffortPane, pane, preventMouseDown, showEffortRow, t])

      return h(MenuSurface, {
        ref: panelRef,
        className: compact ? 't3mp-panel t3mp-compact' : effortColumn ? 't3mp-panel t3mp-wide' : 't3mp-panel',
        tabIndex: -1,
        role: 'dialog',
        'aria-busy': busy || undefined,
        'aria-label': effortPane ? effortContext ?? t('effort.row') : t('panel.aria'),
        onKeyDown: onPanelKeyDown,
      },
        compact ? null : rail,
        h('div', { className: 't3mp-main' },
          compact ? null : header,
          compact ? null : statusNodes,
          h('div', {
            ref: listRef,
            className: 't3mp-list scrollable',
            role: visibleCount ? 'menu' : undefined,
            'aria-label': visibleCount ? (effortPane ? t('effort.row') : t('panel.aria')) : undefined,
            onPointerMove: onListPointerMove,
            onPointerOut: onListPointerOut,
            onMouseDown: onListMouseDown,
            onClick: onListClick,
            onScroll: shouldVirtualize ? onListScroll : undefined,
          },
            compact ? statusNodes : resultNodes,
            initialLoading && showInitialLoading
              ? h('div', { className: 't3mp-status', role: 'status' }, t('status.loading')) : null,
            !compact && empty ? h('div', { className: 't3mp-empty' },
              t(!searching && pane === FAVORITES_PANE ? 'empty.favorites' : 'empty.models')) : null,
          ),
          effortRow,
        ),
        effortColumn ? h('div', { className: 't3mp-effort-column' },
          h('div', { className: 't3mp-effort-title' }, t('effort.title')),
          hasEfforts ? h('div', {
            ref: effortListRef,
            className: 't3mp-list scrollable', role: 'menu', 'aria-label': effortContext,
            onFocus: event => setFocusedEffort(effortChoices[event.target.dataset.t3mpIndex]?.key ?? null),
            onBlur: event => {
              if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
                setFocusedEffort(null)
              }
            },
            onMouseDown: onListMouseDown,
          }, effortRows) : h('div', { className: 't3mp-effort-static', role: 'status' }, t('effort.fixed')),
        ) : null,
      )
    }

    /**
     * Always-mounted seat shell: renders only the compact trigger and toast
     * while closed, subscribing narrowly to its own provider's icon/brand/status.
     */
    function ModelPickerSeat({
      locked, directory, select, favorites, providerIcons, providerBrands, routable, t,
    }) {
      useEffect(() => routable.mount(directory), [directory, routable])
      const state = useSnapshot(directory)
      const groups = state.groups
      const current = state.current
      const currentProvider = current?.provider ?? null

      // Narrow per-provider selectors: unrelated provider icon/brand/availability
      // changes cause zero re-renders on closed seats.
      const triggerCustomIcon = useSyncExternalStore(
        providerIcons.subscribe,
        () => currentProvider === null ? undefined : providerIcons.getSnapshot().get(currentProvider),
      )
      const triggerBrand = useSyncExternalStore(
        providerBrands.subscribe,
        () => currentProvider === null ? undefined : providerBrands.getSnapshot().get(currentProvider),
      )
      const triggerUnavailable = useSyncExternalStore(
        routable.subscribe,
        () => {
          if (currentProvider === null) return false
          const set = routable.getSnapshot()
          return set !== null && !set.has(currentProvider)
        },
      )

      const [open, setOpen] = useState(false)
      useEffect(() => open ? routable.watch() : undefined, [open, routable])
      const [initialPane, setInitialPane] = useState(FAVORITES_PANE)
      const [submitting, setSubmitting] = useState(false)
      const submittingRef = useRef(false)
      const busy = submitting || selectionPending(state)
      // A second input can arrive before either React or the host publishes the lock.
      const isBusy = useCallback(() => {
        return busy || submittingRef.current || selectionPending(directory.getSnapshot())
      }, [busy, directory])
      const [toast, setToast] = useState(null)

      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      const panelRef = useRef(null)
      const searchRef = useRef(null)
      const toastSeq = useRef(0)
      const lastActionRef = useRef('load')

      const currentModel = current?.model
      const currentEntry = useMemo(
        () => findCurrentEntry(groups, currentProvider, currentModel),
        [groups, currentProvider, currentModel],
      )
      const reasoning = currentEntry?.model.reasoning
      const effectiveEffort = current?.reasoningEffort ?? reasoning?.defaultEffort
      const effortLabel = reasoning === undefined
        ? undefined
        : effectiveEffort === undefined
          ? t('effort.providerDefault')
          : reasoning.efforts.find(level => level.id === effectiveEffort)?.name ?? effectiveEffort

      const setup = state.status === 'ready' && !groups.some(group => group.models.length > 0)
      const modelLabel = currentEntry?.model.name ?? t(setup ? 'trigger.setup' : 'trigger.fallback')
      const triggerProviderName = currentEntry?.providerName ?? current?.provider ?? ''
      const effortContext = currentEntry !== null
        ? t('effort.forModel', { model: `${currentEntry.providerName} / ${modelLabel}` })
        : undefined
      const triggerLabel = effortLabel === undefined ? modelLabel : `${modelLabel} · ${effortLabel}`
      const warning = triggerUnavailable && currentEntry !== null ? t('badge.unavailable') : ''
      const triggerAria = currentEntry === null
        ? modelLabel
        : effortLabel === undefined
          ? t('trigger.aria', { model: modelLabel })
          : t('trigger.ariaEffort', { model: modelLabel, effort: effortLabel })
      const triggerBuiltin = useMemo(
        () => currentProvider === null ? undefined : builtinIcon(currentProvider, triggerProviderName, triggerBrand),
        [currentProvider, triggerBrand, triggerProviderName],
      )

      const reload = useCallback((event) => {
        // Loading can unmount Retry. Keep Escape in the dialog without refocusing on completion.
        if (event.currentTarget === document.activeElement) panelRef.current?.focus({ preventScroll: true })
        lastActionRef.current = 'load'
        void routable.load(true)
      }, [routable])

      const close = useCallback((restoreFocus) => {
        setOpen(false)
        if (restoreFocus === true) queueMicrotask(() => { triggerRef.current?.focus() })
      }, [])

      const show = useCallback(() => {
        setToast(null)
        triggerRef.current?.focus()
        const hasFavs = favorites.getSnapshot().list.length > 0
        setInitialPane(hasFavs ? FAVORITES_PANE : currentProvider ?? undefined)
        setOpen(true)
        lastActionRef.current = 'load'
        void routable.load()
        providerBrands.load()
      }, [currentProvider, favorites, providerBrands, routable])

      /** What the trigger click and the toggle chord both do. */
      const toggle = useCallback(() => {
        if (open) close(true)
        else show()
      }, [close, open, show])

      const submit = useCallback(async (selection, { keepOpen, onAccepted }) => {
        const purpose = onAccepted ? 'effort' : 'models'
        const panel = panelRef.current
        lastActionRef.current = 'select'
        submittingRef.current = true
        setSubmitting(true)
        let text
        try {
          const result = await select(selection)
          if (result === undefined) return
          if (result.ok) {
            onAccepted?.(selection)
            // A late acceptance still saves the preference, but owns only the original dialog.
            if (!keepOpen && panel === panelRef.current && panel?.contains(document.activeElement)) close(true)
            return
          }
          const busy = result.error.code === 'session/writer-held'
          warnFailure(purpose, 'select', busy ? 'writer-held' : 'refused', result.error)
          text = busy
            ? t('error.sessionInUse')
            : t('error.action', { message: `${result.error.code}: ${result.error.message}` })
        } catch (error) {
          warnFailure(purpose, 'select', 'failed', error)
          text = t('error.action', { message: error?.message ?? String(error) })
        } finally {
          submittingRef.current = false
          setSubmitting(false)
        }
        setToast({ seq: ++toastSeq.current, text })
      }, [close, select, t])

      const chooseModel = useCallback((row, quickSwitch) => {
        const keepOpen = !quickSwitch
        if (current !== null && current.provider === row.provider && current.model === row.model.id) {
          if (!keepOpen) close(true)
          return
        }
        const effort = effortForSwitch(row.provider, row.model)
        void submit({
          provider: row.provider,
          model: row.model.id,
          ...effort === undefined ? {} : { reasoningEffort: effort },
        }, { keepOpen })
      }, [close, current, submit])

      const saveAcceptedEffort = useCallback(selection => {
        if (!rememberEffort(selection)) {
          setToast({ seq: ++toastSeq.current, text: t('effort.notSaved') })
        }
      }, [t])

      const chooseEffort = useCallback((effort) => {
        if (current === null || isBusy()) return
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
        void submit(selection, { onAccepted: saveAcceptedEffort })
      }, [close, current, isBusy, saveAcceptedEffort, submit])

      // Outside press closes the card.
      useEffect(() => {
        if (!open) return undefined
        const onMouseDown = (event) => {
          if (rootRef.current?.contains(event.target) === true) return
          if (panelRef.current?.contains(event.target) === true) return
          setOpen(false)
        }
        document.addEventListener('mousedown', onMouseDown)
        return () => { document.removeEventListener('mousedown', onMouseDown) }
      }, [open])

      // Lend this seat to the document-wide toggle chord. Registered once per
      // mount; dynamic props/callbacks are read through a ref so mount order is
      // preserved without Set churn.
      const chordRef = useRef(null)
      chordRef.current = { locked, open, toggle }
      useEffect(() => {
        const handle = {
          enabled: () => chordRef.current.locked !== true && isRendered(rootRef.current),
          isOpen: () => chordRef.current.open,
          toggle: () => chordRef.current.toggle(),
        }
        mountedPickers.add(handle)
        return () => { mountedPickers.delete(handle) }
      }, [])

      const onRootBlur = useCallback((event) => {
        if (!chordRef.current.open) return
        if (event.relatedTarget instanceof Node && (
          rootRef.current?.contains(event.relatedTarget) === true
          || panelRef.current?.contains(event.relatedTarget) === true
        )) return
        setOpen(false)
      }, [])

      const onRootMouseDown = useCallback((event) => {
        if (event.target instanceof Element && event.target.closest('button') !== null) event.preventDefault()
      }, [])

      return h('div', {
        ref: rootRef,
        className: 't3mp-root',
        onBlur: onRootBlur,
        onMouseDown: onRootMouseDown,
      },
        h(Button, {
          ref: triggerRef, size: 'sm',
          className: 't3mp-trigger',
          'aria-label': warning ? `${triggerAria} · ${warning}` : triggerAria,
          'aria-haspopup': 'dialog',
          'aria-keyshortcuts': IS_COMMAND_PLATFORM ? 'Meta+Shift+M' : 'Control+Shift+M',
          'aria-expanded': open,
          title: `${triggerLabel}${warning ? ` · ${warning}` : ''} · ${TOGGLE_LABEL}`,
          disabled: locked,
          onClick: toggle,
        },
          currentEntry !== null
            ? h(ProviderGlyph, {
              key: current.provider,
              providerId: current.provider,
              name: triggerProviderName,
              className: 't3mp-trigger-glyph',
              image: triggerCustomIcon,
              builtin: triggerBuiltin,
            })
            : null,
          h('span', { className: 't3mp-trigger-label' }, modelLabel),
          warning ? unavailableBadge(warning) : null,
          open ? CHEVRON_OPEN_EL : CHEVRON_CLOSED_EL,
        ),
        open ? ReactDOM.createPortal(
          h(ModelPickerPanel, {
            initialPane,
            state,
            busy,
            isBusy,
            currentEntry,
            reasoning,
            effortLabel,
            effortContext,
            favorites,
            providerIcons,
            providerBrands,
            routable,
            triggerRef,
            panelRef,
            searchRef,
            lastActionRef,
            reload,
            close,
            chooseModel,
            chooseEffort,
            t,
          }),
          document.body,
        ) : null,
        // Unlike a transient Toast, a failed selection stays readable until the next open.
        toast === null ? null : h('div', { key: toast.seq, className: 't3mp-toast', role: 'status' },
          TOAST_WARNING_ICON_EL, toast.text),
      )
    }

    /**
     * The composer's model seat: guards unavailable (subagent) seats before
     * mounting any hooks or store subscriptions.
     */
    const ModelPicker = memo(function ModelPicker(props) {
      if (!props.available) return null
      return h(ModelPickerSeat, props)
    })

    // ----------------------------------------------------------------- styles

    const CSS = `
.t3mp-root { position: relative; min-width: 0; }

.t3mp-root .t3mp-trigger {
  /* Keep image and initials glyphs out of the composer’s inline baseline. */
  display: flex; min-width: 0; max-width: 220px; max-width: min(360px, 45cqw); padding: 0 4px 0 8px;
  border-radius: 24px; color: var(--dsw-alias-label-secondary); font-size: 13px; font-weight: 500;
}
.t3mp-trigger:focus-visible { box-shadow: 0 0 0 2px var(--dsw-alias-border-l3); }
.t3mp-trigger-label {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  display: var(--dsh-composer-model-text-display, block);
}
.t3mp-trigger-glyph { flex: 0 0 auto; }
.t3mp-chevron { flex: 0 0 auto; color: var(--dsw-alias-label-caption); transition: transform 120ms ease; }
.t3mp-chevron-open { transform: rotate(180deg); }

.t3mp-badge { flex: none; }
.t3mp-badge > svg { display: none; }
/* The trigger gets 45% of the composer; the portaled list follows the viewport.
   Keep the model name and checkmark clear of the localized warning. */
@container (max-width: 380px) {
  .t3mp-trigger .t3mp-badge > span { display: none; }
  .t3mp-trigger .t3mp-badge > svg { display: block; }
}
@media (max-width: 360px) {
  .t3mp-row-title .t3mp-badge > span { display: none; }
  .t3mp-row-title .t3mp-badge > svg { display: block; }
}

.t3mp-panel[role=dialog] {
  position: fixed; left: 0; top: 0; visibility: hidden; z-index: 1100; display: flex; flex-direction: row;
  width: ${PANEL_WIDTH}px; max-width: calc(100vw - 24px);
  height: ${PANEL_MAX_HEIGHT}px; max-height: calc(100vh - 24px);
  overflow: hidden; padding: 0; border: 0; border-radius: var(--dsw-radius-xl, 20px);
  contain: layout style;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-label-primary);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  font-family: var(--dsw-font-family);
}

.t3mp-panel.t3mp-compact { width: 288px; height: auto; outline: none; }
.t3mp-compact .t3mp-list { scrollbar-gutter: auto; padding: 8px 4px; }
.t3mp-setup { padding: 6px 12px; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.t3mp-setup strong { display: block; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 600; }

.t3mp-rail { display: flex; flex-direction: column; width: 52px; flex: 0 0 52px; overflow: hidden; contain: layout style paint; background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 55%, transparent); }
.t3mp-rail-header, .t3mp-rail-inner {
  box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: 2px;
}
.t3mp-rail-header { flex: none; padding: 8px 8px 6px; }
.t3mp-rail-inner { flex: 1; min-height: 0; padding: 0 8px 8px; overflow-y: auto; scrollbar-width: none; overscroll-behavior-y: contain; }
.t3mp-rail-inner::-webkit-scrollbar { display: none; }
.t3mp-rail .t3mp-rail-button {
  position: relative; width: 34px; height: 34px; flex: none; padding: 0;
}
/* Square hit boxes cover the rounded corners and split each 2px provider gap. */
.t3mp-rail-inner > .t3mp-rail-button::before {
  content: ''; position: absolute; inset: -1px 0;
}
.t3mp-rail-inner > .t3mp-rail-button:first-child::before { top: 0; }
.t3mp-rail-inner > .t3mp-rail-button:last-child::before { bottom: 0; }
.t3mp-rail-on::after {
  content: ''; position: absolute; right: -9px; top: 50%; width: 3px; height: 20px;
  transform: translateY(-50%); border-radius: 999px 0 0 999px; background: var(--dsw-alias-brand-primary);
}
.t3mp-rail-divider { flex: none; align-self: stretch; height: 1px; margin: 0 2px; background: var(--dsw-alias-border-l1); }
.t3mp-rail-icon { color: var(--dsw-alias-label-primary); }

.t3mp-main, .t3mp-effort-column { display: flex; flex-direction: column; min-height: 0; flex: 1 1 auto; overflow: hidden; background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 40%, transparent); }
.t3mp-rail + .t3mp-main { border-left: 1px solid var(--dsw-alias-border-l1); }

.t3mp-panel :is(.t3mp-search-input, .t3mp-rail-button, .t3mp-row, .t3mp-star, .t3mp-retry) {
  border-radius: var(--dsw-radius-lg, 16px);
}
.t3mp-search { padding: 8px 12px 0; flex: 0 0 auto; }
.t3mp-search .t3mp-search-input { box-sizing: border-box; width: 100%; min-width: 0; height: 34px; gap: 8px; }
.t3mp-search-input input { padding-inline: 0; }

/* Plugin details supplies the column and the theme; keep the controls fluid. */
.t3mp-settings {
  --t3mp-action-width: 144px;
  container: t3mp-settings / inline-size; display: grid; width: 100%; min-width: 0; gap: 24px;
  grid-template-columns: minmax(0, 1fr); font-size: 14px; line-height: 1.45; color: var(--dsw-alias-label-primary);
}
.t3mp-settings:lang(zh) { --t3mp-action-width: 104px; }
.t3mp-settings section > .t3mp-setting-row:first-child { padding-top: 0; }
.t3mp-settings section:first-child > .t3mp-setting-row { padding-bottom: 0; }
.t3mp-settings :is(p, [role=status], [role=alert]) {
  display: block; color: var(--dsw-alias-label-secondary); font-size: 13px; margin: 3px 0;
}
.t3mp-settings [role=alert] { color: var(--dsw-alias-state-error-primary); }
.t3mp-details { margin-top: 8px; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.t3mp-details summary { cursor: pointer; }
.t3mp-details .t3mp-retry { height: 34px; border-radius: var(--dsw-radius-lg, 16px); }
.t3mp-setting-row { display: flex; align-items: center; gap: 12px; padding: 6px 0; overflow-wrap: anywhere; }
.t3mp-settings [data-t3mp-provider] > .t3mp-setting-row { padding-block: 4px; }
.t3mp-setting-row :is(button, .t3mp-filter) { border-radius: var(--dsw-radius-lg, 16px); }
.t3mp-settings .t3mp-grow { flex: 1; min-width: 0; }
.t3mp-settings .t3mp-filter { box-sizing: border-box; height: 34px; padding-inline: 10px; }
.t3mp-filter input { padding-inline: 0; }
.t3mp-settings :is([data-t3mp-ttl], [data-t3mp-refresh], [data-t3mp-icon-change], [data-t3mp-saved-only]) {
  box-sizing: border-box; flex: none; width: var(--t3mp-action-width); height: 34px; padding-inline: 0; font-size: 13px;
}
.t3mp-settings [data-t3mp-refresh] { white-space: nowrap; }
.t3mp-settings [data-t3mp-saved-only] { display: flex; align-items: center; }
.t3mp-settings [data-t3mp-ttl] {
  justify-content: space-between; padding-inline: 11px 8px; border-radius: 16px; font: inherit;
}
.t3mp-ttl-arrow { flex: none; pointer-events: none; }
.t3mp-ttl-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.t3mp-ttl-options { width: min(144px, calc(100vw - 32px)); }
.t3mp-ttl-options button {
  width: 100%; height: 34px; padding-inline: 10px; justify-content: space-between; text-align: start;
}
@media (forced-colors: active) {
  .t3mp-ttl-options button:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }
}
/* Paint the native outline on the border, not one pixel inside the control. */
.t3mp-settings :is([data-t3mp-ttl], [data-t3mp-refresh], [data-t3mp-icon-change], [data-t3mp-icon-reset]) {
  border-color: var(--dsh-button-outline-color, var(--dsw-alias-border-l3)); box-shadow: none;
}
.t3mp-settings [data-t3mp-icon-reset] { flex: none; height: 34px; font-size: 13px; }
.t3mp-settings [data-t3mp-clear] { flex: none; white-space: nowrap; }
.t3mp-settings :is([data-t3mp-icon-change], [data-t3mp-icon-reset]) svg { display: none; }
.t3mp-pages { justify-content: flex-end; font-variant-numeric: tabular-nums; }
.t3mp-settings .t3mp-provider-toggle {
  display: flex; align-items: center; flex: 1; min-width: 0; gap: 8px;
  box-sizing: border-box; padding-block: 0; padding-inline: 8px 12px; border-radius: 16px;
  text-align: left; height: 34px; font-size: 14px;
}
.t3mp-settings [data-t3mp-provider] .t3mp-grow, .t3mp-saved-level {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.t3mp-count, .t3mp-saved-level, .t3mp-pages { color: var(--dsw-alias-label-secondary); font-size: 13px; }
.t3mp-count { flex: none; font-variant-numeric: tabular-nums; }
.t3mp-saved-level { max-width: 42%; }
.t3mp-preference-list { overflow-y: auto; overflow-anchor: none; padding-inline: 20px 6px; }
.t3mp-settings [data-t3mp-preference] { box-sizing: border-box; padding: 0; }
.t3mp-settings .t3mp-preference-list [data-t3mp-favorite] {
  flex: none; padding: 0; width: 28px;
  color: var(--dsw-alias-label-secondary);
}
.t3mp-settings .t3mp-preference-list [aria-pressed=true] { color: #eab308; }
@container t3mp-settings (max-width: 420px) {
  .t3mp-setting-row { gap: 6px; }
  .t3mp-settings section > .t3mp-setting-row { flex-wrap: wrap; }
  .t3mp-settings section > .t3mp-setting-row .t3mp-grow { flex-basis: 100%; }
  .t3mp-settings :is([data-t3mp-icon-change], [data-t3mp-icon-reset], [data-t3mp-clear]) { padding-inline: 6px; }
  .t3mp-settings .t3mp-provider-toggle { gap: 4px; }
  .t3mp-preference-list { padding-inline: 3px 6px; }
  .t3mp-saved-level { max-width: 30%; }
  .t3mp-saved-level > span { display: none; }
}
@container t3mp-settings (max-width: 360px) {
  .t3mp-settings :is([data-t3mp-icon-change], [data-t3mp-icon-reset]) { display: grid; place-items: center; width: 34px; }
  .t3mp-settings :is([data-t3mp-icon-change], [data-t3mp-icon-reset]) svg { display: block; }
  .t3mp-settings :is([data-t3mp-icon-change], [data-t3mp-icon-reset]) span { display: none; }
}
[data-t3mp-glyph] > img { width: 100%; height: 100%; object-fit: contain; border-radius: inherit; }

.t3mp-list {
  flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  contain: layout style paint;
  /* Align rows to the search field; only the trailing edge needs a scrollbar gutter. */
  scrollbar-gutter: stable;
  padding: 6px 12px; padding-inline-end: calc(12px - var(--dsh-scrollbar-width, 5px));
}
.t3mp-virtual { box-sizing: border-box; }
.t3mp-status, .t3mp-empty { padding: 12px 12px; color: var(--dsw-alias-label-caption); font-size: 12px; }
.t3mp-error, .t3mp-warning {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin: 6px 8px; padding: 6px 8px; border-radius: 8px; font-size: 12px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  color: var(--dsw-alias-label-secondary);
}
.t3mp-warning { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
.t3mp-retry { flex: none; }
.t3mp-error > span, .t3mp-warning > span { overflow-wrap: anywhere; }

.t3mp-section { margin-bottom: 4px; }
.t3mp-section-head { display: flex; align-items: center; gap: 6px; padding: 6px 8px 2px 12px; contain: layout style; }
.t3mp-model-row + .t3mp-section-head { margin-top: 4px; }
.t3mp-section-glyph { transform: scale(0.875); transform-origin: left center; }
.t3mp-section-name { font-size: 11px; font-weight: 600; letter-spacing: 0.02em; color: var(--dsw-alias-label-caption); text-transform: none; }

.t3mp-model-row { position: relative; contain: layout style; }
.t3mp-list .t3mp-row {
  position: relative; display: flex; width: 100%; min-width: 0; height: ${DEFAULT_ROW_HEIGHT}px;
  gap: 6px; padding: 0 8px 0 9px; text-align: left;
}
.t3mp-model-row .t3mp-row { padding-right: 40px; }
.t3mp-model-row + .t3mp-model-row, .t3mp-row + .t3mp-row { margin-top: ${ROW_GAP}px; }
/* Bridge the painted gap without moving the star inside the choice button. */
.t3mp-model-row + .t3mp-model-row > .t3mp-row::before, .t3mp-row + .t3mp-row::before {
  content: ''; position: absolute; inset: auto 0 100%; height: ${ROW_GAP}px;
}
/* A parked cursor must not paint a second active row during keyboard navigation. */
.t3mp-list .t3mp-row:not(.t3mp-row-active):hover { background: transparent; }
.t3mp-list .t3mp-row-active { background: var(--dsw-alias-interactive-bg-hover); }
.t3mp-row-title { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
.t3mp-row-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.t3mp-check { flex: none; }
.t3mp-model-row .t3mp-star {
  position: absolute; top: 50%; transform: translateY(-50%); right: 6px; width: 28px;
  padding: 0; color: var(--dsw-alias-label-caption);
}
.t3mp-model-row .t3mp-star-on { color: #eab308; }
.t3mp-list :is(.t3mp-row, .t3mp-star):focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }

.t3mp-panel.t3mp-wide { width: ${PANEL_WIDTH + EFFORT_WIDTH}px; }
.t3mp-effort-column { box-sizing: border-box; flex: 0 0 ${EFFORT_WIDTH}px; border-left: 1px solid var(--dsw-alias-border-l1); }
.t3mp-effort-title {
  display: flex; align-items: center; flex: 0 0 34px; margin: 8px 16px 0;
  font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-secondary);
}
.t3mp-effort-static { color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 18px; }
.t3mp-effort-column .t3mp-effort-static { padding: 16px; overflow-y: auto; }
.t3mp-effort-row.t3mp-effort-static { box-sizing: border-box; display: flex; align-items: center; }
.t3mp-effort-column .t3mp-list { padding-inline: 8px; scrollbar-gutter: auto; }
.t3mp-effort-column .t3mp-row { padding-inline: 8px; gap: 4px; }
.t3mp-effort-column .t3mp-row-name {
  white-space: normal; line-height: 16px; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
}
.t3mp-effort-column .t3mp-row:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }

.t3mp-panel .t3mp-effort-row {
  flex: none; height: 36px; gap: 8px; padding-inline: 21px 25px; border-radius: 0;
  border-top: 1px solid var(--dsw-alias-border-l1); text-align: left;
}
.t3mp-effort-label { flex: 0 1 auto; max-width: 70%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-caption); }
.t3mp-effort-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-primary); }
.t3mp-effort-chevron { flex: 0 0 auto; color: var(--dsw-alias-label-caption); }

.t3mp-back, .t3mp-retry { white-space: nowrap; }
.t3mp-pane-head { display: flex; padding: 8px 12px 4px; flex: 0 0 auto; }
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

.t3mp-toast > svg { flex: none; color: var(--dsw-alias-state-warn-primary); }
.t3mp-toast {
  display: flex; gap: 6px; width: max-content; overflow-wrap: anywhere;
  position: absolute; bottom: calc(100% + 8px); right: 0; z-index: 1200;
  max-width: min(320px, 75vw); padding: 8px 10px; border-radius: 10px;
  background: var(--dsw-alias-bg-overlay); box-shadow: var(--dsw-elevation-prominent);
  color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.4;
}
`

    // ------------------------------------------------------------------ apply

    /**
     * Required client services: the seat registry, locale, session info,
     * the shared model directory service, and remote host events.
     */
    const inject = ['slots', 'locale', 'sessions', 'modelDirectories', 'remote']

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
      const routable = createRoutableStore(ctx)
      ctx.effect(routable.listen, 't3-model-picker: wake')
      const providerBrands = createProviderBrandStore()
      ctx.effect(() => {
        providerBrands.load()
        return providerBrands.dispose
      }, 't3-model-picker: provider icon hints')

      function Settings({ t, view }) {
        return view === 'page' ? h(Preferences, { t, routable, providerIcons, providerBrands, favorites }) : null
      }
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config', key: '@wuzicangjie/dsh-t3-model-picker', locale: NS,
      }, Settings))

      const onCatalogChange = () => routable.recover(true)
      const refresh = () => {
        onCatalogChange()
        providerBrands.refresh()
      }
      ctx.on('connection/reset', () => {
        routable.recover(true)
        providerBrands.refresh(true)
      })
      for (const [event, handler] of [
        ['llm/adapters-updated', refresh],
        ['settings/document-updated', refresh],
        ['llm/models-updated', onCatalogChange],
        ['credentials/record-updated', onCatalogChange],
        ['credentials/reference-updated', onCatalogChange],
      ]) {
        ctx.effect(() => ctx.remote.$on(event, handler), `t3-model-picker: ${event}`)
      }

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

      // Cache per-directory prop bindings so parent composer re-renders receive
      // referentially stable `select` callbacks for React.memo.
      const seatBindings = new WeakMap()

      ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
        name: 'conversation.input.model',
        // Lower than the shipped seat's default 0: same cell, different
        // priority, so this entry is the one the composer renders.
        priority: -1,
        locale: NS,
        inject: (sessionId) => {
          const directory = ctx.modelDirectories.directoryFor(sessionId)
          const available = ctx.sessions.subagentAddress(sessionId) === undefined
          let byAvail = seatBindings.get(directory)
          if (byAvail === undefined) {
            byAvail = [null, null]
            seatBindings.set(directory, byAvail)
          }
          const slot = available ? 1 : 0
          let binding = byAvail[slot]
          if (binding === null || binding.directory !== directory.store) {
            binding = {
              available,
              directory: directory.store,
              select: selection => available
                ? directory.select(selection)
                : Promise.resolve(undefined),
              favorites,
              providerIcons,
              providerBrands,
              routable,
            }
            byAvail[slot] = binding
          }
          return binding
        },
      }, ModelPicker))
    }

    return { inject, apply }
  },
})
