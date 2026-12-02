import { FieldValue } from 'firebase-admin/firestore'
import { PDFParse } from 'pdf-parse'
import { getFirebaseAdminAuth, getFirebaseAdminDb } from '../server/firebaseAdmin.js'

export const config = { maxDuration: 60 }

const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_CURRICULUM_CHARS = 24000
const AI_MODEL = 'gemini-3.8-flash'
const VALID_CLASSES = ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3']
const VALID_TERMS = ['First Term', 'Second Term', 'Third Term']

type PageText = { num: number; text: string }
type Chapter = { index: number; title: string; page: number; excerpt: string }

function sendError(res: any, status: number, error: string) {
  return res.status(status).json({ ok: false, error })
}

function cleanText(value: string): string {
  return value
    .replace(/\u0000/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function htmlToText(html: string): string {
  return cleanText(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>'))
}

function curriculumForClass(className: string) {
  const number = Number(className.replace(/[^0-9]/g, ''))
  const isJunior = className.startsWith('JSS')
  const url = isJunior
    ? 'https://lmis.nerdcportals.com.ng/jss_' + number
    : 'https://lmis.nerdcportals.com.ng/sss_' + number
  const landingUrl = isJunior
    ? 'https://nerdc.gov.ng/content_manager/new_curriculum_home.html'
    : 'https://nerdc.gov.ng/content_manager/new_senior_curriculum_home.html'
  return {
    name: isJunior ? 'NERDC Revised Basic Education Curriculum' : 'NERDC Revised Senior Secondary Education Curriculum',
    version: 'Revised national curriculum (2025/2026 publication)',
    url,
    landingUrl,
    implementationNote: 'The Federal Ministry of Education/NERDC published revised subject offerings and stated that implementation begins with the first class in each three-year cycle (Primary 1, Primary 4, JSS1 and SS1). Confirm the applicable school cohort and current implementation year before approving this match.',
  }
}

async function fetchCurriculum(className: string) {
  const source = curriculumForClass(className)
  try {
    const response = await fetch(source.url, {
      headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': 'LessonNest/1.0 (curriculum reference; https://lessonnest.vercel.app)' },
      signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) return { ...source, text: '', fetchStatus: 'unavailable', notice: 'The official class page did not return readable curriculum text. Open the NERDC source and paste the relevant subject topics or learning outcomes below.' }
    const html = await response.text()
    if (html.length > 2 * 1024 * 1024) return { ...source, text: '', fetchStatus: 'too_large', notice: 'The official curriculum page is too large for automatic extraction. Paste the relevant section below.' }
    const text = htmlToText(html).slice(0, MAX_CURRICULUM_CHARS)
    const looksLikeLogin = /log\s*in|sign\s*in|password|teacher e.?id|student e.?id/i.test(text.slice(0, 1200)) && text.length < 1800
    if (text.length < 180 || looksLikeLogin) {
      return { ...source, text: '', fetchStatus: 'interactive_or_restricted', notice: 'NERDC links to an interactive curriculum page. LessonNest could not read the selected subject topics automatically; paste the official topic/content section below.' }
    }
    return { ...source, text, fetchStatus: 'retrieved', notice: 'Text was retrieved from the linked NERDC class page. Check that it contains the selected subject before mapping.' }
  } catch {
    return { ...source, text: '', fetchStatus: 'unavailable', notice: 'The NERDC class page could not be fetched from the server. Open the official source and paste the applicable topic/content section below.' }
  }
}

function safePublisherUrl(value: string): URL {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('The source PDF URL is not a safe HTTPS address.')
  const host = url.hostname.toLowerCase()
  const allowed = host === 'open.umn.edu' || host.endsWith('.umn.edu') || host.endsWith('.edu') ||
    host.endsWith('.org') || host.endsWith('.community') || host === 'pressbooks.pub' || host.endsWith('.pressbooks.pub')
  if (!allowed || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('The publisher domain is not approved for automatic text extraction. Open the PDF manually instead.')
  }
  return url
}

async function downloadPdf(url: URL): Promise<Uint8Array> {
  let current = url
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    if (current.origin !== url.origin || current.protocol !== 'https:') throw new Error('A cross-site PDF redirect was blocked.')
    const response = await fetch(current, {
      redirect: 'manual',
      headers: { Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.1', 'User-Agent': 'LessonNest/1.0 (licensed OER analysis; https://lessonnest.vercel.app)' },
      signal: AbortSignal.timeout(22000),
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location || redirects === 4) throw new Error('The publisher PDF redirect could not be completed.')
      const next = new URL(location, current)
      if (next.origin !== url.origin || next.protocol !== 'https:') throw new Error('A cross-site PDF redirect was blocked.')
      current = next
      continue
    }
    if (!response.ok || !response.body) throw new Error('The publisher PDF is not currently downloadable (HTTP ' + response.status + ').')
    const size = Number(response.headers.get('content-length') || 0)
    if (size > MAX_PDF_BYTES) throw new Error('The PDF is larger than the 20 MB analysis limit.')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_PDF_BYTES) {
        await reader.cancel()
        throw new Error('The PDF is larger than the 20 MB analysis limit.')
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    if (Buffer.from(bytes.slice(0, 5)).toString('ascii') !== '%PDF-') throw new Error('The publisher link did not return a valid PDF.')
    return bytes
  }
  throw new Error('The publisher redirect limit was exceeded.')
}

function findChapters(pages: PageText[]): Chapter[] {
  const candidates: Array<{ title: string; page: number; lineIndex: number; lines: string[] }> = []
  const chapterHeading = /^\s*(chapter|unit|module|lesson|part)\s+([0-9]{1,3}|[ivxlcdm]+)\s*[:.\-–—]?\s*(.{0,100})$/i

  for (const page of pages) {
    const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].replace(/\s+/g, ' ')
      const match = line.match(chapterHeading)
      if (!match) continue
      let title = (match[3] || '').replace(/[.·_\-–—]+$/g, '').trim()
      if (!title && lines[i + 1] && lines[i + 1].length <= 100) title = lines[i + 1]
      const fullTitle = (match[1] + ' ' + match[2] + (title ? ': ' + title : '')).slice(0, 140)
      candidates.push({ title: fullTitle, page: page.num, lineIndex: i, lines })
    }
  }

  const unique = new Map<string, { title: string; page: number; lineIndex: number; lines: string[] }>()
  for (const candidate of candidates) {
    const key = candidate.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const previous = unique.get(key)
    // Contents pages often repeat chapter headings; prefer the later body occurrence.
    if (!previous || (candidate.page > 8 && previous.page <= 8)) unique.set(key, candidate)
  }

  const selected = [...unique.values()].sort((a, b) => a.page - b.page).slice(0, 40)
  return selected.map((entry, index) => {
    const pagePosition = pages.findIndex((page) => page.num === entry.page)
    const excerpt = pages.slice(Math.max(0, pagePosition), Math.max(0, pagePosition) + 2)
      .map((page) => page.text)
      .join('\n')
      .slice(0, 3200)
    return { index, title: entry.title, page: entry.page, excerpt }
  })
}

function parseJson(text: string): any {
  const cleaned = text.trim().replace(/^\uFEFF/, '').replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '')
  return JSON.parse(cleaned)
}

async function callGemini(apiKey: string, prompt: string, maxOutputTokens = 6000): Promise<any> {
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + AI_MODEL + ':generateContent?key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(52000),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    const message = response.status === 429
      ? 'The free AI request limit has been reached. Wait until the provider quota resets, then try again.'
      : response.status === 400
        ? 'The AI provider rejected the request. Check the configured model and API key.'
        : 'The AI curriculum service is temporarily unavailable (HTTP ' + response.status + ').'
    throw new Error(message + (body.includes('API_KEY_INVALID') ? ' The Gemini API key is invalid.' : ''))
  }
  const payload = await response.json() as any
  const output = payload?.candidates?.[0]?.content?.parts?.map((part: any) => part.text || '').join('').trim()
  if (!output) throw new Error('The AI service returned an empty response. Try again with fewer chapters or a shorter curriculum excerpt.')
  return parseJson(output)
}

function validateRequest(req: any, res: any) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    sendError(res, 405, 'Method not allowed.')
    return false
  }
  return true
}

