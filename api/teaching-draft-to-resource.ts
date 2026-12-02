import { FieldValue } from 'firebase-admin/firestore'
import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../server/firebaseAdmin.js'

function clean(value: unknown, max = 500) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max)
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
    return res.status(401).json({ ok: false, error: 'Your administrator session is invalid or has expired.' })
  }

  const draftId = clean(req.body?.draftId, 180)
  if (!draftId) return res.status(400).json({ ok: false, error: 'Select a saved teaching-pack draft first.' })

  try {
    const db = getFirebaseAdminDb()
    const draftRef = db.collection('teachingDrafts').doc(draftId)
    const draftSnapshot = await draftRef.get()
    if (!draftSnapshot.exists) return res.status(404).json({ ok: false, error: 'The teaching-pack draft could not be found.' })
    const draft = draftSnapshot.data() || {}
    const sourceId = clean(draft.textbookResourceId, 180)
    if (!sourceId) return res.status(422).json({ ok: false, error: 'This draft has no linked source textbook and cannot be converted.' })

    const sourceSnapshot = await db.collection('resources').doc(sourceId).get()
    if (!sourceSnapshot.exists) return res.status(404).json({ ok: false, error: 'The original source textbook could not be found.' })
    const source = sourceSnapshot.data() || {}
    if (
      source.isOpenLicensed !== true ||
      source.licenseReviewStatus !== 'approved' ||
      !source.verifiedLicenseIdentifier
    ) {
      return res.status(409).json({ ok: false, error: 'Confirm the source textbook’s exact licence and version in Resource Management before creating a LessonNest resource draft.' })
    }

    const existing = await db.collection('resources')
      .where('teachingDraftId', '==', draftId)
      .limit(1)
      .get()
    if (!existing.empty) {
      return res.status(409).json({
        ok: false,
        error: 'This teaching pack has already been added to Resource Management.',
        resourceId: existing.docs[0].id,
      })
    }

    const contentMarkdown = clean(draft.contentMarkdown, 30000)
    if (contentMarkdown.length < 120) {
      return res.status(422).json({ ok: false, error: 'The teaching-pack content is too short. Open the draft, complete it and save your edits first.' })
    }

    const title = clean(draft.title, 180) || 'Untitled LessonNest teaching resource'
    const curriculumVersion = clean(draft.curriculumVersion || draft.curriculumEdition, 140)
    const attributionText = clean(source.attributionText, 1500)
    const generatedContent = {
      title,
      contentMarkdown: draft.contentMarkdown,
      durationMinutes: 40,
      learningObjectives: Array.isArray(draft.objectives) ? draft.objectives.slice(0, 10) : [],
    }
    const resourceRef = db.collection('resources').doc()
    await resourceRef.set({
      title,
      subject: clean(draft.subject, 100),
      className: clean(draft.className, 20),
      term: clean(draft.term, 40),
      curriculum: curriculumVersion ? 'NERDC revised curriculum · ' + curriculumVersion : 'NERDC curriculum · administrator review required',
      state: '',
      kind: 'Lesson notes',
      price: 0,
      description: 'Structured teaching-pack draft prepared from an open textbook chapter and matched to an imported NERDC curriculum document. Review the source evidence, teaching accuracy and class suitability before publishing.',
      topics: [clean(draft.curriculumTopic || draft.textbookChapter, 180)].filter(Boolean),
      status: 'draft',
      isOpenLicensed: true,
      distributionPolicy: 'free_open',
      licenseCode: clean(source.licenseCode, 40),
      licenseName: clean(source.licenseName, 180),
      licenseCatalogLabel: clean(source.licenseCatalogLabel, 100),
      licenseUrl: clean(source.licenseUrl, 500),
      licenseTerms: clean(source.licenseTerms, 1200),
      verifiedLicenseIdentifier: clean(source.verifiedLicenseIdentifier, 80),
      licenseReviewStatus: 'pending',
      curriculumReviewStatus: 'pending',
      contentReviewStatus: 'pending',
      attributionText,
      sourceUrl: clean(source.sourceUrl, 1000),
      catalogueUrl: clean(source.catalogueUrl, 1000),
      sourceProvider: 'LessonNest OER adaptation',
      sourceId: clean(source.sourceId, 100),
      derivedFromResourceId: sourceId,
      derivedFromTitle: clean(source.title, 180),
      sourceChapterTitle: clean(draft.textbookChapter, 180),
      sourceChapterPage: Number(draft.textbookPage || 0),
      teachingDraftId: draftId,
      generatedContent,
      curriculumMapping: {
        curriculumId: clean(draft.curriculumId, 180),
        curriculumTopic: clean(draft.curriculumTopic, 500),
        curriculumSourceUrl: clean(draft.curriculumSourceUrl, 1000),
        curriculumPage: Number(draft.curriculumPage || 0),
        alignmentScore: Number(draft.alignmentScore || 0),
        alignmentMethod: clean(draft.alignmentMethod, 180),
        reviewStatus: 'pending_admin_verification',
      },
      curriculumSourceUrl: clean(draft.curriculumSourceUrl, 1000),
      curriculumEdition: curriculumVersion,
      generatedBy: clean(draft.generatedBy, 100),
      generatedByAdmin: adminUid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    await draftRef.update({
      resourceId: resourceRef.id,
      resourceStatus: 'draft',
      convertedAt: FieldValue.serverTimestamp(),
      convertedBy: adminUid,
      updatedAt: FieldValue.serverTimestamp(),
    })

    return res.status(200).json({
      ok: true,
      resourceId: resourceRef.id,
      title,
      message: 'The teaching pack is now a private LessonNest resource draft. Open Resource Management to review its exact licence, Nigerian curriculum alignment and teaching content before publishing.',
    })
  } catch (error) {
    return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'The teaching pack could not be added to Resource Management.' })
  }
}
