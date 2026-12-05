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

function endpointIcon(baseURL) {
  if (typeof baseURL !== 'string') return undefined
  let url
  try { url = new URL(baseURL) } catch { return undefined }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  const host = url.hostname.replace(/\.$/u, '')
  for (const [domain, icon] of CLOUD_DOMAINS) {
    if (host === domain || host.endsWith(`.${domain}`)) return icon
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]'
    || /^127\.\d+\.\d+\.\d+$/u.test(host)) return 'local-inference'
}

function getOwn(value, key) {
  return value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined
}

function configuredIcons({ llm, settings }) {
  const active = new Set(llm.listProviders().map(entry => entry.id))
  const providers = llm.listConfigurableProviders().filter(entry => active.has(entry.provider))
  if (providers.length === 0) return []
  const namespaces = new Map(settings.describe({ redactSecrets: true }).map(entry => [entry.ns, entry.value]))
  return providers.flatMap(({ provider, settingsNs, settingsPath }) => {
    const profile = settingsPath.reduce(getOwn, namespaces.get(settingsNs))
    const icon = endpointIcon(getOwn(profile, 'baseURL'))
    return icon === undefined ? [] : [[provider, icon]]
  })
}

export function apply(ctx) {
  // Exact Connection routes are authenticated and owner-only. Never return
  // raw URLs, headers, settings descriptors or underlying error details.
  ctx.inject(['connection', 'llm', 'settings'], child => {
    child.effect(() => child.connection.fetch.register({
      path: '/api/dsh-t3-model-picker/provider-icons',
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch() {
        const headers = { 'cache-control': 'no-store' }
        try { return Response.json(configuredIcons(child), { headers }) }
        catch { return Response.json([], { status: 503, headers }) }
      },
    }), 't3-model-picker: provider icon metadata')
  })
}
