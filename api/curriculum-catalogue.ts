import { getFirebaseAdminAuth } from '../server/firebaseAdmin.js'

const CLASS_OPTIONS = ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3']
const CLASS_PATH: Record<string, string> = {
  JSS1: 'jss_1', JSS2: 'jss_2', JSS3: 'jss_3',
  SS1: 'sss_1', SS2: 'sss_2', SS3: 'sss_3',
}

function safeNerdcLink(value: string, base: string): string | null {
  try {
    const url = new URL(value, base)
    const host = url.hostname.toLowerCase()
    if (url.protocol !== 'https:' || ![
      'nerdc.gov.ng', 'www.nerdc.gov.ng',
      'lmis.nerdcportals.com.ng',
      'nerdc.org.ng', 'www.nerdc.org.ng',
    ].includes(host)) return null
    return url.toString()
  } catch {
    return null
  }
}

function extractLinks(html: string, pageUrl: string, basePath: string) {
  const links: Array<{ subject: string; title: string; url: string }> = []
  const pattern = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  let match: RegExpExecArray | null
  while ((match = pattern.exec(html)) !== null && links.length < 120) {
    const href = match[1].replace(/&amp;/g, '&')
    const title = match[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
    const safe = safeNerdcLink(href, pageUrl)
    if (!safe) continue
    const parsed = new URL(safe)
    const file = parsed.searchParams.get('file')
    let pdfUrl = safe
    if (file && /^[a-z0-9_-]+\.pdf$/i.test(file)) {
      pdfUrl = 'https://lmis.nerdcportals.com.ng/' + basePath + '/necurrdc/' + file
    } else if (!/\.pdf(?:$|[?#])/i.test(parsed.pathname + parsed.search)) {
      continue
    }
    if (!title) continue
    if (!links.some((item) => item.url === pdfUrl)) {
      links.push({ subject: title, title: title + ' curriculum', url: pdfUrl })
    }
  }
  return links
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  }
  const match = typeof req.headers?.authorization === 'string'
    ? req.headers.authorization.match(/^Bearer\s+(.+)$/i) : null
  if (!match?.[1]) return res.status(401).json({ ok: false, error: 'Administrator sign-in is required.' })
  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1], true)
    if (decoded.admin !== true) return res.status(403).json({ ok: false, error: 'Administrator access is required.' })
  } catch {
    return res.status(401).json({ ok: false, error: 'Your session is invalid or has expired.' })
  }

  const className = String(req.body?.className || '')
  if (!CLASS_OPTIONS.includes(className)) return res.status(400).json({ ok: false, error: 'Choose a valid secondary-school class.' })

  const basePath = CLASS_PATH[className]
  const basic = className.startsWith('JSS')
  const directoryUrl = basic
    ? 'https://nerdc.gov.ng/content_manager/new_curriculum_home.html'
    : 'https://nerdc.gov.ng/content_manager/new_senior_curriculum_home.html'
  const classUrl = 'https://lmis.nerdcportals.com.ng/' + basePath
  let resolvedClassUrl = classUrl

  try {
    const indexResponse = await fetch(directoryUrl, {
      headers: { Accept: 'text/html', 'User-Agent': 'LessonNest/1.0 (NERDC curriculum discovery)' },
      signal: AbortSignal.timeout(12000),
    })
    if (indexResponse.ok) {
      const indexHtml = await indexResponse.text()
      const label = basic
        ? 'Junior Secondary School ' + className.slice(3) + ' Curriculum'
        : 'Senior Secondary School ' + className.slice(2) + ' Curriculum'
      const linkPattern = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
      let link: RegExpExecArray | null
      while ((link = linkPattern.exec(indexHtml)) !== null) {
        const text = link[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        if (text.toLowerCase().includes(label.toLowerCase())) {
          const safe = safeNerdcLink(link[1], directoryUrl)
          if (safe) resolvedClassUrl = safe
          break
        }
      }
    }
  } catch {
    // Continue with the class-level official portal URL.
  }

  try {
    const response = await fetch(resolvedClassUrl, {
      headers: { Accept: 'text/html', 'User-Agent': 'LessonNest/1.0 (NERDC curriculum discovery)' },
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error('The NERDC class catalogue returned HTTP ' + response.status + '.')
    const finalUrl = response.url || resolvedClassUrl
    if (!safeNerdcLink(finalUrl, resolvedClassUrl)) throw new Error('The curriculum catalogue redirected outside NERDC.')
    const html = await response.text()
    const documents = extractLinks(html, finalUrl, basePath)
    return res.status(200).json({
      ok: true,
      className,
      source: 'Nigerian Educational Research and Development Council (NERDC)',
      curriculumVersion: basic ? 'September 2025 revised Basic Education Curriculum' : 'October 2025 revised Senior Secondary Education Curriculum',
      directoryUrl,
      classUrl: finalUrl,
      documents,
      notice: documents.length
        ? 'These are curriculum documents linked from the official NERDC class catalogue. Confirm the subject and class printed on the PDF before importing.'
        : 'The official NERDC portal did not expose its subject PDF links to the automated catalogue reader. Open the official class catalogue, choose your subject, and paste the PDF file address into the import field below.',
    })
  } catch (error) {
    return res.status(200).json({
      ok: true,
      className,
      source: 'Nigerian Educational Research and Development Council (NERDC)',
      curriculumVersion: basic ? 'September 2025 revised Basic Education Curriculum' : 'October 2025 revised Senior Secondary Education Curriculum',
      directoryUrl,
      classUrl,
      documents: [],
      notice: error instanceof Error
        ? error.message + ' You can still open the official NERDC catalogue and paste a direct PDF link.'
        : 'The catalogue could not be read automatically. Open the official NERDC catalogue and paste a direct PDF link.',
    })
  }
}
