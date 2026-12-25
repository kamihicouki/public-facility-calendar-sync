import { detectAjisaiScreen } from './assist-core.mjs'

const PII_FIELD_PATTERN = /password|passwd|pass|riyoshacode|riyoshaname|riyoshaid|riyoshanum|nameofriyosha|txtriyosha|code|user|member|tel|phone|mail|address|account/i
const MAX_ACTIONS = 120
const MAX_TABLES = 40
const MAX_HEADINGS = 30
const MAX_TEXT_SAMPLE = 1200
const MAX_SKELETON_CHARS = 6000
const MAX_SKELETON_DEPTH = 8
const MAX_VALUE_CHARS = 80

const queryAll = (root, selector) => Array.from(root?.querySelectorAll?.(selector) || [])
const textOf = node => String(node?.innerText ?? node?.textContent ?? '').replace(/\s+/g, ' ').trim()

export function maskSensitiveText(text, maskPii = true) {
  const input = String(text ?? '')
  if (!maskPii || !input) return input
  return input
    .replace(/((?:利用者名|利用者番号|利用者コード|パスワード|電話番号|携帯|メールアドレス?|メール)\s*[：:]\s*)([^\r\n\t|／,、]+)/gu, '$1***')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '***@***')
    .replace(/\b0\d{1,4}[-\s]?\d{1,4}[-\s]?\d{3,4}\b/g, '***-****-****')
}