export default async function handler(req: any, res: any) {
  if (!validateRequest(req, res)) return
  const authorization = req.headers?.authorization
  const match = typeof authorization === 'string' ? authorization.match(/^Bearer\s+(.+)$/i) : null
  if (!match?.[1]) return sendError(res, 401, 'Administrator sign-in is required.')

  let adminUid = ''
  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1], true)
    if (decoded.admin !== true) return sendError(res, 403, 'Administrator access is required.')
    adminUid = decoded.uid
  } catch {
    return sendError(res, 401, 'Your administrator session is invalid or has expired.')
  }

  const action = String(req.body?.action || '')
  const resourceId = String(req.body?.resourceId || '').trim()
  if (!resourceId || resourceId.length > 180) return sendError(res, 400, 'Select an imported textbook first.')
  const db = getFirebaseAdminDb()
  const resourceRef = db.collection('resources').doc(resourceId)
  const resourceSnapshot = await resourceRef.get()
  if (!resourceSnapshot.exists) return sendError(res, 404, 'The imported textbook could not be found.')
  const resource = resourceSnapshot.data() || {}
  if (resource.isOpenLicensed !== true || resource.sourceProvider !== 'Open Textbook Library') {
    return sendError(res, 403, 'This workflow only analyses an imported Open Textbook Library textbook.')
  }

  if (action === 'analyse') {
    const className = String(req.body?.className || resource.className || '')
    const subject = String(req.body?.subject || resource.subject || '').trim()
    const term = String(req.body?.term || resource.term || '')
    if (!VALID_CLASSES.includes(className) || !subject || subject.length > 80 || !VALID_TERMS.includes(term)) {
      return sendError(res, 400, 'Choose a valid class, subject and term before analysing the textbook.')
    }
    if (!resource.sourceFileUrl) return sendError(res, 422, 'This imported record has no original publisher PDF URL to analyse.')
    let pdfBytes: Uint8Array
    try {
      pdfBytes = await downloadPdf(safePublisherUrl(String(resource.sourceFileUrl)))
    } catch (error) {
      return sendError(res, 422, error instanceof Error ? error.message : 'The original publisher PDF could not be downloaded.')
    }

    let pages: PageText[] = []
    let pageCount = 0
    try {
      const parser = new PDFParse({ data: pdfBytes })
      try {
        const result = await parser.getText({ first: 1, last: 320 })
        pageCount = Number(result.total || result.pages?.length || 0)
        pages = (result.pages || []).map((page: any) => ({ num: Number(page.num), text: String(page.text || '') }))
      } finally {
        await parser.destroy()
      }
    } catch {
      return sendError(res, 422, 'The PDF could not be read as a text-based document. It may be encrypted, damaged or scanned. OCR is not enabled in this free workflow.')
    }

    const combinedText = pages.map((page) => page.text).join('\n')
    if (combinedText.replace(/\s/g, '').length < 150) {
      return sendError(res, 422, 'No usable text was found in this PDF. It may be image-scanned; this version of LessonNest does not run paid OCR.')
    }
    const chapters = findChapters(pages)
    const curriculum = await fetchCurriculum(className)
    const now = FieldValue.serverTimestamp()
    const analysis = {
      pageCount,
      pagesRead: pages.length,
      textCharacters: combinedText.length,
      chapters,
      chapterCount: chapters.length,
      needsManualReview: chapters.length === 0,
      extractedAt: now,
      parser: 'pdf-parse',
    }
    await resourceRef.update({
      className,
      subject,
      term,
      oerAnalysis: analysis,
      curriculumSource: {
        name: curriculum.name,
        version: curriculum.version,
        url: curriculum.url,
        landingUrl: curriculum.landingUrl,
        fetchStatus: curriculum.fetchStatus,
        implementationNote: curriculum.implementationNote,
        retrievedAt: now,
      },
      ...(curriculum.text ? { curriculumEvidenceText: curriculum.text } : {}),
      updatedAt: now,
    })
    return res.status(200).json({
      ok: true,
      pageCount,
      chapters: chapters.map(({ excerpt, ...chapter }) => chapter),
      curriculumSource: {
        name: curriculum.name,
        version: curriculum.version,
        url: curriculum.url,
        landingUrl: curriculum.landingUrl,
        fetchStatus: curriculum.fetchStatus,
        implementationNote: curriculum.implementationNote,
        notice: curriculum.notice,
      },
      curriculumText: curriculum.text,
      notice: chapters.length
        ? chapters.length + ' chapter heading(s) extracted. Check the page numbers and titles before mapping.'
        : 'Text was extracted, but no clear chapter headings were detected. This PDF may use an unusual contents layout; add chapter titles manually before mapping.',
    })
  }

  if (action === 'map') {
    const className = String(req.body?.className || resource.className || '')
    const subject = String(req.body?.subject || resource.subject || '').trim()
    const term = String(req.body?.term || resource.term || '')
    const curriculumText = cleanText(String(req.body?.curriculumText || resource.curriculumEvidenceText || '')).slice(0, MAX_CURRICULUM_CHARS)
    const chapters = Array.isArray(resource.oerAnalysis?.chapters) ? resource.oerAnalysis.chapters as Chapter[] : []
    if (!VALID_CLASSES.includes(className) || !subject || !VALID_TERMS.includes(term)) return sendError(res, 400, 'Choose a valid class, subject and term.')
    if (!chapters.length) return sendError(res, 422, 'No chapters were extracted. Enter a chapter list or use a text-based PDF before mapping.')
    if (curriculumText.length < 100) return sendError(res, 422, 'The NERDC page did not provide enough subject detail. Paste at least one relevant official theme, topic or learning-outcome section into the curriculum box.')
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) return sendError(res, 503, 'The AI mapping service is not configured yet. Add a Gemini API key as GEMINI_API_KEY in Vercel Project Settings → Environment Variables, then redeploy. The key is free to create in Google AI Studio; keep it server-side.')
    const chapterInput = chapters.slice(0, 30).map((chapter) => ({
      index: chapter.index,
      title: chapter.title,
      page: chapter.page,
      sourceExcerpt: String(chapter.excerpt || '').slice(0, 900),
    }))
    const prompt = [
      'You are a careful Nigerian curriculum mapping assistant for LessonNest.',
      'Use ONLY the curriculum text included below as official curriculum evidence. Do not invent a NERDC theme, topic, strand, learning outcome, class requirement, term sequence or standard.',
      'A textbook chapter may be related to a curriculum topic without being fully aligned. Mark it partial or unmatched where appropriate. Strong means the curriculum text clearly covers the same concept at the selected class level.',
      'Preserve exact curriculum topic/theme names where they appear in the evidence. Keep inferred teacher suggestions clearly separate from official wording.',
      'The class is ' + className + ', subject is ' + subject + ', term is ' + term + '.',
      'Return JSON only with shape: {"mappings":[{"chapterIndex":0,"chapterTitle":"...","alignment":"strong|partial|unmatched","curriculumTheme":"exact text or empty","curriculumTopic":"exact text or empty","officialOutcome":"exact curriculum outcome if present, otherwise empty","evidenceQuote":"short exact evidence quote, max 22 words","rationale":"...","confidence":0.0,"gaps":["..."],"suggestedLessonFocus":"..."}],"overallNotes":["..."]}.',
      'Use a numeric confidence from 0 to 1. Do not treat the textbook as proof that a topic is in the Nigerian curriculum.',
      'TEXTBOOK CHAPTERS: ' + JSON.stringify(chapterInput),
      'CURRICULUM SOURCE: ' + JSON.stringify(resource.curriculumSource || curriculumForClass(className)),
      'CURRICULUM TEXT: ' + curriculumText,
    ].join('\n\n')
    let mapping: any
    try {
      mapping = await callGemini(apiKey, prompt, 5500)
    } catch (error) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Curriculum mapping failed.')
    }
    if (!Array.isArray(mapping.mappings)) return sendError(res, 502, 'The AI returned an invalid curriculum map. Try again.')
    const safeMappings = mapping.mappings
      .filter((entry: any) => Number.isInteger(Number(entry.chapterIndex)) && chapters.some((chapter) => chapter.index === Number(entry.chapterIndex)))
      .slice(0, 30)
      .map((entry: any) => ({
        chapterIndex: Number(entry.chapterIndex),
        chapterTitle: String(entry.chapterTitle || '').slice(0, 180),
        alignment: ['strong', 'partial', 'unmatched'].includes(entry.alignment) ? entry.alignment : 'unmatched',
        curriculumTheme: String(entry.curriculumTheme || '').slice(0, 180),
        curriculumTopic: String(entry.curriculumTopic || '').slice(0, 180),
        officialOutcome: String(entry.officialOutcome || '').slice(0, 500),
        evidenceQuote: String(entry.evidenceQuote || '').slice(0, 300),
        rationale: String(entry.rationale || '').slice(0, 700),
        confidence: Math.max(0, Math.min(1, Number(entry.confidence) || 0)),
        gaps: Array.isArray(entry.gaps) ? entry.gaps.slice(0, 8).map((value: unknown) => String(value).slice(0, 240)) : [],
        suggestedLessonFocus: String(entry.suggestedLessonFocus || '').slice(0, 240),
      }))
    const now = FieldValue.serverTimestamp()
    const source = {
      ...(resource.curriculumSource || curriculumForClass(className)),
      name: String(req.body?.curriculumSourceName || resource.curriculumSource?.name || curriculumForClass(className).name),
      url: String(req.body?.curriculumSourceUrl || resource.curriculumSource?.url || curriculumForClass(className).url),
      version: String(req.body?.curriculumVersion || resource.curriculumSource?.version || curriculumForClass(className).version),
    }
    const curriculumMapping = {
      className,
      subject,
      term,
      source,
      model: AI_MODEL,
      mappings: safeMappings,
      overallNotes: Array.isArray(mapping.overallNotes) ? mapping.overallNotes.slice(0, 10).map((value: unknown) => String(value).slice(0, 300)) : [],
      mappedAt: now,
      mappedBy: adminUid,
      reviewStatus: 'pending',
    }
    await resourceRef.update({
      className,
      subject,
      term,
      curriculumEvidenceText: curriculumText,
      curriculumSource: source,
      curriculumMapping,
      updatedAt: now,
    })
    return res.status(200).json({ ok: true, curriculumMapping })
  }

  if (action === 'generate') {
    const chapterIndex = Number(req.body?.chapterIndex)
    const chapters = Array.isArray(resource.oerAnalysis?.chapters) ? resource.oerAnalysis.chapters as Chapter[] : []
    const chapter = chapters.find((entry) => entry.index === chapterIndex)
    const mappings = Array.isArray(resource.curriculumMapping?.mappings) ? resource.curriculumMapping.mappings : []
    const mapping = mappings.find((entry: any) => Number(entry.chapterIndex) === chapterIndex)
    if (!chapter || !mapping) return sendError(res, 404, 'Select a chapter that has a saved curriculum match.')
    if (!['strong', 'partial'].includes(mapping.alignment)) return sendError(res, 422, 'This chapter has no supported curriculum match. Do not generate a Nigerian-aligned lesson from an unmatched chapter.')
    if (resource.licenseReviewStatus !== 'approved' || !resource.verifiedLicenseIdentifier) {
      return sendError(res, 409, 'Review and approve the original textbook licence in Resource Management before creating an adapted teaching resource.')
    }
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) return sendError(res, 503, 'The AI writing service is not configured. Add GEMINI_API_KEY in Vercel Project Settings → Environment Variables, then redeploy.')
    const prompt = [
      'Create an original, classroom-ready Nigerian secondary-school lesson note for LessonNest.',
      'Use the textbook excerpt as a factual reference only. Do not copy paragraphs or reproduce long passages. Explain ideas in fresh teacher-friendly language and create original examples.',
      'Use the curriculum evidence below to scope the note. Never invent official learning outcomes. Include the supplied curriculum topic and quote only the short evidence provided.',
      'Use Nigerian classroom context where suitable (Naira, local measurements, Nigerian places, everyday school/community examples), but do not force examples where they do not fit the subject.',
      'Write at an age-appropriate level for ' + resource.className + '. This is one approximately 40-minute lesson for ' + resource.term + ' in ' + resource.subject + '.',
      'Return JSON only with this shape: {"title":"...","durationMinutes":40,"learningObjectives":["..."],"previousKnowledge":"...","keyVocabulary":[{"term":"...","meaning":"..."}],"instructionalMaterials":["..."],"lessonIntroduction":"...","presentationSteps":[{"stage":"Step 1","teacherActivities":["..."],"learnerActivities":["..."],"timeMinutes":8}],"contentSections":[{"heading":"...","explanation":"...","workedExample":"...","localExample":"..."}],"assessmentQuestions":["..."],"answerGuide":["..."],"assignment":["..."],"differentiation":"...","teacherReference":"..."}',
      'Make objectives observable and measurable. Include at least 3 objectives, 3 presentation steps, 2 content sections, 5 evaluation questions and 2 assignments.',
      'TEXTBOOK CHAPTER: ' + chapter.title + ' (publisher PDF page ' + chapter.page + ')',
      'TEXTBOOK EXCERPT: ' + String(chapter.excerpt || '').slice(0, 3000),
      'CURRICULUM MATCH: ' + JSON.stringify(mapping),
      'CURRICULUM EVIDENCE: ' + String(resource.curriculumEvidenceText || '').slice(0, 7000),
      'SOURCE LICENCE: ' + String(resource.verifiedLicenseIdentifier || resource.licenseCode),
    ].join('\n\n')
    let generated: any
    try {
      generated = await callGemini(apiKey, prompt, 6500)
    } catch (error) {
      return sendError(res, 502, error instanceof Error ? error.message : 'Lesson drafting failed.')
    }
    const arrays = ['learningObjectives', 'instructionalMaterials', 'assessmentQuestions', 'answerGuide', 'assignment']
    for (const key of arrays) if (!Array.isArray(generated[key])) generated[key] = []
    if (!generated.title || !generated.contentSections || !Array.isArray(generated.contentSections)) {
      return sendError(res, 502, 'The AI returned an incomplete lesson note. Please generate it again.')
    }
    const generatedContent = {
      title: String(generated.title).slice(0, 180),
      durationMinutes: Math.min(120, Math.max(20, Number(generated.durationMinutes) || 40)),
      learningObjectives: generated.learningObjectives.slice(0, 8).map((value: unknown) => String(value).slice(0, 400)),
      previousKnowledge: String(generated.previousKnowledge || '').slice(0, 1200),
      keyVocabulary: Array.isArray(generated.keyVocabulary) ? generated.keyVocabulary.slice(0, 12).map((entry: any) => ({ term: String(entry.term || '').slice(0, 100), meaning: String(entry.meaning || '').slice(0, 360) })) : [],
      instructionalMaterials: generated.instructionalMaterials.slice(0, 12).map((value: unknown) => String(value).slice(0, 200)),
      lessonIntroduction: String(generated.lessonIntroduction || '').slice(0, 1600),
      presentationSteps: Array.isArray(generated.presentationSteps) ? generated.presentationSteps.slice(0, 6).map((entry: any) => ({
        stage: String(entry.stage || '').slice(0, 100),
        teacherActivities: Array.isArray(entry.teacherActivities) ? entry.teacherActivities.slice(0, 6).map((value: unknown) => String(value).slice(0, 320)) : [],
        learnerActivities: Array.isArray(entry.learnerActivities) ? entry.learnerActivities.slice(0, 6).map((value: unknown) => String(value).slice(0, 320)) : [],
        timeMinutes: Math.max(1, Math.min(40, Number(entry.timeMinutes) || 5)),
      })) : [],
      contentSections: generated.contentSections.slice(0, 8).map((entry: any) => ({
        heading: String(entry.heading || '').slice(0, 160),
        explanation: String(entry.explanation || '').slice(0, 2200),
        workedExample: String(entry.workedExample || '').slice(0, 1200),
        localExample: String(entry.localExample || '').slice(0, 800),
      })),
      assessmentQuestions: generated.assessmentQuestions.slice(0, 10).map((value: unknown) => String(value).slice(0, 500)),
      answerGuide: generated.answerGuide.slice(0, 10).map((value: unknown) => String(value).slice(0, 500)),
      assignment: generated.assignment.slice(0, 8).map((value: unknown) => String(value).slice(0, 500)),
      differentiation: String(generated.differentiation || '').slice(0, 1200),
      teacherReference: String(generated.teacherReference || '').slice(0, 800),
    }
    const now = FieldValue.serverTimestamp()
    const attributionText = String(resource.attributionText || '')
    const draft = {
      title: generatedContent.title,
      subject: resource.subject,
      className: resource.className,
      term: resource.term,
      curriculum: 'NERDC curriculum alignment — administrator review required',
      state: '',
      kind: 'Lesson notes',
      price: 0,
      description: 'AI-assisted original lesson note aligned to ' + String(mapping.curriculumTopic || chapter.title) + '. Review the curriculum source, lesson accuracy and attribution before publishing.',
      topics: [String(mapping.curriculumTopic || chapter.title)],
      status: 'draft',
      isOpenLicensed: true,
      distributionPolicy: 'free_open',
      licenseCode: resource.licenseCode || '',
      licenseName: resource.licenseName || '',
      licenseUrl: resource.licenseUrl || '',
      licenseTerms: resource.licenseTerms || '',
      licenseReviewStatus: 'pending',
      curriculumReviewStatus: 'pending',
      contentReviewStatus: 'pending',
      verifiedLicenseIdentifier: resource.verifiedLicenseIdentifier || '',
      attributionText,
      sourceUrl: resource.sourceUrl || '',
      catalogueUrl: resource.catalogueUrl || '',
      sourceProvider: resource.sourceProvider || 'Open Textbook Library',
      sourceId: resource.sourceId || '',
      derivedFromResourceId: resourceId,
      derivedFromTitle: resource.title || '',
      sourceChapterTitle: chapter.title,
      sourceChapterPage: chapter.page,
      generatedContent,
      curriculumMapping: {
        className: resource.className,
        subject: resource.subject,
        source: resource.curriculumMapping.source,
        match: mapping,
        reviewStatus: 'pending',
      },
      curriculumSourceUrl: resource.curriculumMapping.source?.url || resource.curriculumSource?.url || '',
      curriculumEdition: resource.curriculumMapping.source?.version || resource.curriculumSource?.version || '',
      generatedByModel: AI_MODEL,
      generatedBy: adminUid,
      generatedAt: now,
      createdAt: now,
      updatedAt: now,
    }
    const draftRef = await db.collection('resources').add(draft)
    return res.status(200).json({
      ok: true,
      resourceId: draftRef.id,
      title: draft.title,
      message: 'A structured lesson note has been saved as a private draft. Review its licence, curriculum evidence and teaching content in Resource Management before publishing.',
    })
  }

  return sendError(res, 400, 'Unknown curriculum studio action.')
}
