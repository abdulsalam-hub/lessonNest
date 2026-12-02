import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  addDoc, collection, deleteDoc, doc, getDocs, serverTimestamp, updateDoc,
} from 'firebase/firestore'
import { ArrowUpRight, BookOpen, CheckCircle2, ExternalLink, FileSearch, Library, RefreshCw, Search, ShieldAlert, Trash2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { getFirebaseServices } from '../lib/firebase'

type DiscoveryResult = {
  id: string
  provider: 'Google Books' | 'Open Library'
  title: string
  authors: string[]
  description: string
  publishedDate: string
  sourceUrl: string
  previewUrl: string
  coverUrl: string
  subjects: string[]
  accessLabel: string
  rightsStatus: 'unverified'
}

type QueueItem = {
  id: string
  title: string
  provider: string
  sourceUrl: string
  authors?: string[]
  className: string
  subject: string
  term: string
  reviewStatus: 'to_review' | 'reviewed'
  rightsStatus: 'unverified'
  createdAt?: { toMillis?: () => number } | null
}

const classes = ['JSS1', 'JSS2', 'JSS3', 'SS1', 'SS2', 'SS3']
const terms = ['First Term', 'Second Term', 'Third Term']
const googleSearch = (query: string) => 'https://www.google.com/search?q=' + encodeURIComponent(query)

export default function AdminResourceDiscovery() {
  const { user } = useAuth()
  const [className, setClassName] = useState('JSS1')
  const [subject, setSubject] = useState('Mathematics')
  const [term, setTerm] = useState('First Term')
  const [topic, setTopic] = useState('')
  const [results, setResults] = useState<DiscoveryResult[]>([])
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [savedIds, setSavedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [queueLoading, setQueueLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const searchPhrase = useMemo(
    () => ('Nigeria secondary school ' + className + ' ' + subject + ' ' + term + ' ' + topic.trim() + ' textbook learning material').replace(/\s+/g, ' ').trim(),
    [className, subject, term, topic],
  )

  const loadQueue = useCallback(async () => {
    setQueueLoading(true)
    try {
      const { db } = getFirebaseServices()
      const snapshot = await getDocs(collection(db, 'resourceCandidates'))
      const rows = snapshot.docs.map((entry) => ({
        ...entry.data(),
        id: entry.id,
      } as QueueItem))
      rows.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
      setQueue(rows)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the review queue.')
    } finally {
      setQueueLoading(false)
    }
  }, [])

  useEffect(() => { void loadQueue() }, [loadQueue])

  async function searchSources(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setMessage('')
    setResults([])
    if (searchPhrase.length < 3) {
      setError('Enter a subject or topic to search.')
      return
    }
    if (!user) {
      setError('Please sign in again before searching.')
      return
    }

    setLoading(true)
    try {
      const token = await user.getIdToken()
      const response = await fetch('/api/discover-resources', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ query: searchPhrase }),
      })
      const payload = await response.json() as {
        ok?: boolean
        error?: string
        results?: DiscoveryResult[]
        notice?: string
      }
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || 'Resource search is temporarily unavailable.')
      }
      setResults(payload.results || [])
      setMessage(payload.notice || 'Search complete.')
      if (!(payload.results || []).length) {
        setMessage('No matching records were found. Try a shorter topic or another subject.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not search learning resources.')
    } finally {
      setLoading(false)
    }
  }

  async function saveCandidate(item: DiscoveryResult) {
    if (!user) return
    setError('')
    setMessage('')
    try {
      const { db } = getFirebaseServices()
      await addDoc(collection(db, 'resourceCandidates'), {
        sourceId: item.id,
        title: item.title,
        provider: item.provider,
        authors: item.authors,
        description: item.description,
        publishedDate: item.publishedDate,
        sourceUrl: item.sourceUrl,
        previewUrl: item.previewUrl,
        coverUrl: item.coverUrl,
        subjects: item.subjects,
        accessLabel: item.accessLabel,
        className,
        subject,
        term,
        reviewStatus: 'to_review',
        rightsStatus: 'unverified',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      })
      setSavedIds((current) => [...current, item.id])
      setMessage('Saved to your review queue. Copyright and licence permission still need to be checked.')
      await loadQueue()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this reference.')
    }
  }

  async function saveManualSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    setError('')
    setMessage('')
    const form = new FormData(formElement)
    const title = String(form.get('manualTitle') || '').trim()
    const url = String(form.get('manualUrl') || '').trim()
    if (!title || !url) return
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'https:') throw new Error('Use a secure https:// source link.')
      if (!user) throw new Error('Please sign in again.')
      const { db } = getFirebaseServices()
      await addDoc(collection(db, 'resourceCandidates'), {
        title,
        provider: parsed.hostname,
        sourceUrl: parsed.toString(),
        previewUrl: parsed.toString(),
        className,
        subject,
        term,
        reviewStatus: 'to_review',
        rightsStatus: 'unverified',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      })
      formElement.reset()
      setMessage('Your link has been added to the review queue.')
      await loadQueue()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please enter a valid secure source link.')
    }
  }

  async function markReviewed(item: QueueItem) {
    try {
      const { db } = getFirebaseServices()
      await updateDoc(doc(db, 'resourceCandidates', item.id), {
        reviewStatus: 'reviewed',
        reviewedAt: serverTimestamp(),
        rightsStatus: 'unverified',
      })
      setMessage('Marked as reviewed. Licence permission remains unverified until you record and check it.')
      await loadQueue()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the review status.')
    }
  }

  async function removeCandidate(item: QueueItem) {
    if (!window.confirm('Remove "' + item.title + '" from the review queue?')) return
    try {
      const { db } = getFirebaseServices()
      await deleteDoc(doc(db, 'resourceCandidates', item.id))
      setQueue((current) => current.filter((entry) => entry.id !== item.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove this reference.')
    }
  }

  const sourceLinks = [
    { label: 'Nigerian curriculum', url: googleSearch('site:nerdc.org.ng ' + className + ' ' + subject + ' curriculum') },
    { label: 'Education ministry', url: googleSearch('site:education.gov.ng ' + subject + ' secondary education Nigeria') },
    { label: 'Open textbooks', url: googleSearch('site:openstax.org ' + subject + ' textbook') },
    { label: 'OER materials', url: googleSearch('site:oercommons.org ' + className + ' ' + subject) },
    { label: 'WAEC resources', url: googleSearch('site:waeconline.org.ng ' + subject + ' syllabus') },
  ]

  return (
    <section className="resource-discovery" aria-labelledby="resource-discovery-title">
      <div className="admin-section-heading">
        <div>
          <span className="overline">LESSONNEST RESEARCH ASSISTANT</span>
          <h2 id="resource-discovery-title">Discover teaching resources</h2>
          <p>Search free-to-view book records, find curriculum references and collect useful sources in one review queue.</p>
        </div>
        <span className="discovery-count"><Library size={15}/>{queue.length} saved</span>
      </div>

      <div className="discovery-layout">
        <div className="discovery-panel">
          <form className="discovery-search-form" onSubmit={searchSources}>
            <div className="discovery-form-grid">
              <label>Class<select value={className} onChange={(e) => setClassName(e.target.value)}>{classes.map((value) => <option key={value}>{value}</option>)}</select></label>
              <label>Subject<input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Basic Science"/></label>
              <label>Term<select value={term} onChange={(e) => setTerm(e.target.value)}>{terms.map((value) => <option key={value}>{value}</option>)}</select></label>
              <label className="discovery-topic">Topic or learning objective<input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. simple machines, algebra"/></label>
            </div>
            <button className="button primary" type="submit" disabled={loading}>
              {loading ? <><RefreshCw size={15} className="admin-spin"/> Searching sources…</> : <><Search size={15}/> Search resource sources</>}
            </button>
          </form>

          <div className="discovery-shortcuts">
            <div><b>Targeted curriculum searches</b><small>Open a focused search on a source site. Check the publisher and licence before using the material.</small></div>
            <div className="discovery-links">
              {sourceLinks.map((source) => <a key={source.label} href={source.url} target="_blank" rel="noreferrer">{source.label}<ArrowUpRight size={13}/></a>)}
            </div>
          </div>
        </div>

        <aside className="discovery-guidance">
          <ShieldAlert size={22}/>
          <b>Free to read does not mean free to republish.</b>
          <p>Google Books and Open Library help discover books and catalogue records. They do not confirm that you may copy, upload, adapt or sell a file. Save references first; use original work or materials with a licence that permits your intended use.</p>
          <a href="https://creativecommons.org/licenses/" target="_blank" rel="noreferrer">Understand Creative Commons licences <ExternalLink size={13}/></a>
        </aside>
      </div>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {message && <p className="auth-feedback success" role="status">{message}</p>}

      {results.length > 0 && (
        <div className="discovery-results">
          <div className="discovery-results-head"><div><h3>Search results</h3><p>{results.length} references found for {className} {subject}.</p></div><span>{results.filter((item) => savedIds.includes(item.id)).length} saved this session</span></div>
          <div className="discovery-result-grid">
            {results.map((item) => (
              <article className="discovery-result" key={item.id}>
                {item.coverUrl ? <img src={item.coverUrl} alt="" loading="lazy"/> : <div className="discovery-cover-placeholder"><BookOpen size={25}/></div>}
                <div className="discovery-result-copy">
                  <span className="discovery-provider">{item.provider}</span>
                  <h4>{item.title}</h4>
                  <small>{item.authors.join(', ') || 'Author not listed'}{item.publishedDate ? ' · ' + item.publishedDate : ''}</small>
                  {item.description && <p>{item.description}</p>}
                  <span className="discovery-access">{item.accessLabel}</span>
                  <div className="discovery-result-actions">
                    <a href={item.previewUrl} target="_blank" rel="noreferrer">View source <ExternalLink size={13}/></a>
                    <button type="button" className="button outline small" onClick={() => void saveCandidate(item)} disabled={savedIds.includes(item.id)}>{savedIds.includes(item.id) ? <><CheckCircle2 size={13}/> Saved</> : 'Save reference'}</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      <div className="discovery-queue">
        <div className="discovery-queue-head">
          <div><span className="overline">YOUR RESEARCH LIBRARY</span><h3>Saved source review queue</h3><p>Keep useful references here so you can revisit them when preparing original LessonNest materials.</p></div>
          <button type="button" className="button outline small" onClick={() => void loadQueue()} disabled={queueLoading}><RefreshCw size={14}/> Refresh</button>
        </div>
        <form className="manual-source-form" onSubmit={saveManualSource}>
          <label>Save another source link<input name="manualTitle" required maxLength={140} placeholder="Source title or resource name"/></label>
          <label>Source URL<input name="manualUrl" type="url" required placeholder="https://..."/></label>
          <button className="button outline" type="submit">Add to queue</button>
        </form>
        {queueLoading ? <p className="admin-list-state">Loading saved references…</p> : queue.length === 0 ? (
          <div className="admin-list-state"><FileSearch size={23}/><b>No saved references yet</b><span>Search a subject above and save useful sources to build your research library.</span></div>
        ) : (
          <div className="discovery-queue-list">
            {queue.map((item) => (
              <article className="discovery-queue-item" key={item.id}>
                <div><span className={item.reviewStatus === 'reviewed' ? 'queue-status reviewed' : 'queue-status'}>{item.reviewStatus === 'reviewed' ? 'Reviewed' : 'To review'}</span><h4>{item.title}</h4><p>{item.className} · {item.subject} · {item.term} · {item.provider}</p><a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.sourceUrl}<ExternalLink size={12}/></a><small>Rights status: not verified</small></div>
                <div className="discovery-queue-actions">
                  {item.reviewStatus !== 'reviewed' && <button type="button" className="button outline small" onClick={() => void markReviewed(item)}><CheckCircle2 size={13}/> Mark reviewed</button>}
                  <button type="button" className="button outline small" onClick={() => void removeCandidate(item)} aria-label={'Remove ' + item.title}><Trash2 size={13}/> Remove</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
