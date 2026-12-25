import { FieldValue } from 'firebase-admin/firestore'
import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../server/firebaseAdmin.js'

function clean(value: unknown, max = 500) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function objectiveLines(topic: string, subject: string) {
  const isMaths = /math/i.test(subject)
  return [
    'Explain the meaning and main ideas of ' + topic + '.',
    'Identify the important terms, steps, rules or representations connected with ' + topic + '.',
    isMaths
      ? 'Work through a teacher-selected example involving ' + topic + ' and explain each step.'
      : 'Describe a relevant example of ' + topic + ' using accurate subject vocabulary.',
    isMaths
      ? 'Solve a suitable classroom exercise involving ' + topic + ' and check the result.'
      : 'Apply the lesson ideas to a relevant classroom or everyday situation.',
  ]
}

function makeLessonNote(input: {
  className: string
  subject: string
  term: string
  week: number
  duration: number
  topic: string
  entryType: string
  page: number
  curriculumTitle: string
  curriculumVersion: string
  sourceUrl: string
  objectives: string[]
}) {
  const {
    className, subject, term, week, duration, topic, entryType, page,
    curriculumTitle, curriculumVersion, sourceUrl, objectives,
  } = input
  const procedure = Math.round(duration * 0.1)
  const explain = Math.round(duration * 0.3)
  const guided = Math.round(duration * 0.3)
  const practice = Math.round(duration * 0.2)
  const summary = duration - procedure - explain - guided - practice

  return [
    '# Lesson Note: ' + topic,
    '',
    '**Class:** ' + className + '  ',
    '**Subject:** ' + subject + '  ',
    '**Term:** ' + term + '  ',
    '**Week:** ' + week + '  ',
    '**Duration:** ' + duration + ' minutes  ',
    '**Topic:** ' + topic,
    '',
    '## Curriculum alignment',
    '- **Curriculum:** ' + curriculumTitle,
    '- **Edition recorded in LessonNest:** ' + curriculumVersion,
    '- **Curriculum item type:** ' + (entryType || 'Curriculum item'),
    '- **Source PDF page:** ' + (page || 'Page not identified'),
    '- **Official source:** ' + sourceUrl,
    '',
    '> Alignment note: this draft is linked to the selected item from an administrator-approved curriculum record. The topic label is a source reference, not proof that this draft fully covers every official learning outcome. Check the original PDF before teaching.',
    '',
    '## Suggested learning objectives',
    'By the end of the lesson, learners should be able to:',
    ...objectives.map((item, index) => (index + 1) + '. ' + item),
    '',
    '> These objectives are structured suggestions generated from the selected topic label. They are not quoted NERDC outcomes. Edit them against the exact subject expectations in the official curriculum.',
    '',
    '## Previous knowledge',
    '- Ask learners two or three short questions about concepts they need to understand this topic.',
    '- Record the prerequisite knowledge learners demonstrate.',
    '- Re-teach any essential prerequisite before moving to the new lesson.',
    '',
    '## Instructional materials',
    '- Board and markers/chalk.',
    '- Learner notebooks and calculators or other subject-appropriate tools where permitted.',
    '- Teacher-prepared diagrams, examples, manipulatives or locally available materials relevant to the topic.',
    '- The approved curriculum document for teacher reference.',
    '',
    '## Lesson content and teacher preparation',
    'Complete and verify this subject content before classroom use. The imported curriculum index identifies the topic but does not contain a complete textbook explanation or worked examples.',
    '',
    '### 1. Key terms and concepts',
    '- Define the important terms learners need for ' + topic + '.',
    '- Explain the central idea in simple, age-appropriate language.',
    '- Identify any rules, properties, formulae, processes or principles that apply to this topic.',
    '',
    '### 2. Explanation',
    '[Teacher: write a clear, step-by-step explanation of the topic. Check every definition, rule and formula against a reliable subject reference.]',
    '',
    '### 3. Worked example or demonstration',
    '[Teacher: add at least one accurate, fully worked example or demonstration. Show each step and explain why it is taken.]',
    '',
    '### 4. Common misconceptions',
    '[Teacher: list likely learner errors and explain how to correct them.]',
    '',
    '## Lesson development',
    '### Step 1 — Starter and introduction (' + procedure + ' minutes)',
    '**Teacher activity:** Welcome learners, state the topic and use a short diagnostic question or familiar situation to connect the lesson to prior knowledge.',
    '**Learner activity:** Respond to questions and share what they already know.',
    '**Check for understanding:** Identify prerequisite gaps before continuing.',
    '',
    '### Step 2 — Direct teaching and explanation (' + explain + ' minutes)',
    '**Teacher activity:** Explain the key concepts prepared above. Use accurate examples, diagrams or demonstrations. Break complex ideas into manageable steps and check understanding frequently.',
    '**Learner activity:** Listen, ask questions, take notes and contribute examples.',
    '**Check for understanding:** Ask learners to restate an idea or explain a step in their own words.',
    '',
    '### Step 3 — Guided practice (' + guided + ' minutes)',
    '**Teacher activity:** Model one example, then work through a second example with the class. Give prompts rather than immediately supplying answers.',
    '**Learner activity:** Attempt each stage, explain their reasoning and compare methods.',
    '**Check for understanding:** Correct misconceptions and ask learners to explain how they reached an answer.',
    '',
    '### Step 4 — Independent practice (' + practice + ' minutes)',
    '**Teacher activity:** Give a short task matched to the lesson objectives. Observe learners and note where further support is needed.',
    '**Learner activity:** Complete the task independently and show their working or reasoning.',
    '**Check for understanding:** Review a sample of responses and identify errors that need correction.',
    '',
    '### Step 5 — Review and closure (' + summary + ' minutes)',
    '**Teacher activity:** Recap the key learning, address one common error and connect the lesson to the next topic.',
    '**Learner activity:** State one thing learned and one question that remains.',
    '**Check for understanding:** Use learner responses to decide whether to reteach or proceed.',
    '',
    '## Classwork',
    '1. Explain the central idea of ' + topic + ' in your own words.',
    '2. Identify and explain two important terms, steps or principles from the lesson.',
    '3. Complete a teacher-prepared question that assesses the first learning objective.',
    '4. Complete a second question that applies the topic in a new but suitable context.',
    '',
    '## Evaluation',
    '1. What is meant by ' + topic + '?',
    '2. State or describe two important ideas, terms or steps connected with the topic.',
    '3. Answer a teacher-prepared question that tests the main skill taught.',
    '4. Explain the method or reasoning used in your answer.',
    '',
    '**Teacher marking guide:** Add the correct answers, marking points and acceptable alternative responses after checking the prepared lesson content. Do not use this draft as an answer key until the questions and answers have been verified.',
    '',
    '## Assignment',
    '1. Write a short summary of the main ideas learned in this lesson.',
    '2. Complete two additional teacher-selected exercises or application questions on ' + topic + '.',
    '3. Prepare one question about the topic to discuss in the next lesson.',
    '',
    '## Teacher review checklist',
    '- [ ] Confirm that the selected topic belongs to this class, subject and curriculum edition.',
    '- [ ] Check the exact curriculum wording and any learning outcomes in the source PDF.',
    '- [ ] Complete the lesson explanation with accurate subject content.',
    '- [ ] Add and verify worked examples, classwork, evaluation answers and marking guidance.',
    '- [ ] Check time allocation, learner age suitability and prerequisite knowledge.',
    '- [ ] Adapt activities for the available classroom resources and learners who need additional support.',
    '- [ ] Review the source reference and ensure this note does not reproduce substantial protected curriculum text.',
    '',
    '## Source reference',
    curriculumTitle + ' — ' + curriculumVersion + ', page ' + (page || 'not identified') + '.',
    sourceUrl,
    '',
    '**Draft status:** Private structured draft — teacher review required.',
    '**Generator:** LessonNest curriculum-first structured template v1. This is not AI-generated and is not an NERDC-issued or NERDC-endorsed lesson note.',
  ].join('\n')
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  }

  const match = typeof req.headers?.authorization === 'string'
    ? req.headers.authorization.match(/^Bearer\\s+(.+)$/i) : null
  if (!match?.[1]) return res.status(401).json({ ok: false, error: 'Administrator sign-in is required.' })

  let adminUid = ''
  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1], true)
    if (decoded.admin !== true) return res.status(403).json({ ok: false, error: 'Administrator access is required.' })
    adminUid = decoded.uid
  } catch {
    return res.status(401).json({ ok: false, error: 'Your administrator session is invalid or has expired.' })
  }

  const curriculumId = clean(req.body?.curriculumId, 180)
  const entryIndex = Number(req.body?.entryIndex)
  const term = clean(req.body?.term, 30)
  const week = Number(req.body?.week)
  const duration = Number(req.body?.duration)

  if (!curriculumId || !Number.isInteger(entryIndex) || entryIndex < 0) {
    return res.status(400).json({ ok: false, error: 'Choose an approved curriculum and one of its indexed topics.' })
  }
  if (!['First Term', 'Second Term', 'Third Term'].includes(term)) {
    return res.status(400).json({ ok: false, error: 'Choose a valid school term.' })
  }
  if (!Number.isInteger(week) || week < 1 || week > 20) {
    return res.status(400).json({ ok: false, error: 'Enter a week between 1 and 20.' })
  }
  if (!Number.isInteger(duration) || duration < 20 || duration > 120) {
    return res.status(400).json({ ok: false, error: 'Lesson duration must be between 20 and 120 minutes.' })
  }

  try {
    const db = getFirebaseAdminDb()
    const snapshot = await db.collection('curriculumStandards').doc(curriculumId).get()
    if (!snapshot.exists) return res.status(404).json({ ok: false, error: 'The selected curriculum record was not found.' })

    const curriculum = snapshot.data() || {}
    if (curriculum.reviewStatus !== 'approved') {
      return res.status(409).json({ ok: false, error: 'Verify and approve this NERDC curriculum record before creating lesson notes from it.' })
    }

    const entries = Array.isArray(curriculum.entries) ? curriculum.entries : []
    const entry = entries[entryIndex]
    if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) {
      return res.status(404).json({ ok: false, error: 'The selected curriculum topic is no longer available. Refresh the curriculum library.' })
    }

    const topic = clean(entry.text, 260)
    const className = clean(curriculum.className, 20)
    const subject = clean(curriculum.subject, 100)
    if (!className || !subject) {
      return res.status(422).json({ ok: false, error: 'The selected curriculum record is missing its class or subject.' })
    }

    const objectives = objectiveLines(topic, subject)
    const title = 'Lesson Note: ' + topic.slice(0, 130)
    const contentMarkdown = makeLessonNote({
      className,
      subject,
      term,
      week,
      duration,
      topic,
      entryType: clean(entry.type || 'Curriculum item', 80),
      page: Number(entry.page || 0),
      curriculumTitle: clean(curriculum.title, 180),
      curriculumVersion: clean(curriculum.curriculumVersion, 140),
      sourceUrl: clean(curriculum.sourceUrl, 1000),
      objectives,
    })

    const draftRef = db.collection('teachingDrafts').doc()
    await draftRef.set({
      title,
      className,
      subject,
      term,
      week,
      durationMinutes: duration,
      kind: 'Curriculum-first lesson note',
      generationMode: 'curriculum_first_structured_v1',
      status: 'draft_for_teacher_review',
      contentMarkdown,
      objectives,
      curriculumTopic: topic,
      curriculumEntryIndex: entryIndex,
      curriculumEntryType: clean(entry.type || 'Curriculum item', 80),
      curriculumPage: Number(entry.page || 0),
      curriculumId,
      curriculumVersion: clean(curriculum.curriculumVersion, 140),
      curriculumReviewNote: clean(curriculum.reviewNote, 500),
      curriculumSourceUrl: clean(curriculum.sourceUrl, 1000),
      alignmentMethod: 'selected directly from administrator-approved imported curriculum; teacher verification required',
      reviewStatus: 'teacher_review_required',
      generatedBy: 'LessonNest curriculum-first structured template v1',
      createdBy: adminUid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    return res.status(201).json({
      ok: true,
      draftId: draftRef.id,
      title,
      contentMarkdown,
      message: 'A private curriculum-first lesson-note draft was created. Complete and verify the subject explanation, examples, evaluation answers and marking guide before classroom use.',
    })
  } catch (error) {
    return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : 'The curriculum lesson note could not be created.' })
  }
}
