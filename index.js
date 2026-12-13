/** Host-side projection of configured provider endpoints into icon keys. */
const CLOUD_DOMAINS = new Map([
  ['deepseek.com', 'deepseek'],
  ['openai.com', 'chatgpt'],
  ['chatgpt.com', 'chatgpt'],
  ['opencode.ai', 'opencode-go'],
  ['openrouter.ai', 'openrouter'],
  ['lithosai.com', 'lithosai'],
  ['baseten.co', 'baseten'],
])
const LOOPBACK_V4_RE = /^127\.\d+\.\d+\.\d+$/u
const NO_STORE_HEADERS = { 'cache-control': 'no-store' }
const REDACT_OPTIONS = { redactSecrets: true }

function endpointIcon(baseURL) {
  if (typeof baseURL !== 'string' || baseURL.length === 0) return undefined
  let url
  try { url = new URL(baseURL) } catch { return undefined }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  let host = url.hostname
  if (host.length > 0 && host.charCodeAt(host.length - 1) === 46) host = host.slice(0, -1)
  const exact = CLOUD_DOMAINS.get(host)
  if (exact !== undefined) return exact
  for (let dot = host.indexOf('.'); dot !== -1; dot = host.indexOf('.', dot + 1)) {
    const icon = CLOUD_DOMAINS.get(host.slice(dot + 1))
    if (icon !== undefined) return icon
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]'
    || LOOPBACK_V4_RE.test(host)) return 'local-inference'
}

function getOwn(value, key) {
  return value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined
}

function providerIconResponse(ctx, request) {
  let stage = 'providers'
  try {
    const { llm } = ctx
    const active = new Set()
    for (const entry of llm.listProviders()) active.add(entry.id)
    if (active.size === 0) return Response.json([], { headers: NO_STORE_HEADERS })

    stage = 'configurable'
    const providers = []
    for (const entry of llm.listConfigurableProviders()) {
      if (active.has(entry.provider)) providers.push(entry)
    }
    if (providers.length === 0) return Response.json([], { headers: NO_STORE_HEADERS })

    stage = 'settings'
    const namespaces = new Map()
    for (const entry of ctx.settings.describe(REDACT_OPTIONS)) namespaces.set(entry.ns, entry.value)
    stage = 'project'
    return Response.json(configuredIcons(providers, namespaces), { headers: NO_STORE_HEADERS })
  } catch (error) {
    try {
      if (!request?.signal?.aborted && error?.name !== 'AbortError' && error?.code !== 'ABORT_ERR') {
        console.warn(`[t3-model-picker] purpose=provider-icons stage=${stage} code=unavailable`)
      }
    } catch { /* Diagnostics must not change the route response. */ }
    return Response.json([], { status: 503, headers: NO_STORE_HEADERS })
  }
}

function configuredIcons(providers, namespaces) {
  const result = []
  for (let i = 0; i < providers.length; i += 1) {
    const { provider, settingsNs, settingsPath } = providers[i]
    let profile = namespaces.get(settingsNs)
    for (let j = 0; j < settingsPath.length && profile !== undefined; j += 1) {
      profile = getOwn(profile, settingsPath[j])
    }
    const icon = endpointIcon(getOwn(profile, 'baseURL'))
    if (icon !== undefined) result.push([provider, icon])
  }
  return result
}

export function apply(ctx) {
  // Exact Connection routes are authenticated and owner-only. Never return
  // raw URLs, headers, settings descriptors or underlying error details.
  ctx.inject(['connection', 'llm', 'settings'], child => {
    child.effect(() => child.connection.fetch.register({
      path: '/api/dsh-t3-model-picker/provider-icons',
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) { return providerIconResponse(child, request) },
    }), 't3-model-picker: provider icon metadata')
  })
}
