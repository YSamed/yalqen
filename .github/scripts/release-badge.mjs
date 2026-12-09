import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const repo = process.env.GITHUB_REPOSITORY ?? 'YSamed/yalqen'
const outDir = process.argv[2] ?? 'badges'

const palette = {
  light: { strong: '#0f1c1f', muted: '#6a7274' },
  dark: { strong: '#ffffff', muted: '#a2a7a8' },
}

const fontSize = 14
const height = 24
const fontFamily = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

const regularWidths = {
  ' ': 278, ',': 278, '.': 278, a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222,
  k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500,
  y: 500, z: 500,
}
const boldWidths = { ',': 278, '.': 278, v: 556 }

function textWidth(text, bold) {
  const table = bold ? boldWidths : regularWidths
  let units = 0
  for (const char of text) units += table[char] ?? (/\d/.test(char) ? 556 : 600)
  return Math.ceil((units / 1000) * fontSize * (bold ? 1.04 : 1))
}

function releasedAgo(publishedAt, now) {
  const days = Math.max(0, Math.floor((now - Date.parse(publishedAt)) / 86_400_000))
  if (days === 0) return 'released today'
  if (days === 1) return 'released yesterday'
  if (days < 14) return `released ${days} days ago`
  if (days < 60) return `released ${Math.floor(days / 7)} weeks ago`
  return `released ${Math.floor(days / 30)} months ago`
}

const escapeXml = (text) => text.replace(/[<>&'"]/g, (char) => `&#${char.charCodeAt(0)};`)

function renderBadge(stats, theme) {
  const colors = palette[theme]
  const baseline = height / 2 + fontSize * 0.35
  let x = 1
  let body = `<circle cx="${x + 3.5}" cy="${height / 2}" r="3.5" fill="#2fb344"/>`
  x += 7

  const segments = stats.flatMap(({ title, subtitle }, index) => [
    ...(index > 0 ? [{ text: '·', bold: false, gap: 10 }] : []),
    { text: title, bold: true, gap: index > 0 ? 10 : 8 },
    { text: subtitle, bold: false, gap: 6 },
  ])
  for (const { text, bold, gap } of segments) {
    x += gap
    const width = textWidth(text, bold)
    const weight = bold ? ' font-weight="650"' : ''
    body += `<text x="${x}" y="${baseline}" fill="${bold ? colors.strong : colors.muted}"${weight} textLength="${width}" lengthAdjust="spacing">${escapeXml(text)}</text>`
    x += width
  }

  const width = x + 1
  const label = escapeXml(stats.map(({ title, subtitle }) => `${title} ${subtitle}`).join(', '))
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}"><title>${label}</title><g font-family="${fontFamily}" font-size="${fontSize}">${body}</g></svg>\n`
}

async function stableReleases() {
  const releases = []
  for (let page = 1; ; page++) {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        ...(process.env.GITHUB_TOKEN && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
      },
    })
    if (!response.ok) throw new Error(`GitHub API responded ${response.status}`)
    const batch = await response.json()
    releases.push(...batch.filter((release) => !release.draft && !release.prerelease))
    if (batch.length < 100) return releases
  }
}

const isDmg = (asset) => asset.name.endsWith('.dmg')
const isInstaller = (asset) => isDmg(asset) || asset.name.endsWith('.exe')
const releases = await stableReleases()
const latest = releases
  .filter((release) => release.assets.some(isDmg))
  .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0]
if (!latest) throw new Error('no published release has a .dmg asset')
const downloads = releases.flatMap((release) => release.assets).filter(isInstaller).reduce((sum, asset) => sum + asset.download_count, 0)

async function uniqueDownloads() {
  try {
    const response = await fetch('https://yalqen.com/api/downloads', { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return null
    const { uniqueDownloads: count } = await response.json()
    return Number.isSafeInteger(count) && count >= 0 ? count : null
  } catch {
    return null
  }
}
const unique = await uniqueDownloads()
const historicalDownloads = 103
const displayedDownloads = unique === null ? downloads : historicalDownloads + unique

const stats = [
  { title: latest.tag_name, subtitle: releasedAgo(latest.published_at, Date.now()) },
  { title: displayedDownloads.toLocaleString('en-US'), subtitle: 'downloads' },
]
mkdirSync(outDir, { recursive: true })
for (const theme of ['light', 'dark']) writeFileSync(join(outDir, `release-${theme}.svg`), renderBadge(stats, theme))
console.log(`${latest.tag_name}, ${downloads} GitHub DMG and EXE downloads, ${unique ?? 'no'} unique downloads, ${displayedDownloads} displayed downloads (historical baseline: ${historicalDownloads})`)
