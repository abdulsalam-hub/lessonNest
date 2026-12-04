import { getFirebaseAdminAuth } from '../server/firebaseAdmin.js'

const LICENSES: Record<string, { name: string; code: string; url: string; terms: string }> = {
  Attribution: {
    name: 'Creative Commons Attribution (version not stated by catalogue)',
    code: 'CC BY',
    url: 'https://creativecommons.org/cc-licenses/',
    terms: 'Commercial redistribution and adaptation are permitted with attribution. Check the publisher notice for the exact licence version and any third-party exclusions.',
  },
  'Attribution-ShareAlike': {
    name: 'Creative Commons Attribution-ShareAlike (version not stated by catalogue)',
    code: 'CC BY-SA',
    url: 'https://creativecommons.org/cc-licenses/',
    terms: 'Commercial redistribution and adaptation are permitted with attribution. Adaptations must use the same or a compatible licence. Check the publisher notice for the exact version and any third-party exclusions.',
  },
  'No Rights Reserved': {
    name: 'CC0 / No Rights Reserved (catalogue label)',
    code: 'CC0',
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    terms: 'The catalogue marks this work as No Rights Reserved. Retain the bibliographic attribution and verify the source notice.',
  },
}

function extractRows(payload: any): any[] {
  if (Array.isArray(payload)) return payload
  if (Array.isArray(payload?.data)) return payload.data
  if (Array.isArray(payload?.data?.data)) return payload.data.data
  if (Array.isArray(payload?.textbooks)) return payload.textbooks
  if (payload?.data && typeof payload.data === 'object') return [payload.data]
  return []
}

function contributorNames(contributors: any[]): string[] {
  return (contributors || [])
    .filter((entry) => !entry.contribution || /author|editor/i.test(String(entry.contribution)))
    .map((entry) => {
      const corporate = String(entry.title || '').trim()
      const name = [entry.first_name, entry.middle_name, entry.last_name].filter(Boolean).join(' ').trim()
      return corporate || name
    })
    .filter(Boolean)
    .filter((name, index, rows) => rows.indexOf(name) === index)
    .slice(0, 12)
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  }

  const authorization = req.headers?.authorization
  const match = typeof authorization === 'string'
    ? authorization.match(/^Bearer\s+(.+)$/i)
    : null

  if (!match?.[1]) {
    return res.status(401).json({ ok: false, error: 'Administrator sign-in is required.' })
  }

  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1], true)
    if (decoded.admin !== true) {
      return res.status(403).json({ ok: false, error: 'Administrator access is required.' })
    }
  } catch {
    return res.status(401).json({ ok: false, error: 'Your session is invalid or has expired.' })
  }

  const searchText = typeof req.body?.query === 'string' ? req.body.query.trim() : ''
  if (searchText.length < 2 || searchText.length > 120) {
    return res.status(400).json({ ok: false, error: 'Enter a search phrase between 2 and 120 characters.' })
  }

  const url = new URL('https://open.umn.edu/opentextbooks/textbooks.json')
  url.searchParams.set('q', searchText)
  url.searchParams.set('term', searchText)
  url.searchParams.set('language', 'eng')
  url.searchParams.set('page', '1')
  url.searchParams.append('licenses[]', 'Attribution')
  url.searchParams.append('licenses[]', 'Attribution-ShareAlike')
  url.searchParams.append('licenses[]', 'No Rights Reserved')
  url.searchParams.append('formats[]', 'PDF')

  let payload: any
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'LessonNest/1.0 (OER discovery; https://lessonnest.vercel.app)' },
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) {
      return res.status(502).json({ ok: false, error: 'Open Textbook Library search is temporarily unavailable (' + response.status + ').' })
    }
    payload = await response.json()
  } catch {
    return res.status(502).json({ ok: false, error: 'Could not reach the Open Textbook Library catalogue. Please try again.' })
  }

  const rows = extractRows(payload)
  const results = rows
    .filter((book) => Number.isInteger(Number(book.id)) && LICENSES[String(book.license)])
    .map((book) => {
      const pdf = (book.formats || []).find((item: any) =>
        String(item.format || item.name || item.title || '').toLowerCase().includes('pdf'),
      )
      const publisher = (book.publishers || []).find((item: any) => typeof item?.url === 'string' && item.url.trim())
        || (book.publishers || [])[0] || {}
      const directPdfUrl = [pdf?.url, pdf?.download_url, pdf?.href]
        .find((value) => typeof value === 'string' && value.trim())
      const publisherUrl = directPdfUrl || publisher.url
      if (!publisherUrl) return null

      let safePublisherUrl = ''
      try {
        const parsed = new URL(publisherUrl)
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
        safePublisherUrl = parsed.toString()
      } catch {
        return null
      }

      const license = LICENSES[String(book.license)]
      const subjects = (book.subjects || []).map((item: any) => item.name).filter(Boolean).slice(0, 10)
      const authors = contributorNames(book.contributors || [])
      const textbookId = Number(book.id)
      return {
        id: 'otl-' + textbookId,
        textbookId,
        provider: 'Open Textbook Library',
        title: String(book.title || 'Untitled open textbook'),
        authors,
        description: String(book.description || '').slice(0, 1100),
        publishedDate: book.copyright_year ? String(book.copyright_year) : '',
        publisherName: String(publisher.name || ''),
        sourceUrl: 'https://open.umn.edu/opentextbooks/textbooks/' + textbookId,
        previewUrl: safePublisherUrl,
        publisherUrl: safePublisherUrl,
        licenseCode: license.code,
        licenseName: license.name,
        licenseCatalogLabel: String(book.license),
        licenseUrl: license.url,
        licenseTerms: license.terms,
        licenseVersionKnown: false,
        subjects,
        hasPdfFormat: Boolean(pdf),
        hasDirectPdfLink: Boolean(directPdfUrl),
        importEligible: Boolean(pdf && publisherUrl),
        requiresAdminRightsReview: true,
        requiresCurriculumReview: true,
        distributionPolicy: 'free_open',
      }
    })
    .filter(Boolean)
    .slice(0, 12)

  return res.status(200).json({
    ok: true,
    query: searchText,
    source: 'Open Textbook Library',
    results,
    notice: 'Only catalogue entries labelled CC BY, CC BY-SA or CC0 with a PDF format record are shown. The catalogue does not state the exact licence version or clear every third-party element; the imported file will remain a draft until you inspect the publisher notice, confirm attribution, and check Nigerian curriculum suitability. Open-licensed files must remain free to access and cannot be placed behind a paid download restriction.',
  })
}