function maskOnclick(onclick, maskPii) {
  const raw = String(onclick ?? '').trim()
  if (!raw || !maskPii) return raw.slice(0, 240)
  return raw
    .replace(/(oneClickSubmit\s*\(\s*['"]selectedYoyakuUniqKey['"]\s*,\s*['"][^'"]*['"]\s*,\s*['"])([^'"]+)(['"])/gi, '$1***$3')
    .slice(0, 240)
}

function extractUrlInfo(url, maskPii) {
  if (!url) return { origin: '', pathname: '', searchKeys: [] }
  try {
    const parsed = new URL(url)
    const searchKeys = Array.from(parsed.searchParams.keys())
    return maskPii
      ? { origin: parsed.origin, pathname: parsed.pathname, searchKeys }
      : { origin: parsed.origin, pathname: parsed.pathname, searchKeys, search: parsed.search }
  } catch {
    return { origin: '', pathname: String(url).split('?')[0], searchKeys: [] }
  }
}

function basenameOfSrc(src) {
  const raw = String(src ?? '').trim()
  if (!raw) return ''
  return raw.split('?')[0].split('/').pop() || ''
}

function extractOnclickName(onclick) {
  const match = String(onclick ?? '').trim().match(/^([A-Za-z_$][\w$]*)\s*\(/)
  return match?.[1] || ''
}

function buildSkeleton(root) {
  if (!root) return ''
  const lines = []
  let size = 0
  const skipTags = new Set(['script', 'style', 'noscript', 'svg', 'path'])

  const walk = (node, depth) => {
    if (!node || depth > MAX_SKELETON_DEPTH || size >= MAX_SKELETON_CHARS) return
    const tag = String(node.tagName || '').toLowerCase()
    if (!tag || skipTags.has(tag)) return
    const id = node.id ? `#${node.id}` : ''
    const className = typeof node.className === 'string' && node.className.trim()
      ? '.' + node.className.trim().split(/\s+/).slice(0, 3).join('.')
      : ''
    const nameAttr = node.getAttribute?.('name') ? `[name="${node.getAttribute('name')}"]` : ''
    const summaryAttr = node.getAttribute?.('summary') ? `[summary="${node.getAttribute('summary').slice(0, 30)}"]` : ''
    const onclickName = extractOnclickName(node.getAttribute?.('onclick'))
    const onclickAttr = onclickName ? `[onclick=${onclickName}]` : ''
    const line = `${'  '.repeat(depth)}${tag}${id}${className}${nameAttr}${summaryAttr}${onclickAttr}`
    if (size + line.length + 1 > MAX_SKELETON_CHARS) {
      lines.push(`${'  '.repeat(depth)}...(truncated)`)
      size = MAX_SKELETON_CHARS
      return
    }
    lines.push(line)
    size += line.length + 1
    for (const child of Array.from(node.children || [])) {
      walk(child, depth + 1)
      if (size >= MAX_SKELETON_CHARS) return
    }
  }

  walk(root, 0)
  return lines.join('\n')
}

export function capturePageStructure(doc, url = '', { maskPii = true, includeSkeleton = true } = {}) {
  const effectiveUrl = String(url || doc?.URL || '')
  const screen = detectAjisaiScreen(doc, effectiveUrl)

  const forms = queryAll(doc, 'form').map(form => ({
    name: form.getAttribute?.('name') || '',
    id: form.id || '',
    action: form.getAttribute?.('action') || '',
    method: String(form.getAttribute?.('method') || 'GET').toUpperCase(),
    controls: queryAll(form, 'input, select, textarea, button').map(el => {
      const tag = String(el.tagName || '').toLowerCase()
      const type = String(el.getAttribute?.('type') || el.type || '').toLowerCase()
      const name = el.getAttribute?.('name') || el.name || ''
      const id = el.id || ''
      const isPassword = type === 'password'
      const isSensitive = isPassword || (maskPii && (PII_FIELD_PATTERN.test(name) || PII_FIELD_PATTERN.test(id)))
      const rawValue = String(el.value ?? el.getAttribute?.('value') ?? '')
      const value = isPassword ? '***' : (isSensitive && rawValue ? '***' : rawValue.slice(0, MAX_VALUE_CHARS))
      return {
        tag,
        type,
        name,
        id,
        title: el.getAttribute?.('title') || '',
        value,
        optionsCount: tag === 'select' ? (el.options?.length ?? queryAll(el, 'option').length) : undefined
      }
    })
  }))

  const actions = queryAll(doc, 'a, button, input[type="button"], input[type="submit"], input[type="image"]')
    .slice(0, MAX_ACTIONS)
    .map(el => {
      const tag = String(el.tagName || '').toLowerCase()
      const img = tag === 'a' ? el.querySelector?.('img') : null
      const alt = el.getAttribute?.('alt') || img?.getAttribute?.('alt') || ''
      const src = el.getAttribute?.('src') || img?.getAttribute?.('src') || ''
      return {
        tag,
        id: el.id || '',
        className: typeof el.className === 'string' ? el.className.trim() : '',
        text: maskSensitiveText(textOf(el), maskPii).slice(0, 80),
        alt: maskSensitiveText(alt, maskPii).slice(0, 80),
        srcFile: basenameOfSrc(src),
        onclick: maskOnclick(el.getAttribute?.('onclick'), maskPii)
      }
    })

  const tables = queryAll(doc, 'table').slice(0, MAX_TABLES).map(table => {
    const classSet = new Set()
    for (const node of queryAll(table, '[class]')) {
      if (typeof node.className === 'string') {
        for (const cls of node.className.trim().split(/\s+/)) {
          if (cls) classSet.add(cls)
          if (classSet.size >= 12) break
        }
      }
      if (classSet.size >= 12) break
    }
    return {
      summary: table.getAttribute?.('summary') || '',
      id: table.id || '',
      className: typeof table.className === 'string' ? table.className.trim() : '',
      rowCount: queryAll(table, 'tr').length,
      headers: queryAll(table, 'th').slice(0, 12).map(th => maskSensitiveText(textOf(th), maskPii).slice(0, 40)),
      notableClasses: [...classSet]
    }
  })

  const popups = {
    popupOk: Boolean(doc?.querySelector?.('#popup_ok')),
    dialog: queryAll(doc, 'dialog').length,
    popupLike: queryAll(doc, '[id*="popup"], [class*="popup"], [id*="modal"], [class*="modal"]').length
  }

  const headings = queryAll(doc, 'h1, h2, h3, h4, .kaikan_title, .shisetu_name')
    .slice(0, MAX_HEADINGS)
    .map(el => ({
      tag: String(el.tagName || '').toLowerCase(),
      className: typeof el.className === 'string' ? el.className.trim() : '',
      text: maskSensitiveText(textOf(el), maskPii).slice(0, 100)
    }))

  const textSample = maskSensitiveText(textOf(doc?.body), maskPii).slice(0, MAX_TEXT_SAMPLE)

  return {
    capturedAt: new Date().toISOString(),
    screen,
    url: extractUrlInfo(effectiveUrl, maskPii),
    title: maskSensitiveText(doc?.title || '', maskPii).slice(0, 120),
    charset: doc?.characterSet || '',
    masked: Boolean(maskPii),
    forms,
    actions,
    tables,
    popups,
    headings,
    textSample,
    ...(includeSkeleton ? { skeleton: buildSkeleton(doc?.body) } : {})
  }
}

export function appendCapture(captures, snapshot, maxItems = 30) {
  const list = Array.isArray(captures) ? captures : []
  if (!snapshot) return list.slice(0, maxItems)
  return [snapshot, ...list].slice(0, Math.max(1, maxItems))
}
