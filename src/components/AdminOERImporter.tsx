import { useState, type FormEvent } from 'react'
import { BookOpen, CheckCircle2, DownloadCloud, ExternalLink, FileCheck2, FileSearch, RefreshCw, Search, ShieldAlert } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

type OERResult = {
  id: string
  textbookId: number
  provider: string
  title: string
  authors: string[]
  description: string
  publishedDate: string
  publisherName: string
  sourceUrl: string
  previewUrl: string
  publisherUrl: string
  licenseCode: string
  licenseName: string
  licenseCatalogLabel: string
  licenseUrl: string
  licenseTerms: string
  licenseVersionKnown: boolean
  subjects: string[]
  hasPdfFormat: boolean
  hasDirectPdfLink: boolean
  importEligible: boolean
}

const classes = ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3']
const terms = ['First Term', 'Second Term', 'Third Term']

export default function AdminOERImporter() {
  const { user } = useAuth()
  const [className, setClassName] = useState('SS1')
  const [subject, setSubject] = useState('Mathematics')
  const [term, setTerm] = useState('First Term')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<OERResult[]>([])
  const [imported, setImported] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(false)
  const [importingId, setImportingId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function searchOER(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setMessage('')
    setResults([])
    if (query.trim().length < 2) {
      setError('Enter a topic or a subject to search the open textbook catalogue.')
      return
    }
    if (!user) {
      setError('Please sign in again before searching.')
      return
    }

    setLoading(true)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/oer-search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ query: query.trim() }),
      })
      const payload = await response.json() as {
        ok?: boolean
        error?: string
        results?: OERResult[]
        notice?: string
      }
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || 'The open textbook search could not be completed.')
      }
      setResults(payload.results || [])
      setMessage(payload.notice || 'Search completed.')
      if (!(payload.results || []).length) {
        setMessage('No matching CC BY, CC BY-SA or CC0 PDF records were returned. Try a broader topic.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not search the Open Textbook Library.')
    } finally {
      setLoading(false)
    }
  }

  async function importAsDraft(item: OERResult) {
    if (!user) {
      setError('Please sign in again before importing.')
      return
    }
    setError('')
    setMessage('')
    setImportingId(item.textbookId)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/oer-import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({
          textbookId: item.textbookId,
          className,
          subject: subject.trim(),
          term,
        }),
      })
      const payload = await response.json() as {
        ok?: boolean
        error?: string
        message?: string
        resourceId?: string
        title?: string
        licenseCode?: string
        extractedChapters?: number
      }
      if (!response.ok || !payload.ok) {
        throw new Error(
          payload.error || 'Could not import this textbook.' +
          (payload.resourceId ? ' Existing draft: ' + payload.resourceId : ''),
        )
      }
      setImported((current) => ({ ...current, [item.textbookId]: payload.resourceId || 'imported' }))
      setMessage(payload.message || ('The open textbook has been imported as a draft. ' + (payload.extractedChapters || 0) + ' chapter heading(s) extracted.'))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The textbook could not be imported.')
    } finally {
      setImportingId(null)
    }
  }

  return (
    <section className="oer-importer" aria-labelledby="oer-importer-title">
      <div className="admin-section-heading">
        <div>
          <span className="overline">CONTROLLED OPEN-RESOURCE IMPORT</span>
          <h2 id="oer-importer-title">Import open textbooks</h2>
          <p>Find reusable open textbooks, securely download the publisher PDF, extract its chapter outline and prepare a private LessonNest draft.</p>
        </div>
        <span className="discovery-count"><FileCheck2 size={15}/> Licence screened</span>
      </div>

      <div className="oer-importer-warning">
        <ShieldAlert size={20}/>
        <div>
          <b>Open textbooks are usually supplementary, not ready-made Nigerian schemes or lesson notes.</b>
          <span>Imported files remain private drafts. You must inspect the publisher’s licence and attribution, and check the content against the selected Nigerian class and curriculum before publishing. Open-licensed material must remain free to access; do not place it behind a paid download restriction.</span>
        </div>
      </div>

      <form className="oer-search-form" onSubmit={searchOER}>
        <div className="oer-search-fields">
          <label>Search topic or subject<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. algebra, biology, computer science" required/></label>
          <label>LessonNest subject<input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Mathematics" required maxLength={80}/></label>
          <label>Target class<select value={className} onChange={(event) => setClassName(event.target.value)}>{classes.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label>Term<select value={term} onChange={(event) => setTerm(event.target.value)}>{terms.map((value) => <option key={value}>{value}</option>)}</select></label>
        </div>
        <button className="button primary" type="submit" disabled={loading}>
          {loading ? <><RefreshCw size={15} className="admin-spin"/> Searching open textbooks…</> : <><Search size={15}/> Find reusable PDFs</>}
        </button>
      </form>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {message && <p className="auth-feedback success" role="status">{message}</p>}

      {results.length > 0 && (
        <div className="oer-results">
          <div className="discovery-results-head">
            <div><h3>Licence-screened results</h3><p>{results.length} Open Textbook Library record(s) matched your search.</p></div>
            <span>PDF format recorded by publisher</span>
          </div>
          <div className="oer-result-list">
            {results.map((item) => (
              <article className="oer-result-card" key={item.textbookId}>
                <div className="oer-result-icon"><BookOpen size={23}/></div>
                <div className="oer-result-content">
                  <div className="oer-result-topline"><span className="oer-provider">{item.provider}</span><span className="oer-license-badge">{item.licenseCode}</span></div>
                  <h3>{item.title}</h3>
                  <p className="oer-authors">{item.authors.join('; ') || 'Author not listed'}{item.publishedDate ? ' · ' + item.publishedDate : ''}{item.publisherName ? ' · ' + item.publisherName : ''}</p>
                  {item.description && <p className="oer-description">{item.description}</p>}
                  <p className="oer-license-name">{item.licenseName}</p>
                  <p className="oer-license-terms">{item.licenseTerms}</p>
                  <div className="oer-result-meta">
                    <span><CheckCircle2 size={13}/> Catalogue label: {item.licenseCatalogLabel}</span>
                    <span><FileCheck2 size={13}/>{item.hasDirectPdfLink ? 'Direct PDF link listed' : 'PDF listed; publisher page will be checked'}</span>
                    <span><ShieldAlert size={13}/> Publisher notice still needs review</span>
                  </div>
                  <div className="oer-result-actions">
                    <a href={item.previewUrl} target="_blank" rel="noreferrer">Inspect publisher page <ExternalLink size={13}/></a>
                    <a href={item.sourceUrl} target="_blank" rel="noreferrer">Open catalogue record <ExternalLink size={13}/></a>
                    {imported[item.textbookId] ? (
                      <span className="oer-imported-state"><CheckCircle2 size={14}/> Imported draft · {imported[item.textbookId]}</span>
                    ) : (
                      <button type="button" className="button primary small" onClick={() => void importAsDraft(item)} disabled={importingId !== null}>
                        {importingId === item.textbookId ? <><RefreshCw size={13} className="admin-spin"/> Downloading PDF…</> : <><DownloadCloud size={14}/> Import as draft</>}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      <div className="oer-importer-footer">
        <FileSearch size={16}/>
        <span>Only Open Textbook Library entries labelled Attribution (CC BY), Attribution-ShareAlike (CC BY-SA) or No Rights Reserved (CC0) are eligible. Commercial restrictions, unknown licences, non-PDF records and cross-site file redirects are not imported.</span>
      </div>
    </section>
  )
}
