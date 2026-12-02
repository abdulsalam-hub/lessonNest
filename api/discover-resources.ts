import { getFirebaseAdminAuth } from '../server/firebaseAdmin.js'

type DiscoveryResult = {
  id: string
  provider: 'Google Books' | 'Open Library'
  title: string
  authors: string[]
  description: string
  publishedDate: string
  sourceUrl: string
  previewUrl: string
  coverUrl: string
  subjects: string[]
  accessLabel: string
  rightsStatus: 'unverified'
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
  if (searchText.length < 3 || searchText.length > 140) {
    return res.status(400).json({ ok: false, error: 'Enter a search phrase between 3 and 140 characters.' })
  }

  const googleUrl = new URL('https://www.googleapis.com/books/v1/volumes')
  googleUrl.searchParams.set('q', searchText)
  googleUrl.searchParams.set('filter', 'free-ebooks')
  googleUrl.searchParams.set('printType', 'books')
  googleUrl.searchParams.set('maxResults', '10')
  googleUrl.searchParams.set('langRestrict', 'en')

  const libraryUrl = new URL('https://openlibrary.org/search.json')
  libraryUrl.searchParams.set('q', searchText)
  libraryUrl.searchParams.set('limit', '10')
  libraryUrl.searchParams.set('fields', 'key,title,author_name,first_publish_year,edition_count,subject,cover_i')

  const [googleResponse, libraryResponse] = await Promise.allSettled([
    fetch(googleUrl, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) }),
    fetch(libraryUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'LessonNest/1.0 (educational resource discovery)' },
      signal: AbortSignal.timeout(12000),
    }),
  ])

  const results: DiscoveryResult[] = []
  const sourceStatus = { googleBooks: 'unavailable', openLibrary: 'unavailable' }

  if (googleResponse.status === 'fulfilled' && googleResponse.value.ok) {
    const payload = await googleResponse.value.json() as {
      items?: Array<{
        id?: string
        volumeInfo?: {
          title?: string
          authors?: string[]
          description?: string
          publishedDate?: string
          infoLink?: string
          previewLink?: string
          categories?: string[]
          imageLinks?: { thumbnail?: string }
        }
        accessInfo?: { viewability?: string; webReaderLink?: string }
      }>
    }
    sourceStatus.googleBooks = 'available'
    for (const item of payload.items || []) {
      const info = item.volumeInfo || {}
      const sourceUrl = info.infoLink || (item.id ? 'https://books.google.com/books?id=' + encodeURIComponent(item.id) : '')
      if (!info.title || !sourceUrl) continue
      results.push({
        id: 'google-' + (item.id || results.length),
        provider: 'Google Books',
        title: info.title,
        authors: info.authors || [],
        description: (info.description || '').slice(0, 900),
        publishedDate: info.publishedDate || '',
        sourceUrl,
        previewUrl: item.accessInfo?.webReaderLink || info.previewLink || sourceUrl,
        coverUrl: (info.imageLinks?.thumbnail || '').replace(/^http:/, 'https:'),
        subjects: info.categories || [],
        accessLabel: item.accessInfo?.viewability === 'ALL_PAGES' ? 'Full view on Google Books' : 'Free e-book listing; access varies',
        rightsStatus: 'unverified',
      })
    }
  }

  if (libraryResponse.status === 'fulfilled' && libraryResponse.value.ok) {
    const payload = await libraryResponse.value.json() as {
      docs?: Array<{
        key?: string
        title?: string
        author_name?: string[]
        first_publish_year?: number
        edition_count?: number
        subject?: string[]
        cover_i?: number
      }>
    }
    sourceStatus.openLibrary = 'available'
    for (const item of payload.docs || []) {
      if (!item.title || !item.key?.startsWith('/works/')) continue
      const sourceUrl = 'https://openlibrary.org' + item.key
      results.push({
        id: 'openlibrary-' + item.key.replace(/[^a-zA-Z0-9]/g, '-'),
        provider: 'Open Library',
        title: item.title,
        authors: item.author_name || [],
        description: item.edition_count ? String(item.edition_count) + ' catalogued edition(s). Open the library record to check reading or lending availability.' : 'Open the library record to check reading or lending availability.',
        publishedDate: item.first_publish_year ? String(item.first_publish_year) : '',
        sourceUrl,
        previewUrl: sourceUrl,
        coverUrl: item.cover_i ? 'https://covers.openlibrary.org/b/id/' + item.cover_i + '-M.jpg' : '',
        subjects: (item.subject || []).slice(0, 8),
        accessLabel: 'Library catalogue record; reading availability varies',
        rightsStatus: 'unverified',
      })
    }
  }

  if (sourceStatus.googleBooks === 'unavailable' && sourceStatus.openLibrary === 'unavailable') {
    return res.status(502).json({ ok: false, error: 'The external book catalogues are temporarily unavailable. Try again later.' })
  }

  results.sort((a, b) => a.title.localeCompare(b.title))
  return res.status(200).json({
    ok: true,
    query: searchText,
    results: results.slice(0, 18),
    sourceStatus,
    notice: 'Search results are discovery references only. Free-to-view does not mean free to copy, re-upload, adapt or sell. Check the licence and source terms before using any content in LessonNest.',
  })
}
