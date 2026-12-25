import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { collection, doc, getDocs, serverTimestamp, updateDoc } from 'firebase/firestore'
import { BookOpenCheck, FileSearch, GraduationCap, Link2, RefreshCw, Save, Search, Sparkles, Target } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { getFirebaseServices } from '../lib/firebase'

type CurriculumRecord = {
  id: string
  title: string
  className: string
  subject: string
  curriculumVersion: string
  sourceUrl: string
  pageCount?: number
  extractedEntryCount?: number
  reviewStatus?: string
  reviewNote?: string
  entries?: Array<{ page: number; text: string; type: string }>
  importedAt?: { toMillis?: () => number } | null
}

type TextbookRecord = {
  id: string
  title: string
  className: string
  subject: string
  term: string
  sourceProvider?: string
  sourceId?: string
  derivedFromResourceId?: string
  isOpenLicensed?: boolean
  importedAt?: { toMillis?: () => number } | null
  createdAt?: { toMillis?: () => number } | null
}

type CatalogueLink = { subject: string; title: string; url: string }
type MatchOption = { entryIndex: number; text: string; type: string; page: number; score: number }
type MappedChapter = {
  chapterIndex: number
  title: string
  page: number
  excerpt: string
  matches: MatchOption[]
  bestScore: number
}
type TeachingDraft = {
  id: string
  title: string
  className: string
  subject: string
  term: string
  status: string
  contentMarkdown: string
  generationMode?: string
  textbookResourceId?: string
  createdAt?: { toMillis?: () => number } | null
}

async function readApiPayload<T>(response: Response): Promise<T> {
  const raw = await response.text()
  try {
    return JSON.parse(raw) as T
  } catch {
    const preview = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
    throw new Error(
      response.ok
        ? 'The server returned an unreadable response. Please try again.'
        : 'LessonNest server error (' + response.status + '). ' + (preview || 'The server did not return details.')
    )
  }
}

const classes = ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3']
const subjects = ['Mathematics', 'English Studies', 'English Language', 'Basic Science and Technology', 'Intermediate Science', 'Digital Technologies', 'Biology', 'Chemistry', 'Physics', 'Social and Citizenship Studies', 'Nigerian History', 'Islamic Studies', 'Government', 'Commerce', 'Agricultural Science', 'Computer Studies']

