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
    return res.status(401).json({ ok: false, error: 'Your session is invalid or has expired.' })
  }

  const mapId = String(req.body?.mapId || '')
  const chapterIndex = Number(req.body?.chapterIndex)
  const matchIndex = Number(req.body?.matchIndex)
  if (!mapId || !Number.isInteger(chapterIndex) || chapterIndex < 0 || !Number.isInteger(matchIndex) || matchIndex < 0) {
    return res.status(400).json({ ok: false, error: 'Choose a chapter and a curriculum match.' })
  }

  try {
    const db = getFirebaseAdminDb()
    const mapSnapshot = await db.collection('curriculumMaps').doc(mapId).get()
    if (!mapSnapshot.exists) return res.status(404).json({ ok: false, error: 'The curriculum map was not found.' })
    const map = mapSnapshot.data() || {}
    const chapters = Array.isArray(map.chapters) ? map.chapters : []
    const chapter = chapters[chapterIndex]
    const selectedMatch = chapter?.matches?.find((item: any) => Number(item.entryIndex) === matchIndex)
    if (!chapter || !selectedMatch) return res.status(404).json({ ok: false, error: 'The selected chapter-to-curriculum match is not available.' })

    const [resourceSnapshot, extractSnapshot, curriculumSnapshot] = await Promise.all([
      db.collection('resources').doc(String(map.resourceId)).get(),
      db.collection('resourceExtracts').doc(String(map.resourceId)).get(),
      db.collection('curriculumStandards').doc(String(map.curriculumId)).get(),
    ])
    if (!resourceSnapshot.exists || !extractSnapshot.exists || !curriculumSnapshot.exists) {
      return res.status(404).json({ ok: false, error: 'The textbook extract or official curriculum record is missing.' })
    }
    const resource = resourceSnapshot.data() || {}
    const extract = extractSnapshot.data() || {}
    const curriculum = curriculumSnapshot.data() || {}
    if (curriculum.reviewStatus !== 'approved') {
      return res.status(409).json({ ok: false, error: 'The NERDC curriculum record still needs administrator verification before generating a teaching pack.' })
    }
    if (resource.isOpenLicensed !== true || resource.licenseReviewStatus !== 'approved' || !resource.verifiedLicenseIdentifier) {
      return res.status(409).json({ ok: false, error: 'Confirm the source textbook licence and exact version in Resource Management before generating an adapted teaching pack.' })
    }
    const chapterExcerpt = clean(chapter.excerpt, 900)
    const topic = clean(selectedMatch.text || chapter.title, 180)
    const title = 'Lesson Note: ' + clean(chapter.title, 100)
    const explicitOutcome = /learning outcome|performance objective|students should be able to/i.test(String(selectedMatch.type || ''))
    const objectives = explicitOutcome
      ? [topic]
      : [
          'Define the key terms connected with ' + clean(chapter.title, 100) + '.',
          'Explain the main ideas and examples presented in the selected textbook chapter.',
          'Apply the concept to a familiar classroom, home or Nigerian community situation.',
        ]
    const publisherAttribution = clean(resource.attributionText, 900)
    const sourcePage = Number(chapter.page || 0)
    const curriculumPage = Number(selectedMatch.page || 0)
    const content = [
      '# ' + title,
      '',
      '**Class:** ' + clean(map.className, 20) + '  ',
      '**Subject:** ' + clean(map.subject, 100) + '  ',
      '**Term:** ' + clean(map.term, 40),
      '',
      '## Curriculum alignment',
      'Suggested curriculum item: ' + topic,
      'Curriculum document: ' + clean(curriculum.title, 160) + ' (' + clean(curriculum.curriculumVersion, 70) + ').',
      'Curriculum PDF page: ' + (curriculumPage || 'Check the source document') + '.',
      'Alignment score: ' + Math.round(Number(selectedMatch.score || 0) * 100) + '% (keyword-based suggestion; teacher verification required).',
      '',
      '## Learning objectives',
      ...objectives.map((item: string) => '- ' + item),
      explicitOutcome ? '' : '> These are scaffold objectives drafted from the selected topic, not verbatim NERDC outcomes. Edit them to match the official wording and learner expectations.',
      '',
      '## Previous knowledge',
      'Ask learners to share what they already know about ' + clean(chapter.title, 100) + '. Connect their responses to the new lesson.',
      '',
      '## Instructional materials',
      '- The selected textbook and relevant pages',
      '- Board/marker or chalk',
      '- Locally available examples, pictures or teaching aids connected to the topic',
      '',
      '## Lesson development',
      '### Step 1 — Introduction (5 minutes)',
      'Introduce the topic with a short question or familiar Nigerian example. Listen to learners’ responses and connect them to the lesson objectives.',
      '',
      '### Step 2 — Explanation and demonstration (15 minutes)',
      'Use the selected textbook chapter to explain the main terms, concepts and examples. Break the explanation into small steps and check understanding after each step.',
      '',
      '### Step 3 — Guided and collaborative practice (10 minutes)',
      'Ask learners to work in pairs or small groups. Let them identify the central ideas in the chapter and explain how the ideas relate to the curriculum item.',
      '',
      '### Step 4 — Summary (5 minutes)',
      'Review the important points with learners. Ask one or two learners to explain the topic in their own words.',
      '',
      '## Textbook evidence for the teacher',
      chapterExcerpt
        ? chapterExcerpt + (sourcePage ? ' (Textbook page ' + sourcePage + ').' : '')
        : 'No readable chapter excerpt was captured. Open the source textbook and add verified examples before teaching.',
      '',
      '## Classwork',
      '1. Define or explain the main idea in ' + clean(chapter.title, 100) + '.',
      '2. List three important points from the lesson.',
      '3. Explain one example from the textbook in your own words.',
      '4. Describe how the topic relates to everyday life.',
      '5. Write one question you still have about the topic.',
      '',
      '## Assessment / evaluation',
      '1. What is the meaning of the key term introduced in the lesson?',
      '2. State two facts or principles discussed in the chapter.',
      '3. Explain the relationship between the chapter topic and the selected curriculum item.',
      '4. Give one relevant example and explain it.',
      '5. Mention one practical use or implication of what you have learned.',
      '',
      '## Assignment',
      'Revise the lesson and write a short explanation of ' + clean(chapter.title, 100) + '. Include two examples from your environment and cite the textbook pages used.',
      '',
      '## Source and attribution',
      'Textbook: ' + clean(resource.title, 180) + '.',
      'Textbook page: ' + (sourcePage || 'Not identified by the chapter extractor') + '.',
      'Publisher/source: ' + clean(resource.sourceUrl, 400),
      publisherAttribution || 'The source attribution record was not supplied; add verified author and publisher details before publication.',
      'NERDC curriculum reference: ' + clean(curriculum.sourceUrl, 400),
      '',
      '## Teacher review checklist',
      '- Verify that the selected topic appears in the correct class and subject curriculum.',
      '- Check the learning outcomes and sequencing against the official PDF.',
      '- Confirm that examples are accurate, age-appropriate and suitable for your learners.',
      '- Add local materials, diagrams, worked examples and marking guidance where required.',
      '- Check all source and licence attribution before sharing or publishing.',
    ].join('\n')

    const draftRef = db.collection('teachingDrafts').doc()
    await draftRef.set({
      title,
      className: String(map.className || ''),
      subject: String(map.subject || ''),
      term: String(map.term || ''),
      kind: 'Lesson note + classwork + assessment pack',
      status: 'draft_for_teacher_review',
      contentMarkdown: content,
      objectives,
      curriculumTopic: topic,
      curriculumPage,
      curriculumId: String(map.curriculumId || ''),
      curriculumVersion: String(curriculum.curriculumVersion || ''),
      curriculumReviewNote: String(curriculum.reviewNote || ''),
      curriculumSourceUrl: String(curriculum.sourceUrl || ''),
      textbookResourceId: String(map.resourceId || ''),
      textbookTitle: String(resource.title || ''),
      textbookChapter: clean(chapter.title, 160),
      textbookPage: sourcePage,
      textbookAttribution: publisherAttribution,
      sourceLicenseCode: String(resource.licenseCode || ''),
      sourceLicenseIdentifier: String(resource.verifiedLicenseIdentifier || ''),
      sourceLicenseUrl: String(resource.licenseUrl || ''),
      sourceLicenseTerms: String(resource.licenseTerms || ''),
      distributionPolicy: 'free_open',
      alignmentScore: Number(selectedMatch.score || 0),
      alignmentMethod: 'keyword overlap; not semantic AI and not official curriculum approval',
      objectivesDerivedFromCurriculum: explicitOutcome,
      reviewStatus: 'teacher_review_required',
      generatedBy: 'LessonNest structured template generator v1',
      createdBy: adminUid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    return res.status(200).json({
      ok: true,
      draftId: draftRef.id,
      title,
      contentMarkdown: content,
      message: 'A structured teaching-pack draft has been created. Review the learning objectives, curriculum alignment, accuracy and attribution before using or publishing it.',
    })
  } catch (error) {
    return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'The teaching draft could not be created.' })
  }
}
