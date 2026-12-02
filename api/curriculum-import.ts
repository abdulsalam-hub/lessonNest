import { randomUUID } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../server/firebaseAdmin.js'
import { extractCurriculumEntries, extractPdfStructure } from '../server/pdfText.js'

export const config = { maxDuration: 60 }

const MAX_PDF_BYTES = 20 * 1024 * 1024
const ALLOWED_HOSTS = new Set([
  'nerdc.gov.ng', 'www.nerdc.gov.ng',
  'lmis.nerdcportals.com.ng',
  'nerdc.org.ng', 'www.nerdc.org.ng',
])

function safeCurriculumUrl(value: string) {
  const url = new URL(value)
  if (url.hostname.toLowerCase() === 'lmis.nerdcportals.com.ng' && /\/viewer\.html$/i.test(url.pathname)) {
    const file = url.searchParams.get('file') || ''
    if (/^[a-z0-9_-]+\.pdf$/i.test(file)) {
      url.pathname = url.pathname.replace(/viewer\.html$/i, file)
      url.search = ''
    }
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('Use a secure HTTPS curriculum PDF link from NERDC.')
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error('Only official NERDC curriculum PDF links can be imported.')
  }
  if (!/\.pdf(?:$|[?#])/i.test(url.pathname + url.search)) {
    throw new Error('Paste the direct PDF file address, not the curriculum viewer page.')
  }
  return url
}

async function downloadPdf(start: URL) {
  let current = start
  for (let count = 0; count <= 3; count += 1) {
    if (current.protocol !== 'https:' || !ALLOWED_HOSTS.has(current.hostname.toLowerCase())) {
      throw new Error('A redirect outside the official NERDC domains was blocked.')
    }
    const response = await fetch(current, {
      redirect: 'manual',
      headers: { Accept: 'application/pdf,application/octet-stream;q=0.9', 'User-Agent': 'LessonNest/1.0 (NERDC curriculum indexing)' },
      signal: AbortSignal.timeout(20000),
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location || count === 3) throw new Error('The curriculum PDF redirect could not be completed.')
      current = new URL(location, current)
      continue
    }
    if (!response.ok || !response.body) throw new Error('NERDC did not return the PDF (HTTP ' + response.status + ').')
    const declaredLength = Number(response.headers.get('content-length') || 0)
    if (declaredLength > MAX_PDF_BYTES) throw new Error('The curriculum PDF is larger than the 20 MB import limit.')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_PDF_BYTES) {
        await reader.cancel()
        throw new Error('The curriculum PDF is larger than the 20 MB import limit.')
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    if (bytes.length < 8 || Buffer.from(bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
      throw new Error('The link did not return a valid PDF file.')
    }
    return { bytes, resolvedUrl: current.toString() }
  }
  throw new Error('The curriculum PDF redirect limit was exceeded.')
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  }
  const match = typeof req.headers?.authorization === 'string'
    ? req.headers.authorization.match(/^Bearer\s+(.+)$/i) : null
  if (!match?.[1]) return res.status(401).json({ ok: false, error: 'Administrator sign-in is required.' })

  let adminUid = ''
  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1], true)
    if (decoded.admin !== true) return res.status(403).json({ ok: false, error: 'Administrator access is required.' })
    adminUid = decoded.uid
  } catch {
    return res.status(401).json({ ok: false, error: 'Your session is invalid or has expired.' })
  }

  const className = String(req.body?.className || '')
  const subject = String(req.body?.subject || '').trim()
  const sourceUrl = String(req.body?.sourceUrl || '').trim()
  const curriculumVersion = String(req.body?.curriculumVersion || '').trim()
  if (!['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3'].includes(className) || !subject || subject.length > 100) {
    return res.status(400).json({ ok: false, error: 'Select a valid secondary class and enter the curriculum subject.' })
  }
  if (!/^\d{4}(?:[-–]\d{4})?$/.test(curriculumVersion)) {
    return res.status(400).json({ ok: false, error: 'Enter a curriculum publication year such as 2025.' })
  }

  let publisherUrl: URL
  try {
    publisherUrl = safeCurriculumUrl(sourceUrl)
  } catch (error) {
    return res.status(400).json({ ok: false, error: error instanceof Error ? error.message : 'The curriculum URL is invalid.' })
  }

  try {
    const downloaded = await downloadPdf(publisherUrl)
    const extraction = await extractPdfStructure(downloaded.bytes, { maxPages: 240, maxLines: 18000 })
    if (extraction.lines.length < 5) {
      return res.status(422).json({ ok: false, error: 'No readable text was extracted. This may be a scanned PDF; OCR is not enabled in this free workflow.' })
    }
    const entries = extractCurriculumEntries(extraction.lines)
    const db = getFirebaseAdminDb()
    const documentId = 'nerdc-' + className.toLowerCase() + '-' + subject.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + randomUUID().slice(0, 8)
    const ref = db.collection('curriculumStandards').doc(documentId)
    await ref.set({
      title: 'NERDC ' + className + ' ' + subject + ' curriculum',
      className,
      subject,
      curriculumVersion: 'NERDC revised curriculum ' + curriculumVersion,
      curriculumAuthority: 'Nigerian Educational Research and Development Council (NERDC)',
      sourceUrl: downloaded.resolvedUrl,
      officialDirectoryUrl: className.startsWith('JSS')
        ? 'https://nerdc.gov.ng/content_manager/new_curriculum_home.html'
        : 'https://nerdc.gov.ng/content_manager/new_senior_curriculum_home.html',
      pageCount: extraction.pageCount,
      extractedEntryCount: entries.length,
      entries,
      chapterHeadings: extraction.chapters.slice(0, 120),
      extractionStatus: 'completed',
      reviewStatus: 'pending_admin_verification',
      importedBy: adminUid,
      importedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })
    return res.status(200).json({
      ok: true,
      curriculumId: documentId,
      title: 'NERDC ' + className + ' ' + subject + ' curriculum',
      pageCount: extraction.pageCount,
      entries: entries.length,
      message: 'The official curriculum PDF was read and indexed for internal matching. Verify the class, subject, publication year and extracted topics before using its matches.',
    })
  } catch (error) {
    return res.status(422).json({
      ok: false,
      error: error instanceof Error ? error.message : 'The curriculum document could not be imported.',
    })
  }
}