export default function AdminCurriculumStudio() {
  const { user } = useAuth()
  const [className, setClassName] = useState('SS1')
  const [subject, setSubject] = useState('Mathematics')
  const [year, setYear] = useState('2025')
  const [sourceUrl, setSourceUrl] = useState('')
  const [catalogueLinks, setCatalogueLinks] = useState<CatalogueLink[]>([])
  const [catalogueUrl, setCatalogueUrl] = useState('')
  const [catalogueNote, setCatalogueNote] = useState('')
  const [catalogueLoading, setCatalogueLoading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [curricula, setCurricula] = useState<CurriculumRecord[]>([])
  const [textbooks, setTextbooks] = useState<TextbookRecord[]>([])
  const [drafts, setDrafts] = useState<TeachingDraft[]>([])
  const [selectedTextbook, setSelectedTextbook] = useState('')
  const [selectedCurriculum, setSelectedCurriculum] = useState('')
  const [selectedCurriculumEntry, setSelectedCurriculumEntry] = useState('')
  const [lessonTerm, setLessonTerm] = useState('First Term')
  const [lessonWeek, setLessonWeek] = useState('1')
  const [lessonDuration, setLessonDuration] = useState('40')
  const [generatingCurriculumNote, setGeneratingCurriculumNote] = useState(false)
  const [mapping, setMapping] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [mapId, setMapId] = useState('')
  const [chapters, setChapters] = useState<MappedChapter[]>([])
  const [selectedMatches, setSelectedMatches] = useState<Record<number, number>>({})
  const [generating, setGenerating] = useState<number | null>(null)
  const [activeDraftId, setActiveDraftId] = useState('')
  const [draftTitle, setDraftTitle] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [draftSourceKind, setDraftSourceKind] = useState<'curriculum_first' | 'textbook_adapted'>('textbook_adapted')
  const [savingDraft, setSavingDraft] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const matchingTextbooks = useMemo(
    () => textbooks.filter((item) => item.className === className && item.subject.trim().toLowerCase() === subject.trim().toLowerCase()),
    [textbooks, className, subject],
  )

  async function loadWorkspace() {
    setLoading(true)
    try {
      const { db } = getFirebaseServices()
      const [curriculumSnapshot, resourceSnapshot, draftSnapshot] = await Promise.all([
        getDocs(collection(db, 'curriculumStandards')),
        getDocs(collection(db, 'resources')),
        getDocs(collection(db, 'teachingDrafts')),
      ])
      const curriculumRows = curriculumSnapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id } as CurriculumRecord))
      curriculumRows.sort((a, b) => (b.importedAt?.toMillis?.() ?? 0) - (a.importedAt?.toMillis?.() ?? 0))
      const resourceRows = resourceSnapshot.docs
        .map((entry) => ({ ...entry.data(), id: entry.id } as TextbookRecord))
        .filter((entry) => Boolean(entry.sourceProvider === 'Open Textbook Library' || entry.sourceId) && !entry.derivedFromResourceId)
      resourceRows.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
      const draftRows = draftSnapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id } as TeachingDraft))
      draftRows.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
      setCurricula(curriculumRows)
      setTextbooks(resourceRows)
      setDrafts(draftRows.slice(0, 30))
      if (!selectedTextbook && resourceRows.length) setSelectedTextbook(resourceRows[0].id)
      if (!selectedCurriculum && curriculumRows.length) setSelectedCurriculum(curriculumRows[0].id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load curriculum workspace. Check the latest Firestore rules.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadWorkspace() }, [])

  async function discoverCurriculum() {
    if (!user) return
    setError('')
    setMessage('')
    setCatalogueLinks([])
    setCatalogueLoading(true)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/curriculum-catalogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ className }),
      })
      const payload = await readApiPayload<{ ok?: boolean; error?: string; classUrl?: string; directoryUrl?: string; documents?: CatalogueLink[]; notice?: string }>(response)
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Could not search the NERDC curriculum catalogue.')
      setCatalogueLinks(payload.documents || [])
      setCatalogueUrl(payload.classUrl || payload.directoryUrl || '')
      setCatalogueNote(payload.notice || '')
      setMessage((payload.documents || []).length ? 'Official curriculum documents were found.' : 'Open the official catalogue and paste the PDF file address below.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The NERDC curriculum catalogue could not be searched.')
    } finally {
      setCatalogueLoading(false)
    }
  }

  async function importCurriculum(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user) return
    setError('')
    setMessage('')
    setImporting(true)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/curriculum-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ className, subject: subject.trim(), sourceUrl: sourceUrl.trim(), curriculumVersion: year }),
      })
      const payload = await readApiPayload<{ ok?: boolean; error?: string; message?: string; title?: string; curriculumId?: string }>(response)
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'The curriculum PDF could not be imported.')
      if (payload.curriculumId) {
        setSelectedCurriculum(payload.curriculumId)
        setSelectedCurriculumEntry('')
      }
      setMessage(payload.message || 'Curriculum indexed successfully.')
      setSourceUrl('')
      await loadWorkspace()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import the official curriculum PDF.')
    } finally {
      setImporting(false)
    }
  }

  async function reExtractChapters() {
    if (!user || !selectedTextbook) return
    setError('')
    setMessage('')
    setExtracting(true)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/oer-reextract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ resourceId: selectedTextbook }),
      })
      const payload = await readApiPayload<{ ok?: boolean; error?: string; message?: string }>(response)
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'The textbook chapters could not be extracted.')
      setMessage(payload.message || 'Chapter extraction completed. You can now map this book.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not extract the textbook chapters.')
    } finally {
      setExtracting(false)
    }
  }

  async function verifyCurriculum(item: CurriculumRecord) {
    if (!user) return
    const confirmed = window.confirm(
      'Have you opened the original NERDC PDF and confirmed that it is for ' +
      item.className + ' ' + item.subject + ', and that its publication year/version is ' +
      item.curriculumVersion + '? Do not approve if the cover page or contents are unclear.'
    )
    if (!confirmed) return
    const note = window.prompt('Record what you checked (for example: cover page confirms JSS1 Mathematics, revised 2025 edition).')?.trim()
    if (!note || note.length < 8) {
      setError('Enter a specific source-verification note before approving this curriculum document.')
      return
    }
    setError('')
    setMessage('')
    try {
      const { db } = getFirebaseServices()
      await updateDoc(doc(db, 'curriculumStandards', item.id), {
        reviewStatus: 'approved',
        reviewNote: note.slice(0, 500),
        reviewedBy: user.uid,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      setMessage('NERDC curriculum source verified. Chapter matching is now enabled for this document.')
      await loadWorkspace()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify this curriculum document.')
    }
  }

  async function generateCurriculumLessonNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !chosenCurriculum || chosenCurriculum.reviewStatus !== 'approved') {
      setError('Select an administrator-approved curriculum document first.')
      return
    }
    if (selectedCurriculumEntry === '') {
      setError('Choose one indexed curriculum topic or learning outcome.')
      return
    }

    setError('')
    setMessage('')
    setGeneratingCurriculumNote(true)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/curriculum-lesson-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          curriculumId: chosenCurriculum.id,
          entryIndex: Number(selectedCurriculumEntry),
          term: lessonTerm,
          week: Number(lessonWeek),
          duration: Number(lessonDuration),
        }),
      })
      const payload = await readApiPayload<{
        ok?: boolean
        error?: string
        draftId?: string
        title?: string
        contentMarkdown?: string
        message?: string
      }>(response)
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'The curriculum lesson note could not be generated.')
      setActiveDraftId(payload.draftId || '')
      setDraftTitle(payload.title || 'Lesson note')
      setDraftContent(payload.contentMarkdown || '')
      setDraftSourceKind('curriculum_first')
      setMessage(payload.message || 'A private curriculum-first lesson-note draft has been created.')
      await loadWorkspace()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a lesson note from this curriculum topic.')
    } finally {
      setGeneratingCurriculumNote(false)
    }
  }

  async function mapChapters() {
    if (!user || !selectedTextbook || !selectedCurriculum) return
    setError('')
    setMessage('')
    setMapping(true)
    setChapters([])
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/curriculum-map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ resourceId: selectedTextbook, curriculumId: selectedCurriculum }),
      })
      const payload = await readApiPayload<{ ok?: boolean; error?: string; mapId?: string; chapters?: MappedChapter[]; notice?: string }>(response)
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'The chapter mapping could not be completed.')
      const results = payload.chapters || []
      setMapId(payload.mapId || '')
      setChapters(results)
      const defaults: Record<number, number> = {}
      results.forEach((chapter) => { if (chapter.matches[0]) defaults[chapter.chapterIndex] = chapter.matches[0].entryIndex })
      setSelectedMatches(defaults)
      setMessage(payload.notice || 'Chapter mapping completed. Review the suggested matches.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not map the textbook chapters.')
    } finally {
      setMapping(false)
    }
  }

  async function generatePack(chapter: MappedChapter) {
    if (!user || !mapId) return
    const matchIndex = selectedMatches[chapter.chapterIndex]
    if (matchIndex === undefined) {
      setError('Choose a curriculum match for this chapter first.')
      return
    }
    setError('')
    setMessage('')
    setGenerating(chapter.chapterIndex)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/teaching-draft-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ mapId, chapterIndex: chapter.chapterIndex, matchIndex }),
      })
      const payload = await readApiPayload<{ ok?: boolean; error?: string; draftId?: string; title?: string; contentMarkdown?: string; message?: string }>(response)
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'The teaching pack could not be generated.')
      setActiveDraftId(payload.draftId || '')
      setDraftSourceKind('textbook_adapted')
      setDraftTitle(payload.title || 'Teaching pack')
      setDraftContent(payload.contentMarkdown || '')
      setMessage(payload.message || 'Draft created. Review and edit it before use.')
      await loadWorkspace()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the teaching pack draft.')
    } finally {
      setGenerating(null)
    }
  }

  async function convertDraftToResource() {
    if (!user || !activeDraftId) {
      setError('Generate or open a saved teaching-pack draft first.')
      return
    }
    setError('')
    setMessage('')
    const saved = await saveDraft()
    if (!saved) return
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/teaching-draft-to-resource', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ draftId: activeDraftId }),
      })
      const payload = await readApiPayload<{ ok?: boolean; error?: string; resourceId?: string; message?: string }>(response)
      if (!response.ok || !payload.ok) {
        if (payload.resourceId) setMessage('This teaching pack is already in Resource Management as draft ' + payload.resourceId + '.')
        else throw new Error(payload.error || 'The resource draft could not be created.')
      } else {
        setMessage(payload.message || 'The teaching pack was added to Resource Management as a draft.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a resource draft.')
    }
  }

  async function openDraft(draft: TeachingDraft) {
    setError('')
    setMessage('')
    setActiveDraftId(draft.id)
    setDraftSourceKind(draft.generationMode === 'curriculum_first_structured_v1' || !draft.textbookResourceId ? 'curriculum_first' : 'textbook_adapted')
    setDraftTitle(draft.title)
    setDraftContent(draft.contentMarkdown || '')
  }

  async function saveDraft(): Promise<boolean> {
    if (!activeDraftId) return false
    setSavingDraft(true)
    setError('')
    setMessage('')
    try {
      const { db } = getFirebaseServices()
      await updateDoc(doc(db, 'teachingDrafts', activeDraftId), {
        title: draftTitle.trim() || 'Untitled teaching pack',
        contentMarkdown: draftContent,
        updatedAt: serverTimestamp(),
        reviewStatus: 'teacher_review_required',
      })
      setMessage('Your teaching-pack draft has been saved.')
      await loadWorkspace()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the teaching-pack draft.')
      return false
    } finally {
      setSavingDraft(false)
    }
  }

  const chosenBook = textbooks.find((item) => item.id === selectedTextbook)
  const chosenCurriculum = curricula.find((item) => item.id === selectedCurriculum)
  const chosenCurriculumEntry = selectedCurriculumEntry === '' ? undefined : chosenCurriculum?.entries?.[Number(selectedCurriculumEntry)]

  return (
    <section className="curriculum-studio" aria-labelledby="curriculum-studio-title">
      <div className="admin-section-heading">
        <div>
          <span className="overline">NERDC CURRICULUM INTELLIGENCE</span>
          <h2 id="curriculum-studio-title">Curriculum & teaching studio</h2>
          <p>Find official Nigerian curriculum PDFs, index their topics and outcomes, match textbook chapters, and prepare editable classroom packs.</p>
        </div>
        <button type="button" className="button outline small" onClick={() => void loadWorkspace()} disabled={loading}><RefreshCw size={13}/> Refresh studio</button>
      </div>

      <div className="curriculum-studio-notice">
        <BookOpenCheck size={19}/>
        <div><b>Start with the Nigerian curriculum, not a textbook.</b><span>Create a private lesson-note draft directly from an approved curriculum topic. Version 1 uses structured templates, not an AI model; teachers must complete and verify subject explanations, worked examples and marking guides.</span></div>
      </div>

      <div className="curriculum-studio-grid">
        <div className="curriculum-studio-panel">
          <div className="curriculum-studio-heading"><span className="overline">STEP 1</span><h3>Find the official curriculum</h3><p>Choose a class and search the NERDC class catalogue.</p></div>
          <div className="curriculum-fields">
            <label>Class<select value={className} onChange={(event) => { setClassName(event.target.value); setCatalogueLinks([]) }}>{classes.map((value) => <option key={value}>{value}</option>)}</select></label>
            <label>Subject<input value={subject} onChange={(event) => setSubject(event.target.value)} list="curriculum-subject-options" maxLength={100}/><datalist id="curriculum-subject-options">{subjects.map((value) => <option key={value} value={value}/>)}</datalist></label>
          </div>
          <button className="button outline" type="button" onClick={() => void discoverCurriculum()} disabled={catalogueLoading}>
            {catalogueLoading ? <><RefreshCw size={14} className="admin-spin"/> Finding official documents…</> : <><Search size={14}/> Find NERDC curriculum</>}
          </button>
          {catalogueNote && <p className="curriculum-catalogue-note">{catalogueNote}</p>}
          {catalogueUrl && <a className="curriculum-source-link" href={catalogueUrl} target="_blank" rel="noreferrer">Open official NERDC class catalogue <Link2 size={13}/></a>}
          {catalogueLinks.length > 0 && <div className="curriculum-source-list">{catalogueLinks.map((item) => <button key={item.url} type="button" onClick={() => { setSubject(item.subject); setSourceUrl(item.url) }}><span>{item.subject}</span><small>Use this official PDF</small></button>)}</div>}
          <form className="curriculum-import-form" onSubmit={importCurriculum}>
            <label>Official PDF address<input required type="url" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://lmis.nerdcportals.com.ng/sss_1/necurrdc/6.pdf"/></label>
            <label>Publication year<input value={year} onChange={(event) => setYear(event.target.value)} pattern="\d{4}(-\d{4})?" required maxLength={9}/></label>
            <button className="button primary" type="submit" disabled={importing || !sourceUrl.trim()}>
              {importing ? <><RefreshCw size={14} className="admin-spin"/> Extracting curriculum…</> : <><FileSearch size={14}/> Import and index curriculum</>}
            </button>
          </form>
        </div>

        <div className="curriculum-studio-panel">
          <div className="curriculum-studio-heading"><span className="overline">CURRICULUM LIBRARY</span><h3>Imported official documents</h3><p>Private records used for chapter matching.</p></div>
          {loading ? <p className="admin-list-state">Loading curriculum documents…</p> : curricula.length ? (
            <div className="curriculum-record-list">{curricula.map((item) => <button type="button" className={selectedCurriculum === item.id ? 'curriculum-record selected' : 'curriculum-record'} key={item.id} onClick={() => { setSelectedCurriculum(item.id); setSelectedCurriculumEntry(''); setClassName(item.className); setSubject(item.subject) }}><span><b>{item.className} · {item.subject}</b><small>{item.curriculumVersion} · {item.extractedEntryCount || 0} indexed items</small></span><span className={'curriculum-record-state ' + (item.reviewStatus === 'approved' ? 'approved' : 'pending')}>{item.reviewStatus === 'approved' ? 'Source verified' : 'Review pending'}</span></button>)}</div>
          ) : <div className="admin-list-state"><FileSearch size={23}/><b>No curriculum PDFs imported yet</b><span>Find an official NERDC document above, then import its PDF link.</span></div>}
          {chosenCurriculum && <div className="curriculum-selected-source"><b>Selected document: {chosenCurriculum.title}</b><a className="curriculum-source-link" href={chosenCurriculum.sourceUrl} target="_blank" rel="noreferrer">Open imported NERDC PDF <Link2 size={13}/></a>{chosenCurriculum.reviewStatus === 'approved' ? <p>Verification note: {chosenCurriculum.reviewNote || 'Verified by administrator.'}</p> : <button type="button" className="button outline small" onClick={() => void verifyCurriculum(chosenCurriculum)}>Verify class, subject & version</button>}</div>}
          <a className="curriculum-source-link" href="https://nerdc.gov.ng/content_manager/new_curriculum_home.html" target="_blank" rel="noreferrer">NERDC revised Basic Education curriculum <Link2 size={13}/></a>
          <a className="curriculum-source-link" href="https://nerdc.gov.ng/content_manager/new_senior_curriculum_home.html" target="_blank" rel="noreferrer">NERDC revised Senior Secondary curriculum <Link2 size={13}/></a>
        </div>
      </div>

      <div className="curriculum-studio-panel curriculum-first-panel">
        <div className="curriculum-studio-heading">
          <span className="overline">STEP 2 · CURRICULUM-FIRST</span>
          <h3>Create a lesson note directly from the curriculum</h3>
          <p>No textbook is required. Choose one indexed topic from your approved NERDC document to create a structured, editable teaching draft.</p>
        </div>
        {!chosenCurriculum ? (
          <div className="curriculum-empty"><BookOpenCheck size={22}/><span>Import and select a curriculum document first.</span></div>
        ) : chosenCurriculum.reviewStatus !== 'approved' ? (
          <div className="curriculum-empty"><BookOpenCheck size={22}/><span>This curriculum document must be verified and approved before lesson-note generation.</span></div>
        ) : !chosenCurriculum.entries?.length ? (
          <div className="curriculum-empty"><BookOpenCheck size={22}/><span>No indexed curriculum entries are available in this record. Re-import a readable official curriculum PDF.</span></div>
        ) : (
          <form className="curriculum-first-form" onSubmit={(event) => void generateCurriculumLessonNote(event)}>
            <div className="curriculum-first-summary">
              <b>{chosenCurriculum.title}</b>
              <span>{chosenCurriculum.className} · {chosenCurriculum.subject} · {chosenCurriculum.curriculumVersion}</span>
              <small>{chosenCurriculum.entries.length} indexed curriculum entries · source verification approved</small>
            </div>
            <label>Curriculum topic or indexed learning outcome
              <select value={selectedCurriculumEntry} onChange={(event) => setSelectedCurriculumEntry(event.target.value)} required>
                <option value="">Choose a topic from the approved curriculum</option>
                {chosenCurriculum.entries.map((entry, index) => (
                  <option key={index} value={index}>Page {entry.page || '—'} · {entry.text.slice(0, 170)}</option>
                ))}
              </select>
            </label>
            {chosenCurriculumEntry && <p className="curriculum-catalogue-note">Selected curriculum evidence (page {chosenCurriculumEntry.page || 'not identified'}): {chosenCurriculumEntry.text}</p>}
            <div className="curriculum-first-fields">
              <label>School term<select value={lessonTerm} onChange={(event) => setLessonTerm(event.target.value)}><option>First Term</option><option>Second Term</option><option>Third Term</option></select></label>
              <label>Week number<input type="number" min="1" max="20" value={lessonWeek} onChange={(event) => setLessonWeek(event.target.value)} required/></label>
              <label>Lesson duration (minutes)<select value={lessonDuration} onChange={(event) => setLessonDuration(event.target.value)}><option value="30">30 minutes</option><option value="35">35 minutes</option><option value="40">40 minutes</option><option value="60">60 minutes</option><option value="80">80 minutes</option></select></label>
            </div>
            <div className="curriculum-first-disclaimer">
              This version creates a structured teaching draft from the selected curriculum topic. It does not invent verified subject explanations, worked examples or answer keys; those sections are clearly marked for teacher completion and review.
            </div>
            <button className="button primary" type="submit" disabled={generatingCurriculumNote || !selectedCurriculumEntry}>
              {generatingCurriculumNote ? <><RefreshCw size={14} className="admin-spin"/> Creating lesson-note draft…</> : <><Sparkles size={14}/> Create lesson-note draft</>}
            </button>
          </form>
        )}
      </div>

      <div className="curriculum-studio-panel curriculum-mapping-panel">
        <div className="curriculum-studio-heading"><span className="overline">STEP 3 · OPTIONAL</span><h3>Map supplementary textbook chapters to the curriculum</h3><p>Only imported textbooks with an extracted chapter outline appear here.</p></div>
        <div className="curriculum-mapping-controls">
          <label>Textbook<select value={selectedTextbook} onChange={(event) => setSelectedTextbook(event.target.value)}><option value="">Choose an imported textbook</option>{matchingTextbooks.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.className}</option>)}</select></label>
          <label>NERDC curriculum<select value={selectedCurriculum} onChange={(event) => { setSelectedCurriculum(event.target.value); setSelectedCurriculumEntry('') }}><option value="">Choose an imported curriculum</option>{curricula.filter((item) => item.className === (chosenBook?.className || className) && item.subject.toLowerCase() === (chosenBook?.subject || subject).toLowerCase()).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
          <div className="curriculum-map-actions">
            <button className="button outline" type="button" onClick={() => void reExtractChapters()} disabled={extracting || !selectedTextbook}>
              {extracting ? <><RefreshCw size={14} className="admin-spin"/> Extracting…</> : <><FileSearch size={14}/> Extract chapters</>}
            </button>
            <button className="button primary" type="button" onClick={() => void mapChapters()} disabled={mapping || !selectedTextbook || !selectedCurriculum || chosenCurriculum?.reviewStatus !== 'approved'}>
              {mapping ? <><RefreshCw size={14} className="admin-spin"/> Mapping chapters…</> : <><Target size={14}/> Match chapters</>}
            </button>
          </div>
        </div>
        {chosenBook && <p className="curriculum-catalogue-note">Selected: {chosenBook.title} · {chosenBook.className} · {chosenBook.subject}. Choose a curriculum from the same class and subject.</p>}
        {chapters.length > 0 && <div className="curriculum-match-list">
          {chapters.map((chapter) => <article className="curriculum-match-card" key={chapter.chapterIndex}>
            <div className="curriculum-match-title"><div><span>TEXTBOOK CHAPTER · PAGE {chapter.page || '—'}</span><b>{chapter.title}</b></div><span>{Math.round(chapter.bestScore * 100)}% top match</span></div>
            {chapter.matches.length ? <><label>Suggested NERDC topic / outcome<select value={selectedMatches[chapter.chapterIndex] ?? chapter.matches[0].entryIndex} onChange={(event) => setSelectedMatches((current) => ({ ...current, [chapter.chapterIndex]: Number(event.target.value) }))}>{chapter.matches.map((item) => <option key={item.entryIndex} value={item.entryIndex}>{item.text} · p.{item.page || '—'} · {Math.round(item.score * 100)}%</option>)}</select></label><p className="curriculum-match-evidence">Curriculum evidence: {chapter.matches.find((item) => item.entryIndex === (selectedMatches[chapter.chapterIndex] ?? chapter.matches[0].entryIndex))?.text}</p><button className="button outline small" type="button" onClick={() => void generatePack(chapter)} disabled={generating !== null}>{generating === chapter.chapterIndex ? <><RefreshCw size={13} className="admin-spin"/> Preparing pack…</> : <><Sparkles size={13}/> Build teaching pack draft</>}</button></> : <p className="curriculum-catalogue-note">No strong topic-language match was found. Check the curriculum PDF and add a manual mapping before generating resources.</p>}
          </article>)}
        </div>}
        {!chapters.length && !loading && <div className="curriculum-empty"><BookOpenCheck size={23}/><span>Choose a textbook and its matching curriculum, then run the chapter matcher.</span></div>}
      </div>

      <div className="curriculum-studio-panel curriculum-draft-panel">
        <div className="curriculum-studio-heading"><span className="overline">STEP 4</span><h3>Editable lesson-note and teaching-pack drafts</h3><p>Curriculum-first notes and optional textbook-supported teaching packs are saved privately here for teacher editing and review.</p></div>
        {activeDraftId ? <div className="curriculum-draft-editor">
          <label>Draft title<input value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)}/></label>
          <label>Teaching pack content (Markdown)<textarea value={draftContent} onChange={(event) => setDraftContent(event.target.value)} rows={20}/></label>
          <div className="curriculum-draft-actions"><button className="button primary" type="button" onClick={() => void saveDraft()} disabled={savingDraft}>{savingDraft ? 'Saving…' : <><Save size={14}/> Save edits</>}</button>{draftSourceKind === 'textbook_adapted' ? <><button className="button outline" type="button" onClick={() => void convertDraftToResource()} disabled={!activeDraftId}><BookOpenCheck size={14}/> Create Resource draft</button><span>Textbook-derived drafts require verified source licensing before conversion.</span></> : <span>Curriculum-first drafts remain private in this version. PDF export and publication workflow will be added after teacher review and source-rights checks.</span>}</div>
        </div> : <div className="curriculum-empty"><Sparkles size={22}/><span>Generate a teaching pack from a matched chapter, or open a previous draft below.</span></div>}
        {drafts.length > 0 && <div className="curriculum-saved-drafts"><b>Recent teaching packs</b>{drafts.map((draft) => <button type="button" key={draft.id} onClick={() => void openDraft(draft)} className={activeDraftId === draft.id ? 'selected' : ''}><span>{draft.title}</span><small>{draft.className} · {draft.subject} · {draft.status}</small></button>)}</div>}
      </div>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {message && <p className="auth-feedback success" role="status">{message}</p>}
      <div className="curriculum-studio-footer"><GraduationCap size={16}/><span>These are internal drafts. Verify textbook facts, curriculum year, learning outcomes, age suitability, source attribution and teaching sequence before sharing with teachers or publishing. Scanned PDFs may require OCR, which is not enabled in this version.</span></div>
    </section>
  )
}
