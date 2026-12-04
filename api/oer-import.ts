import { createHash, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { FieldValue } from 'firebase-admin/firestore'
import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../server/firebaseAdmin.js'
import { extractPdfStructure } from '../server/pdfText.js'

export const config = { maxDuration: 60 }

const MAX_PDF_BYTES = 20 * 1024 * 1024
const ALLOWED_LICENSES = new Set(['Attribution', 'Attribution-ShareAlike', 'No Rights Reserved'])
const LICENSE_DETAILS: Record<string, { code: string; name: string; url: string; terms: string }> = {
  Attribution: {
    code: 'CC BY',
    name: 'Creative Commons Attribution (exact version to confirm)',
    url: 'https://creativecommons.org/cc-licenses/',
    terms: 'Commercial redistribution and adaptation are permitted with attribution. Confirm the exact licence version and third-party exclusions on the publisher page and inside the PDF.',
  },
  'Attribution-ShareAlike': {
    code: 'CC BY-SA',
    name: 'Creative Commons Attribution-ShareAlike (exact version to confirm)',
    url: 'https://creativecommons.org/cc-licenses/',
    terms: 'Commercial redistribution and adaptation are permitted with attribution. Adaptations must use the same or a compatible licence. Confirm the exact version and third-party exclusions on the publisher page and inside the PDF.',
  },
  'No Rights Reserved': {
    code: 'CC0',
    name: 'CC0 / No Rights Reserved (catalogue label)',
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    terms: 'The Open Textbook Library marks this work as No Rights Reserved. Keep bibliographic attribution and inspect the source notice for excluded third-party material.',
  },
}

function getBookRecord(payload: any): any {
  const candidates = [
    payload?.data?.textbook,
    payload?.textbook,
    payload?.book,
    Array.isArray(payload?.data) ? payload.data[0] : null,
    payload?.data && !Array.isArray(payload.data) && typeof payload.data === 'object' ? payload.data : null,
    payload,
  ].filter((item) => item && typeof item === 'object')

  return candidates.find((item) => Array.isArray(item.formats)) || candidates[0] || payload
}

function isSafePublisherUrl(value: string): URL {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('The publisher supplied a URL that is not safe for automated retrieval.')
  }
  const host = url.hostname.toLowerCase()
  if (
    isIP(host) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('The publisher URL is not a public web address.')
  }
  const trustedPublisherDomain =
    host === 'open.umn.edu' ||
    host.endsWith('.umn.edu') ||
    host.endsWith('.edu') ||
    host.endsWith('.org') ||
    host.endsWith('.community') ||
    host === 'pressbooks.pub' ||
    host.endsWith('.pressbooks.pub')

  if (!trustedPublisherDomain) {
    throw new Error('This publisher domain is not on the importer allowlist. Open the source manually and add it to the review queue instead.')
  }
  return url
}

function sameOriginUrl(value: string, publisherOrigin: string): URL {
  const url = new URL(value, publisherOrigin)
  if (url.protocol !== 'https:' || url.origin !== publisherOrigin || url.username || url.password) {
    throw new Error('The PDF link leaves the publisher website and was blocked for safety.')
  }
  return url
}

async function readPdf(url: URL, publisherOrigin: string): Promise<{ bytes: Uint8Array; resolvedUrl: string }> {
  let current = url
  for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
    if (current.origin !== publisherOrigin || current.protocol !== 'https:') {
      throw new Error('A cross-site redirect was blocked during the file download.')
    }

    const response = await fetch(current, {
      redirect: 'manual',
      headers: {
        Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.1',
        'User-Agent': 'LessonNest/1.0 (licensed OER import; https://lessonnest.vercel.app)',
      },
      signal: AbortSignal.timeout(25000),
    })

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location || redirectCount === 5) {
        throw new Error('The publisher PDF redirect could not be completed.')
      }
      current = sameOriginUrl(location, publisherOrigin)
      continue
    }

    if (!response.ok || !response.body) {
      throw new Error('The publisher did not return a downloadable PDF (HTTP ' + response.status + ').')
    }

    const contentLength = Number(response.headers.get('content-length') || 0)
    if (contentLength > MAX_PDF_BYTES) {
      throw new Error('This PDF is larger than the 20 MB automatic-import limit.')
    }

    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_PDF_BYTES) {
        await reader.cancel()
        throw new Error('This PDF is larger than the 20 MB automatic-import limit.')
      }
      chunks.push(value)
    }

    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }

    if (bytes.byteLength < 8 || Buffer.from(bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
      throw new Error('The publisher link did not return a valid PDF file.')
    }

    return { bytes, resolvedUrl: current.toString() }
  }
  throw new Error('The publisher redirect limit was exceeded.')
}

