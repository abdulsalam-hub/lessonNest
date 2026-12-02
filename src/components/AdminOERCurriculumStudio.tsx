import { useEffect, useMemo, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { ArrowUpRight, BookOpenCheck, FileSearch, RefreshCw, WandSparkles, AlertCircle, CheckCircle2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { getFirebaseServices } from '../lib/firebase'

type OERBook = {
  id: string
  title: string
  sourceProvider?: string
  isOpenLicensed?: boolean
  className: string
  subject: string
  term: string
  licenseCode?: string
  licenseReviewStatus?: string
  verifiedLicenseIdentifier?: string
  curriculumSource?: {
    name?: string
    version?: string
    url?: string
    landingUrl?: string
    fetchStatus?: string
    implementationNote?: string
  }
}

type Chapter = { index: number; title: string; page: number }
type CurriculumSource = {
  name: string
  version: string
  url: string
  landingUrl: string
  fetchStatus: string
  implementationNote: string
  notice: string
}
type Mapping = {
  chapterIndex: number
  chapterTitle: string
  alignment: 'strong' | 'partial' | 'unmatched'
  curriculumTheme: string
  curriculumTopic: string
  officialOutcome: string
  evidenceQuote: string
  rationale: string
  confidence: number
  gaps: string[]
  suggestedLessonFocus: string
}

const classes = ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3']
const terms = ['First Term', 'Second Term', 'Third Term']

export default function AdminOERCurriculumStudio() {
  const { user } = useAuth()
  const [books, setBooks] = useState<OERBook[]>([])
  const [bookReload, setBookReload] = useState(0)
  const [resourceId, setResourceId] = useState('')
  const [className, setClassName] = useState('SS1')
  const [subject, setSubject] = useState('Mathematics')
  const [term, setTerm] = useState('First Term')
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [source, setSource] = useState<CurriculumSource | null>(null)
  const [curriculumText, setCurriculumText] = useState('')
  const [mappings, setMappings] = useState<Mapping[]>([])
  const [loadingBooks, setLoadingBooks] = useState(true)
  const [analysing, setAnalysing] = useState(false)
  const [mappingNow, setMappingNow] = useState(false)
  const [generating, setGenerating] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const selectedBook = useMemo(() => books.find((book) => book.id === resourceId), [books, resourceId])

  useEffect(() => {
    let active = true
    async function loadBooks() {
      setLoadingBooks(true)
      try {
        const { db } = getFirebaseServices()
        const snapshot = await getDocs(collection(db, 'resources'))
        const rows = snapshot.docs
          .map((entry) => ({ ...entry.data(), id: entry.id } as OERBook))
          .filter((entry) => entry.isOpenLicensed !== false && Boolean(entry.sourceProvider === 'Open Textbook Library'))
          .sort((a, b) => a.title.localeCompare(b.title))
        if (active) {
          setBooks(rows)
          if (!resourceId && rows.length) {
            setResourceId(rows[0].id)
            setClassName(rows[0].className || 'SS1')
            setSubject(rows[0].subject || 'Mathematics')
            setTerm(rows[0].term || 'First Term')
          }
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not load imported textbooks.')
      } finally {
        if (active) setLoadingBooks(false)
      }
    }
    void loadBooks()
    return () => { active = false }
  }, [bookReload])

  async function postAction(payload: Record<string, unknown>) {
    if (!user) throw new Error('Your administrator session has expired. Sign in again.')
    const token = await user.getIdToken()
    const response = await fetch('/api/oer-curriculum-studio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(payload),
    })
    const result = await response.json() as any
    if (!response.ok || !result.ok) throw new Error(result.error || 'The curriculum studio could not complete this step.')
    return result
  }

  function changeBook(value: string) {
    const book = books.find((entry) => entry.id === value)
    setResourceId(value)
    if (book) {
      setClassName(book.className || 'SS1')
      setSubject(book.subject || 'Mathematics')
      setTerm(book.term || 'First Term')
    }
    setChapters([])
    setSource(null)
    setCurriculumText('')
    setMappings([])
    setError('')
    setMessage('')
  }

  async function analyseTextbook() {
    setError('')
    setMessage('')
    setChapters([])
    setMappings([])
    if (!resourceId) {
      setError('Import an open textbook first.')
      return
    }
    setAnalysing(true)
    try {
      const result = await postAction({ action: 'analyse', resourceId, className, subject, term })
      setChapters(result.chapters || [])
      setSource(result.curriculumSource || null)
      setCurriculumText(result.curriculumText || '')
      setMessage(result.notice || 'Textbook analysis completed.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not extract textbook chapters.')
    } finally {
      setAnalysing(false)
    }
  }

  async function mapCurriculum() {
    setError('')
    setMessage('')
    setMappings([])
    if (!curriculumText.trim()) {
      setError('Paste the relevant NERDC subject themes, topics or learning outcomes first.')
      return
    }
    setMappingNow(true)
    try {
      const result = await postAction({
        action: 'map',
        resourceId,
        className,
        subject,
        term,
        curriculumText,
        curriculumSourceName: source?.name || selectedBook?.curriculumSource?.name,
        curriculumSourceUrl: source?.url || selectedBook?.curriculumSource?.url,
        curriculumVersion: source?.version || selectedBook?.curriculumSource?.version,
      })
      const mapped = result.curriculumMapping?.mappings || []
      setMappings(mapped)
      setMessage('Curriculum mapping completed. Check every theme, topic and evidence note before creating teaching materials.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not map chapters to the curriculum.')
    } finally {
      setMappingNow(false)
    }
  }

  async function generateLesson(mapping: Mapping) {
    setError('')
    setMessage('')
    setGenerating(mapping.chapterIndex)
    try {
      const result = await postAction({ action: 'generate', resourceId, chapterIndex: mapping.chapterIndex })
      setMessage(result.message || ('Draft created: ' + result.title + ' · ' + result.resourceId))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate this lesson note.')
    } finally {
      setGenerating(null)
    }
  }

  return (
    <section className="oer-curriculum-studio" aria-labelledby="oer-curriculum-studio-title">
      <div className="admin-section-heading">
        <div>
          <span className="overline">TEXTBOOK-TO-TEACHING WORKFLOW</span>
          <h2 id="oer-curriculum-studio-title">Curriculum & lesson studio</h2>
          <p>Extract the textbook structure, compare it with official Nigerian curriculum evidence and create editable lesson-note drafts.</p>
        </div>
        <button type="button" className="button outline small" onClick={() => setBookReload((value) => value + 1)} disabled={loadingBooks}><RefreshCw size={13}/> Refresh textbooks</button>
      </div>

      <div className="oer-studio-explainer">
        <BookOpenCheck size={20}/>
        <div>
          <b>From open textbook to classroom-ready draft</b>
          <p>LessonNest reads text-based PDFs, looks up the NERDC class curriculum page, maps chapters against the curriculum text you provide, then drafts one lesson note at a time. Every generated resource stays private until you review and publish it.</p>
        </div>
      </div>

      <div className="oer-studio-controls">
        <label>Imported open textbook
          <select value={resourceId} onChange={(event) => changeBook(event.target.value)} disabled={loadingBooks || !books.length}>
            {loadingBooks ? <option>Loading imported textbooks…</option> : !books.length ? <option value="">No imported open textbooks yet</option> : books.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
          </select>
        </label>
        <label>Target class<select value={className} onChange={(event) => setClassName(event.target.value)}>{classes.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label>Subject<input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={80}/></label>
        <label>Academic term<select value={term} onChange={(event) => setTerm(event.target.value)}>{terms.map((value) => <option key={value}>{value}</option>)}</select></label>
      </div>

      {selectedBook && (
        <div className="oer-studio-book-status">
          <span>Textbook licence: <b>{selectedBook.verifiedLicenseIdentifier || selectedBook.licenseCode || 'Not recorded'}</b></span>
          <span>Rights review: <b>{selectedBook.licenseReviewStatus === 'approved' ? 'Approved' : 'Pending in Resource Management'}</b></span>
        </div>
      )}

      <button className="button primary" type="button" onClick={() => void analyseTextbook()} disabled={analysing || loadingBooks || !resourceId}>
        {analysing ? <><RefreshCw size={15} className="admin-spin"/> Extracting and checking NERDC…</> : <><FileSearch size={15}/> Extract chapters & find curriculum</>}
      </button>

      {source && (
        <div className="oer-studio-source">
          <div><b>{source.name}</b><small>{source.version}</small><a href={source.url} target="_blank" rel="noreferrer">Open selected class curriculum <ArrowUpRight size={13}/></a><a href={source.landingUrl} target="_blank" rel="noreferrer">NERDC curriculum index <ArrowUpRight size={13}/></a></div>
          <p>{source.notice}</p>
          <small className="oer-studio-implementation-note">{source.implementationNote}</small>
        </div>
      )}

      {chapters.length > 0 && (
        <div className="oer-studio-chapters">
          <div className="discovery-results-head"><div><h3>Extracted chapter outline</h3><p>{chapters.length} chapter headings found · page references are estimates from the PDF text layer.</p></div></div>
          <div className="oer-studio-chapter-list">
            {chapters.map((chapter) => <div key={chapter.index}><span>{String(chapter.index + 1).padStart(2, '0')}</span><b>{chapter.title}</b><small>PDF page {chapter.page}</small></div>)}
          </div>
        </div>
      )}

      {source && (
        <div className="oer-studio-curriculum">
          <div><b>NERDC curriculum evidence</b><p>LessonNest tries to read the official class page. Where the portal requires interactive selection or sign-in, open the NERDC page above and paste the relevant subject themes, topics and learning outcomes here.</p></div>
          <textarea rows={7} value={curriculumText} onChange={(event) => setCurriculumText(event.target.value)} placeholder="Paste the exact NERDC subject theme, topic and learning-outcome section here. Include class and subject headings where available."/>
          <small>Only the text in this box is used as curriculum evidence. Do not paste an entire copyrighted textbook or a complete curriculum document.</small>
          <button className="button primary" type="button" onClick={() => void mapCurriculum()} disabled={mappingNow || !chapters.length || curriculumText.trim().length < 100}>
            {mappingNow ? <><RefreshCw size={15} className="admin-spin"/> Mapping chapter topics…</> : <><WandSparkles size={15}/> Map chapters to Nigerian curriculum</>}
          </button>
        </div>
      )}

      {mappings.length > 0 && (
        <div className="oer-studio-mappings">
          <div className="discovery-results-head"><div><h3>Chapter-to-curriculum matches</h3><p>AI suggestions based on the exact evidence above. Verify the class, subject and curriculum edition before use.</p></div></div>
          {mappings.map((mapping) => (
            <article className="oer-studio-match" key={mapping.chapterIndex}>
              <div className="oer-studio-match-top">
                <b>{mapping.chapterTitle}</b>
                <span className={'oer-studio-match-badge match-' + mapping.alignment}>{mapping.alignment === 'strong' ? 'Strong match' : mapping.alignment === 'partial' ? 'Partial match' : 'No supported match'}</span>
              </div>
              {(mapping.curriculumTheme || mapping.curriculumTopic) && <p><b>Curriculum:</b> {[mapping.curriculumTheme, mapping.curriculumTopic].filter(Boolean).join(' · ')}</p>}
              {mapping.officialOutcome && <p><b>Outcome:</b> {mapping.officialOutcome}</p>}
              {mapping.evidenceQuote && <blockquote>{mapping.evidenceQuote}</blockquote>}
              <p>{mapping.rationale}</p>
              <small>Confidence estimate: {Math.round(mapping.confidence * 100)}% · This is an AI estimate, not NERDC approval.</small>
              {mapping.gaps?.length > 0 && <small>Gaps to check: {mapping.gaps.join('; ')}</small>}
              <div className="oer-studio-match-actions">
                {mapping.alignment !== 'unmatched' ? (
                  <button className="button outline small" type="button" disabled={generating !== null} onClick={() => void generateLesson(mapping)}>
                    {generating === mapping.chapterIndex ? <><RefreshCw size={13} className="admin-spin"/> Drafting lesson…</> : <><WandSparkles size={13}/> Generate lesson-note draft</>}
                  </button>
                ) : <span><AlertCircle size={14}/> Resolve curriculum gaps before generating.</span>}
              </div>
            </article>
          ))}
        </div>
      )}

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {message && <p className="auth-feedback success" role="status"><CheckCircle2 size={15}/> {message}</p>}

      <div className="oer-studio-footer"><AlertCircle size={16}/><span>Scanned/image-only PDFs are not OCR-processed. The AI key must be configured on Vercel. Generated notes inherit the source textbook licence and remain free open-resource drafts pending licence, curriculum and teaching-quality review.</span></div>
    </section>
  )
}
