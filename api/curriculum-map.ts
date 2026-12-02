import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../server/firebaseAdmin.js'
import { FieldValue } from 'firebase-admin/firestore'

const STOP_WORDS = new Set([
  'the','and','for','with','from','into','that','this','these','those','are','was','were','will','can','could',
  'should','would','learn','learning','students','student','teacher','teachers','able','use','using','about','their',
  'them','there','here','have','has','had','what','when','where','which','who','why','how','its','our','your',
  'class','classroom','subject','curriculum','content','topic','topics','chapter','unit','theme','level','term',
  'introduction','basic','general','new','revised','school','education','knowledge','understanding',
])

function words(value: unknown): Set<string> {
  return new Set(String(value || '').toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word)))
}

function similarity(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0
  let overlap = 0
  for (const word of a) if (b.has(word)) overlap += 1
  return overlap / Math.sqrt(a.size * b.size)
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

  const resourceId = String(req.body?.resourceId || '')
  const curriculumId = String(req.body?.curriculumId || '')
  if (!resourceId || resourceId.length > 150 || !curriculumId || curriculumId.length > 180) {
    return res.status(400).json({ ok: false, error: 'Choose a textbook and an imported curriculum document.' })
  }

  try {
    const db = getFirebaseAdminDb()
    const [resourceSnapshot, extractSnapshot, curriculumSnapshot] = await Promise.all([
      db.collection('resources').doc(resourceId).get(),
      db.collection('resourceExtracts').doc(resourceId).get(),
      db.collection('curriculumStandards').doc(curriculumId).get(),
    ])
    if (!resourceSnapshot.exists) return res.status(404).json({ ok: false, error: 'The selected textbook was not found.' })
    if (!extractSnapshot.exists) return res.status(422).json({ ok: false, error: 'No chapter extraction is available for this textbook. Import it again after enabling extraction, or use the re-extract action when available.' })
    if (!curriculumSnapshot.exists) return res.status(404).json({ ok: false, error: 'The selected curriculum record was not found.' })

    const resource = resourceSnapshot.data() || {}
    const extract = extractSnapshot.data() || {}
    const curriculum = curriculumSnapshot.data() || {}
    if (curriculum.reviewStatus !== 'approved') {
      return res.status(409).json({ ok: false, error: 'Verify the official NERDC PDF class, subject and publication year in the curriculum library before matching chapters.' })
    }
    if (String(resource.className) !== String(curriculum.className)) {
      return res.status(400).json({ ok: false, error: 'The textbook and curriculum class do not match. Choose the same class level for both.' })
    }
    if (String(resource.subject).trim().toLowerCase() !== String(curriculum.subject).trim().toLowerCase()) {
      return res.status(400).json({ ok: false, error: 'The textbook and curriculum subjects do not match. Check the selected subject before mapping.' })
    }

    const chapters = Array.isArray(extract.chapterOutline) ? extract.chapterOutline : []
    const entries = Array.isArray(curriculum.entries) ? curriculum.entries : []
    if (!chapters.length) return res.status(422).json({ ok: false, error: 'No chapter headings were detected in this PDF. It may be scanned or use a layout that needs manual chapter entry.' })
    if (!entries.length) return res.status(422).json({ ok: false, error: 'No curriculum topic or learning-outcome entries were extracted from the selected PDF.' })

    const mappedChapters = chapters.map((chapter: any, chapterIndex: number) => {
      const titleWords = words(chapter.title)
      const contextWords = words(String(chapter.title || '') + ' ' + String(chapter.excerpt || ''))
      const matches = entries.map((entry: any, entryIndex: number) => {
        const entryWords = words(entry.text)
        const titleScore = similarity(titleWords, entryWords)
        const contextScore = similarity(contextWords, entryWords)
        const score = Math.min(1, (titleScore * 0.72) + (contextScore * 0.28))
        return {
          entryIndex,
          text: String(entry.text || '').slice(0, 260),
          type: String(entry.type || 'curriculum item'),
          page: Number(entry.page || 0),
          score: Number(score.toFixed(4)),
        }
      }).filter((item: any) => item.score > 0)
        .sort((a: any, b: any) => b.score - a.score)
        .slice(0, 5)

      return {
        chapterIndex,
        title: String(chapter.title || 'Untitled chapter'),
        page: Number(chapter.page || 0),
        excerpt: String(chapter.excerpt || '').slice(0, 900),
        matches,
        bestScore: matches[0]?.score || 0,
      }
    })

    const mapId = resourceId + '_' + curriculumId
    const mapRef = db.collection('curriculumMaps').doc(mapId)
    await mapRef.set({
      resourceId,
      resourceTitle: String(resource.title || ''),
      curriculumId,
      curriculumTitle: String(curriculum.title || ''),
      className: String(resource.className || ''),
      subject: String(resource.subject || ''),
      term: String(resource.term || ''),
      curriculumVersion: String(curriculum.curriculumVersion || ''),
      curriculumSourceUrl: String(curriculum.sourceUrl || ''),
      chapters: mappedChapters,
      mappingMethod: 'transparent keyword overlap; not semantic AI or official approval',
      reviewStatus: 'pending_teacher_verification',
      mappedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true })

    return res.status(200).json({
      ok: true,
      mapId,
      chapters: mappedChapters,
      notice: 'Matches are ranked by shared topic language and chapter context. They are suggestions, not proof of curriculum equivalence; check the source pages and learning outcomes before generating materials.',
    })
  } catch (error) {
    return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'Curriculum mapping failed.' })
  }
}
