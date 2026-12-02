import { FieldValue } from 'firebase-admin/firestore'
import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../server/firebaseAdmin.js'
import { extractPdfStructure } from '../server/pdfText.js'

export const config = { maxDuration: 60 }
const MAX_BYTES = 20 * 1024 * 1024

function trustedSource(value: string) {
  const url = new URL(value)
  const host = url.hostname.toLowerCase()
  const allowed = host === 'open.umn.edu' || host.endsWith('.umn.edu') ||
    host.endsWith('.edu') || host.endsWith('.org') || host.endsWith('.community') ||
    host === 'pressbooks.pub' || host.endsWith('.pressbooks.pub')
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowed) {
    throw new Error('The saved publisher PDF is not on the approved source-domain list.')
  }
  return url
}

async function fetchPdf(start: URL) {
  let current = start
  for (let count = 0; count <= 4; count += 1) {
    if (current.origin !== start.origin || current.protocol !== 'https:') {
      throw new Error('A cross-site redirect was blocked while re-reading the publisher PDF.')
    }
    const response = await fetch(current, {
      redirect: 'manual',
      headers: { Accept: 'application/pdf,application/octet-stream;q=0.9', 'User-Agent': 'LessonNest/1.0 (licensed OER chapter extraction)' },
      signal: AbortSignal.timeout(20000),
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location || count === 4) throw new Error('The publisher PDF redirect could not be completed.')
      current = new URL(location, current)
      continue
    }
    if (!response.ok || !response.body) throw new Error('The saved publisher PDF is unavailable (HTTP ' + response.status + ').')
    const declared = Number(response.headers.get('content-length') || 0)
    if (declared > MAX_BYTES) throw new Error('The publisher PDF is larger than the 20 MB extraction limit.')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BYTES) {
        await reader.cancel()
        throw new Error('The publisher PDF is larger than the 20 MB extraction limit.')
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    if (Buffer.from(bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
      throw new Error('The saved publisher link did not return a PDF file.')
    }
    return bytes
  }
  throw new Error('The publisher PDF redirect limit was exceeded.')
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
  const resourceId = String(req.body?.resourceId || '')
  if (!resourceId || resourceId.length > 150) return res.status(400).json({ ok: false, error: 'Choose a valid imported textbook.' })
  try {
    const db = getFirebaseAdminDb()
    const ref = db.collection('resources').doc(resourceId)
    const snapshot = await ref.get()
    if (!snapshot.exists) return res.status(404).json({ ok: false, error: 'The textbook record was not found.' })
    const resource = snapshot.data() || {}
    if (resource.sourceProvider !== 'Open Textbook Library' || !resource.sourceFileUrl) {
      return res.status(400).json({ ok: false, error: 'Only previously imported Open Textbook Library PDFs can be re-extracted here.' })
    }
    const source = trustedSource(String(resource.sourceFileUrl))
    const bytes = await fetchPdf(source)
    const extraction = await extractPdfStructure(bytes, { maxPages: 240, maxLines: 18000 })
    if (!extraction.chapters.length) {
      return res.status(422).json({ ok: false, error: 'The PDF text was readable, but no chapter headings were detected. Enter chapter headings manually or use a PDF with a readable table of contents.' })
    }
    await db.collection('resourceExtracts').doc(resourceId).set({
      resourceId,
      sourceProvider: resource.sourceProvider,
      sourceId: String(resource.sourceId || ''),
      sourceUrl: source.toString(),
      pageCount: extraction.pageCount,
      chapterOutline: extraction.chapters,
      extractedLineCount: extraction.lines.length,
      extractionStatus: 'chapters_found',
      extractedBy: adminUid,
      extractedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: true })
    return res.status(200).json({ ok: true, chapters: extraction.chapters.length, pageCount: extraction.pageCount, message: extraction.chapters.length + ' chapter heading(s) were extracted from the saved publisher PDF.' })
  } catch (error) {
    return res.status(422).json({ ok: false, error: error instanceof Error ? error.message : 'The publisher PDF could not be re-extracted.' })
  }
}