function pressbooksDownloadUrl(publisherUrl: URL): URL {
  const candidate = new URL(publisherUrl.toString())
  let pathname = candidate.pathname
  if (!pathname.endsWith('/')) pathname += '/'
  candidate.pathname = pathname + 'open/download'
  candidate.search = '?type=pdf'
  candidate.hash = ''
  return candidate
}

async function findPdfUrlOnPublisherPage(publisherUrl: URL): Promise<URL[]> {
  const response = await fetch(publisherUrl, {
    redirect: 'manual',
    headers: {
      Accept: 'text/html',
      'User-Agent': 'LessonNest/1.0 (licensed OER import; https://lessonnest.vercel.app)',
    },
    signal: AbortSignal.timeout(12000),
  })

  // Do not follow redirects while parsing a publisher page. File downloads above
  // have their own same-origin redirect guard.
  if (!response.ok || !response.body || [301, 302, 303, 307, 308].includes(response.status)) return []
  const declaredLength = Number(response.headers.get('content-length') || 0)
  if (declaredLength > 2 * 1024 * 1024) return []
  const reader = response.body.getReader()
  const pageChunks: Uint8Array[] = []
  let pageBytes = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    pageBytes += value.byteLength
    if (pageBytes > 2 * 1024 * 1024) {
      await reader.cancel()
      return []
    }
    pageChunks.push(value)
  }
  const pageBuffer = new Uint8Array(pageBytes)
  let pageOffset = 0
  for (const chunk of pageChunks) {
    pageBuffer.set(chunk, pageOffset)
    pageOffset += chunk.byteLength
  }
  const html = new TextDecoder().decode(pageBuffer)
  const anchorPattern = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  const found: URL[] = []
  let match: RegExpExecArray | null

  while ((match = anchorPattern.exec(html)) !== null && found.length < 12) {
    const href = match[1]
    const label = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    if (!/\.pdf(?:$|[?#])|open\/download|download/i.test(href + ' ' + label)) continue
    try {
      const candidate = sameOriginUrl(href, publisherUrl.origin)
      if (!found.some((item) => item.toString() === candidate.toString())) found.push(candidate)
    } catch {
      // Ignore links outside the publisher's own origin.
    }
  }
  return found
}

async function resolvePublisherPdf(publisherUrl: URL): Promise<{ bytes: Uint8Array; resolvedUrl: string }> {
  const candidates: URL[] = []
  if (/\.pdf(?:$|[?#])/i.test(publisherUrl.pathname + publisherUrl.search)) candidates.push(publisherUrl)
  else candidates.push(pressbooksDownloadUrl(publisherUrl))

  for (const candidate of candidates) {
    try {
      return await readPdf(candidate, publisherUrl.origin)
    } catch {
      // Try the publisher's page links below before returning a clear failure.
    }
  }

  const linkedPdfs = await findPdfUrlOnPublisherPage(publisherUrl)
  for (const candidate of linkedPdfs) {
    try {
      return await readPdf(candidate, publisherUrl.origin)
    } catch {
      // Continue to the next same-origin PDF candidate.
    }
  }

  throw new Error('A PDF download was not found on the publisher website. The source has not been imported; open the source manually and check its download options.')
}

function authorsFrom(record: any): string[] {
  return (record.contributors || [])
    .filter((entry: any) => !entry.contribution || /author|editor/i.test(String(entry.contribution)))
    .map((entry: any) => String(entry.title || [entry.first_name, entry.middle_name, entry.last_name].filter(Boolean).join(' ')).trim())
    .filter(Boolean)
    .filter((name: string, index: number, list: string[]) => list.indexOf(name) === index)
}

function signCloudinaryUpload(params: Record<string, string | number>, apiSecret: string): string {
  const base = Object.keys(params)
    .sort()
    .map((key) => key + '=' + params[key])
    .join('&')
  return createHash('sha1').update(base + apiSecret).digest('hex')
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

  let adminUid = ''
  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1], true)
    if (decoded.admin !== true) {
      return res.status(403).json({ ok: false, error: 'Administrator access is required.' })
    }
    adminUid = decoded.uid
  } catch {
    return res.status(401).json({ ok: false, error: 'Your session is invalid or has expired.' })
  }

  const textbookId = Number(req.body?.textbookId)
  const className = String(req.body?.className || '')
  const subject = String(req.body?.subject || '').trim()
  const term = String(req.body?.term || '')

  if (!Number.isInteger(textbookId) || textbookId <= 0) {
    return res.status(400).json({ ok: false, error: 'A valid Open Textbook Library book ID is required.' })
  }
  if (!['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3'].includes(className)) {
    return res.status(400).json({ ok: false, error: 'Choose a valid Nigerian secondary-school class.' })
  }
  if (!subject || subject.length > 80 || !['First Term', 'Second Term', 'Third Term'].includes(term)) {
    return res.status(400).json({ ok: false, error: 'Provide a valid subject and academic term.' })
  }

  const db = getFirebaseAdminDb()
  const duplicates = await db.collection('resources')
    .where('sourceId', '==', String(textbookId))
    .limit(10)
    .get()
  const existing = duplicates.docs.find((entry) => entry.data().sourceProvider === 'Open Textbook Library')
  if (existing) {
    return res.status(409).json({
      ok: false,
      error: 'This textbook has already been imported as a LessonNest draft.',
      resourceId: existing.id,
    })
  }

  let record: any
  try {
    const response = await fetch('https://open.umn.edu/opentextbooks/textbooks/' + textbookId + '.json', {
      headers: { Accept: 'application/json', 'User-Agent': 'LessonNest/1.0 (OER import; https://lessonnest.vercel.app)' },
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) {
      return res.status(502).json({ ok: false, error: 'Could not verify this book against the Open Textbook Library record.' })
    }
    record = getBookRecord(await response.json())
  } catch {
    return res.status(502).json({ ok: false, error: 'The Open Textbook Library record is temporarily unavailable.' })
  }

  const licenseLabel = String(record.license || '')
  if (!ALLOWED_LICENSES.has(licenseLabel)) {
    return res.status(403).json({
      ok: false,
      error: 'This textbook licence is not on the automatic-import allowlist. It has not been downloaded.',
    })
  }

  const license = LICENSE_DETAILS[licenseLabel]
  const formats = Array.isArray(record.formats) ? record.formats : []
  const pdfFormat = formats.find((item: any) =>
    String(item.format || item.name || item.title || '').toLowerCase().includes('pdf'),
  )
  if (!pdfFormat) {
    return res.status(422).json({ ok: false, error: 'The catalogue record does not list a PDF edition for this textbook.' })
  }

  const publisher = (record.publishers || []).find((item: any) => typeof item?.url === 'string' && item.url.trim())
    || (record.publishers || [])[0]
  const candidatePdfUrl = [
    pdfFormat.url,
    pdfFormat.download_url,
    pdfFormat.href,
    publisher?.url,
  ].find((value) => typeof value === 'string' && value.trim())

  if (!candidatePdfUrl) {
    return res.status(422).json({
      ok: false,
      error: 'The catalogue lists a PDF edition but supplies no download or publisher-page URL. Open the catalogue record and use its publisher link.',
    })
  }

  let publisherUrl: URL
  try {
    publisherUrl = isSafePublisherUrl(String(candidatePdfUrl))
  } catch (error) {
    return res.status(422).json({ ok: false, error: error instanceof Error ? error.message : 'The publisher URL could not be verified.' })
  }

  let downloaded: { bytes: Uint8Array; resolvedUrl: string }
  try {
    downloaded = await resolvePublisherPdf(publisherUrl)
  } catch (error) {
    return res.status(422).json({
      ok: false,
      error: error instanceof Error ? error.message : 'The publisher PDF could not be downloaded.',
    })
  }

  let pdfExtraction: Awaited<ReturnType<typeof extractPdfStructure>> | null = null
  let extractionError = ''
  try {
    pdfExtraction = await extractPdfStructure(downloaded.bytes, { maxPages: 240, maxLines: 18000 })
  } catch (error) {
    extractionError = error instanceof Error ? error.message.slice(0, 240) : 'PDF text extraction failed.'
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME
  const apiKey = process.env.CLOUDINARY_API_KEY
  const apiSecret = process.env.CLOUDINARY_API_SECRET
  if (!cloudName || !apiKey || !apiSecret) {
    return res.status(500).json({ ok: false, error: 'Secure file storage is not configured.' })
  }

  const timestamp = Math.floor(Date.now() / 1000)
  const folder = 'lessonnest/oer'
  const publicId = 'oer-' + textbookId + '-' + randomUUID() + '.pdf'
  const type = 'authenticated'
  const uploadParams = { folder, public_id: publicId, timestamp, type }
  const signature = signCloudinaryUpload(uploadParams, apiSecret)
  const uploadBody = new FormData()
  const fileName = String(record.title || 'open-textbook').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 90) + '.pdf'
  uploadBody.append('file', new Blob([downloaded.bytes], { type: 'application/pdf' }), fileName)
  uploadBody.append('api_key', apiKey)
  uploadBody.append('timestamp', String(timestamp))
  uploadBody.append('folder', folder)
  uploadBody.append('public_id', publicId)
  uploadBody.append('type', type)
  uploadBody.append('signature', signature)

  let cloudinaryResult: any
  try {
    const uploadResponse = await fetch('https://api.cloudinary.com/v1_1/' + cloudName + '/raw/upload', {
      method: 'POST',
      body: uploadBody,
      signal: AbortSignal.timeout(30000),
    })
    cloudinaryResult = await uploadResponse.json()
    if (!uploadResponse.ok || !cloudinaryResult.secure_url || !cloudinaryResult.public_id) {
      return res.status(502).json({
        ok: false,
        error: cloudinaryResult?.error?.message || 'Cloudinary could not store the imported PDF securely.',
      })
    }
  } catch {
    return res.status(502).json({ ok: false, error: 'The secure file-storage service is temporarily unavailable.' })
  }

  const authors = authorsFrom(record)
  const publisherName = String((record.publishers || [])[0]?.name || '')
  const sourceUrl = publisherUrl.toString()
  const catalogUrl = 'https://open.umn.edu/opentextbooks/textbooks/' + textbookId
  const title = String(record.title || 'Untitled open textbook')
  const year = record.copyright_year ? String(record.copyright_year) : ''
  const attributionText = [
    authors.length ? authors.join('; ') : 'Author not listed in the catalogue',
    title + (year ? ' (' + year + ')' : ''),
    publisherName,
    'Open Textbook Library catalogue licence: ' + licenseLabel,
    'Original source: ' + sourceUrl,
    'Catalogue record: ' + catalogUrl,
  ].filter(Boolean).join('. ') + '.'
  const subjects = (record.subjects || []).map((item: any) => String(item.name || '')).filter(Boolean).slice(0, 20)
  const sha256 = createHash('sha256').update(downloaded.bytes).digest('hex')

  const resourceRef = db.collection('resources').doc()
  await resourceRef.set({
    title,
    subject,
    className,
    term,
    curriculum: 'Supplementary open textbook — Nigerian curriculum alignment pending',
    state: '',
    kind: 'Supplementary open textbook',
    price: 0,
    description: String(record.description || 'Open textbook imported from the Open Textbook Library.') +
      '\n\nThis is an imported supplementary textbook. It has not yet been checked against the selected Nigerian class syllabus.',
    topics: subjects,
    status: 'draft',
    fileUrl: cloudinaryResult.secure_url,
    fileName,
    publicId: cloudinaryResult.public_id,
    fileFormat: 'pdf',
    fileBytes: downloaded.bytes.byteLength,
    sourceProvider: 'Open Textbook Library',
    sourceId: String(textbookId),
    sourceUrl,
    sourceFileUrl: downloaded.resolvedUrl,
    catalogueUrl: catalogUrl,
    publisherName,
    authors,
    copyrightYear: year,
    isOpenLicensed: true,
    distributionPolicy: 'free_open',
    licenseCode: license.code,
    licenseName: license.name,
    licenseCatalogLabel: licenseLabel,
    licenseUrl: license.url,
    licenseTerms: license.terms,
    licenseVersionKnown: false,
    rightsEvidence: 'Open Textbook Library API record; publisher licence statement still requires administrator confirmation.',
    attributionText,
    licenseReviewStatus: 'pending',
    curriculumReviewStatus: 'pending',
    contentReviewStatus: 'pending',
    importStatus: 'downloaded_securely_as_draft',
    sourceSha256: sha256,
    importedBy: adminUid,
    importedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  })

  if (pdfExtraction) {
    await db.collection('resourceExtracts').doc(resourceRef.id).set({
      resourceId: resourceRef.id,
      sourceProvider: 'Open Textbook Library',
      sourceId: String(textbookId),
      sourceUrl: downloaded.resolvedUrl,
      pageCount: pdfExtraction.pageCount,
      chapterOutline: pdfExtraction.chapters,
      extractedLineCount: pdfExtraction.lines.length,
      extractionStatus: pdfExtraction.chapters.length ? 'chapters_found' : 'text_extracted_no_clear_chapters',
      extractedBy: adminUid,
      extractedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    })
  } else {
    await db.collection('resourceExtracts').doc(resourceRef.id).set({
      resourceId: resourceRef.id,
      sourceProvider: 'Open Textbook Library',
      sourceId: String(textbookId),
      sourceUrl: downloaded.resolvedUrl,
      extractionStatus: 'failed',
      extractionError,
      extractedBy: adminUid,
      extractedAt: FieldValue.serverTimestamp(),
    })
  }

  return res.status(200).json({
    ok: true,
    message: 'The PDF was downloaded, its catalogue licence was checked, and a private LessonNest draft was created. ' +
      (pdfExtraction ? pdfExtraction.chapters.length + ' chapter heading(s) extracted.' : 'The PDF was imported, but automatic chapter extraction did not complete.') +
      ' Confirm the publisher licence, attribution and Nigerian curriculum fit before publishing.',
    resourceId: resourceRef.id,
    title,
    bytes: downloaded.bytes.byteLength,
    licenseCode: license.code,
    extractedChapters: pdfExtraction?.chapters.length || 0,
    sha256,
  })
}
