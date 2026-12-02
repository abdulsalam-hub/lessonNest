import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  addDoc, collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore'
import { getFirebaseServices } from '../lib/firebase'
import { useAuth } from '../context/AuthContext'
import { Plus, Save, UploadCloud, RefreshCw, Pencil, Eye, EyeOff, FileText, ShieldCheck } from 'lucide-react'

type ResourceStatus = 'draft' | 'published' | 'unpublished'
type ResourceRecord = {
  id: string
  title: string
  subject: string
  className: string
  term: string
  curriculum: string
  state: string
  kind: string
  price: number
  description: string
  topics: string[]
  status: ResourceStatus
  fileUrl?: string
  fileName?: string
  publicId?: string
  fileFormat?: string
  isOpenLicensed?: boolean
  distributionPolicy?: string
  licenseCode?: string
  licenseName?: string
  licenseCatalogLabel?: string
  licenseUrl?: string
  licenseTerms?: string
  catalogueUrl?: string
  attributionText?: string
  sourceUrl?: string
  sourceFileUrl?: string
  sourceProvider?: string
  verifiedLicenseIdentifier?: string
  rightsReviewNotes?: string
  curriculumAlignmentNote?: string
  sourceId?: string
  generatedContent?: Record<string, any>
  curriculumMapping?: Record<string, any>
  curriculumSourceUrl?: string
  curriculumEdition?: string
  derivedFromTitle?: string
  licenseReviewStatus?: 'pending' | 'approved'
  curriculumReviewStatus?: 'pending' | 'approved'
  createdAt?: { toMillis?: () => number } | null
}

type FormState = {
  title: string
  subject: string
  className: string
  term: string
  curriculum: string
  state: string
  kind: string
  price: string
  description: string
  topics: string
}

const emptyForm: FormState = {
  title: '', subject: '', className: 'JSS1', term: 'First Term',
  curriculum: 'Nigerian National', state: '', kind: 'Lesson notes',
  price: '0', description: '', topics: '',
}

export default function AdminResources() {
  const { user } = useAuth()
  const [items, setItems] = useState<ResourceRecord[]>([])
  const [form, setForm] = useState<FormState>(emptyForm)
  const [file, setFile] = useState<File | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const syncPublicResource = async (db: ReturnType<typeof getFirebaseServices>['db'], item: ResourceRecord) => {
    const publicRef = doc(db, 'publicResources', item.id)
    if (item.status !== 'published') {
      await deleteDoc(publicRef)
      return
    }
    // Deliberately publish catalogue metadata only. Never copy fileUrl, publicId or fileName.
    await setDoc(publicRef, {
      title: item.title,
      subject: item.subject,
      className: item.className,
      term: item.term,
      curriculum: item.curriculum,
      state: item.state || '',
      kind: item.kind,
      price: item.price,
      fileFormat: item.fileFormat || '',
      description: item.description,
      ...(item.isOpenLicensed ? {
        isOpenLicensed: true,
        distributionPolicy: 'free_open',
        licenseCode: item.licenseCode || '',
        licenseName: item.licenseName || '',
        licenseCatalogLabel: item.licenseCatalogLabel || '',
        licenseUrl: item.licenseUrl || '',
        licenseTerms: item.licenseTerms || '',
        verifiedLicenseIdentifier: item.verifiedLicenseIdentifier || '',
        attributionText: item.attributionText || '',
        sourceUrl: item.sourceUrl || '',
        catalogueUrl: item.catalogueUrl || '',
        sourceProvider: item.sourceProvider || '',
      } : {}),
      ...(item.generatedContent ? {
        generatedContent: item.generatedContent,
        curriculumMapping: item.curriculumMapping || null,
        curriculumSourceUrl: item.curriculumSourceUrl || '',
        curriculumEdition: item.curriculumEdition || '',
        derivedFromTitle: item.derivedFromTitle || '',
      } : {}),
      topics: item.topics || [],
      updatedAt: serverTimestamp(),
    })
  }

  const loadResources = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { db } = getFirebaseServices()
      const snapshot = await getDocs(collection(db, 'resources'))
      const rows = snapshot.docs.map((entry) => ({
        ...entry.data(),
        id: entry.id,
      } as ResourceRecord))
      rows.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
      // Automatically remove legacy unsigned uploads from the public catalogue.
      // They must be re-uploaded through the signed authenticated flow before republishing.
      const legacyPublished = rows.filter((row) => row.status === 'published' && !row.publicId && !row.generatedContent)
      await Promise.all(legacyPublished.map(async (row) => {
        await updateDoc(doc(db, 'resources', row.id), {
          status: 'unpublished',
          secureMigrationRequired: true,
          updatedAt: serverTimestamp(),
        })
        await deleteDoc(doc(db, 'publicResources', row.id))
        row.status = 'unpublished'
      }))
      const publishedRows = rows.filter((row) => row.status === 'published' && (Boolean(row.publicId) || Boolean(row.generatedContent)))
      await Promise.all(publishedRows.map((row) => syncPublicResource(db, row)))
      setItems(rows)
      setMessage(
        'Loaded ' + rows.length + ' resources; ' + publishedRows.length +
        ' public resource(s) synced. ' + legacyPublished.length +
        ' legacy upload(s) were unpublished and need a secure replacement.'
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load resources.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadResources() }, [loadResources])

  const resetForm = () => {
    setForm(emptyForm)
    setFile(null)
    setEditingId(null)
  }

  const uploadFile = async (selectedFile: File) => {
    if (!user) throw new Error('Your administrator session has expired. Please sign in again.')

    const token = await user.getIdToken()
    const signatureResponse = await fetch('/api/cloudinary-signature', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ fileName: selectedFile.name }),
    })
    const signature = await signatureResponse.json() as {
      ok?: boolean
      error?: string
      cloudName?: string
      apiKey?: string
      timestamp?: number
      folder?: string
      publicId?: string
      type?: string
      resourceType?: string
      signature?: string
    }
    if (!signatureResponse.ok || !signature.ok || !signature.cloudName || !signature.signature) {
      throw new Error(signature.error || 'The secure upload could not be authorised.')
    }

    const body = new FormData()
    body.append('file', selectedFile)
    body.append('api_key', signature.apiKey || '')
    body.append('timestamp', String(signature.timestamp))
    body.append('folder', signature.folder || '')
    body.append('public_id', signature.publicId || '')
    body.append('type', signature.type || 'authenticated')
    body.append('signature', signature.signature)

    const response = await fetch('https://api.cloudinary.com/v1_1/' + signature.cloudName + '/raw/upload', {
      method: 'POST',
      body,
    })
    const result = await response.json() as {
      secure_url?: string
      public_id?: string
      format?: string
      error?: { message?: string }
    }
    if (!response.ok || !result.secure_url || !result.public_id) {
      throw new Error(result.error?.message || 'Secure Cloudinary upload failed.')
    }
    return {
      fileUrl: result.secure_url,
      publicId: result.public_id,
      fileFormat: result.format || selectedFile.name.split('.').pop() || '',
      fileName: selectedFile.name,
    }
  }

  const saveResource = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setMessage('')
    if (!editingId && !file) {
      setError('Choose a PDF or document to upload.')
      return
    }
    if (file && file.size > 10 * 1024 * 1024) {
      setError('Please choose a file smaller than 10 MB.')
      return
    }
    const existingResource = editingId ? items.find((item) => item.id === editingId) : undefined
    const price = existingResource?.isOpenLicensed ? 0 : Number(form.price)
    if (!Number.isFinite(price) || price < 0) {
      setError('Enter a valid price of zero or more.')
      return
    }

    setSaving(true)
    try {
      const { db } = getFirebaseServices()
      const uploaded = file ? await uploadFile(file) : {}
      const data = {
        title: form.title.trim(),
        subject: form.subject.trim(),
        className: form.className,
        term: form.term,
        curriculum: form.curriculum,
        state: form.state.trim(),
        kind: form.kind,
        price,
        description: form.description.trim(),
        topics: form.topics.split(',').map((topic) => topic.trim()).filter(Boolean),
        ...(existingResource?.isOpenLicensed && file ? {
          licenseReviewStatus: 'pending',
          curriculumReviewStatus: 'pending',
        } : {}),
        ...uploaded,
        updatedAt: serverTimestamp(),
      }
      if (editingId) {
        await updateDoc(doc(db, 'resources', editingId), data)
        const existing = items.find((item) => item.id === editingId)
        if (existing) {
          const updatedItem = { ...existing, ...data } as ResourceRecord
          if (updatedItem.status === 'published') await syncPublicResource(db, updatedItem)
        }
        setMessage(file ? 'Resource details and secure file updated.' : 'Resource details updated.')
      } else {
        await addDoc(collection(db, 'resources'), {
          ...data,
          status: 'draft',
          createdAt: serverTimestamp(),
        })
        setMessage('Resource securely uploaded and saved as a draft. Review it before publishing.')
      }
      resetForm()
      await loadResources()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this resource.')
    } finally {
      setSaving(false)
    }
  }

  const startEdit = (item: ResourceRecord) => {
    setEditingId(item.id)
    setFile(null)
    setForm({
      title: item.title || '',
      subject: item.subject || '',
      className: item.className || 'JSS1',
      term: item.term || 'First Term',
      curriculum: item.curriculum || 'Nigerian National',
      state: item.state || '',
      kind: item.kind || 'Lesson notes',
      price: String(item.price ?? 0),
      description: item.description || '',
      topics: (item.topics || []).join(', '),
    })
    setMessage('')
    setError('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const confirmOerReview = async (item: ResourceRecord, field: 'licenseReviewStatus' | 'curriculumReviewStatus') => {
    const question = field === 'licenseReviewStatus'
      ? 'Have you checked the publisher page and imported PDF for the exact licence, attribution and any third-party exclusions?'
      : 'Have you checked the contents against the selected Nigerian class, subject and term?'
    if (!window.confirm(question)) return
    const reviewNote = window.prompt(
      field === 'licenseReviewStatus'
        ? 'Enter the exact licence identifier you verified (for example CC BY 4.0, CC BY-SA 4.0, or CC0 1.0). Do not approve if the version or third-party rights are unclear.'
        : 'Enter the Nigerian curriculum topic, learning objective or syllabus section you checked for this resource.',
    )?.trim()
    if (!reviewNote || reviewNote.length < 5) {
      setError('A specific review note is required before this approval can be recorded.')
      return
    }
    let verifiedLicenseUrl = item.licenseUrl || ''
    let verifiedLicenseName = item.licenseName || ''
    let verifiedLicenseTerms = item.licenseTerms || ''
    if (field === 'licenseReviewStatus') {
      const expectedPattern = item.licenseCode === 'CC BY'
        ? /^CC BY (1\.0|2\.0|2\.5|3\.0|4\.0)( International)?$/i
        : item.licenseCode === 'CC BY-SA'
          ? /^CC BY-SA (1\.0|2\.0|2\.5|3\.0|4\.0)( International)?$/i
          : /^CC0 1\.0$/i
      if (!expectedPattern.test(reviewNote)) {
        setError('Enter the exact verified licence identifier: CC BY 4.0, CC BY-SA 4.0, or CC0 1.0. Use the version shown by the publisher.')
        return
      }
      const version = reviewNote.match(/(1\.0|2\.0|2\.5|3\.0|4\.0)/i)?.[1]
      verifiedLicenseUrl = item.licenseCode === 'CC0'
        ? 'https://creativecommons.org/publicdomain/zero/1.0/'
        : 'https://creativecommons.org/licenses/' + (item.licenseCode === 'CC BY-SA' ? 'by-sa' : 'by') + '/' + version + '/'
      verifiedLicenseName = item.licenseCode === 'CC BY'
        ? 'Creative Commons Attribution'
        : item.licenseCode === 'CC BY-SA'
          ? 'Creative Commons Attribution-ShareAlike'
          : 'CC0 / No Rights Reserved'
      verifiedLicenseTerms = item.licenseCode === 'CC BY'
        ? 'Commercial redistribution and adaptation are permitted with attribution under the verified licence shown above. Follow the licence and retain required notices.'
        : item.licenseCode === 'CC BY-SA'
          ? 'Commercial redistribution and adaptation are permitted with attribution. Adaptations must be distributed under the same or a compatible licence, and required notices must be retained.'
          : 'The verified CC0 1.0 dedication waives copyright and related rights to the extent permitted by law. Retain bibliographic attribution as good scholarly practice.'
    }
    setError('')
    setMessage('')
    try {
      const { db } = getFirebaseServices()
      await updateDoc(doc(db, 'resources', item.id), {
        [field]: 'approved',
        [field + 'At']: serverTimestamp(),
        [field + 'By']: user?.uid || '',
        ...(field === 'licenseReviewStatus' ? {
          verifiedLicenseIdentifier: reviewNote,
          licenseVersionKnown: true,
          licenseName: verifiedLicenseName,
          licenseUrl: verifiedLicenseUrl,
          licenseTerms: verifiedLicenseTerms,
          rightsReviewNotes: reviewNote,
        } : {
          curriculumAlignmentNote: reviewNote,
          contentReviewStatus: 'approved',
        }),
        updatedAt: serverTimestamp(),
      })
      setMessage(field === 'licenseReviewStatus' ? 'Licence review recorded.' : 'Curriculum review recorded.')
      await loadResources()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the open-resource review.')
    }
  }

  const changeStatus = async (item: ResourceRecord, status: ResourceStatus) => {
    setError('')
    setMessage('')
    if (status === 'published' && item.isOpenLicensed && Number(item.price) !== 0) {
      setError('Open-licensed resources must remain free to access. Their price cannot be changed from ₦0.')
      return
    }
    if (status === 'published' && item.isOpenLicensed && item.licenseReviewStatus !== 'approved') {
      setError('Confirm the exact publisher licence and attribution before publishing this open textbook.')
      return
    }
    if (status === 'published' && item.isOpenLicensed && item.curriculumReviewStatus !== 'approved') {
      setError('Confirm Nigerian curriculum suitability before publishing this open textbook.')
      return
    }
    if (status === 'published' && !item.publicId && !item.generatedContent) {
      setError('This resource does not have a secure authenticated file or generated lesson content yet. Upload a file or create a structured teaching note before publishing it.')
      return
    }
    try {
      const { db } = getFirebaseServices()
      await updateDoc(doc(db, 'resources', item.id), {
        status,
        updatedAt: serverTimestamp(),
      })
      await syncPublicResource(db, { ...item, status })
      setMessage('“' + item.title + '” is now ' + status + '.')
      await loadResources()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update resource status.')
    }
  }

  const editingOpenLicensed = Boolean(editingId && items.find((item) => item.id === editingId)?.isOpenLicensed)

  return (
    <section className="admin-resources" aria-label="Resource management">
      <div className="admin-section-heading">
        <div>
          <span className="overline">CONTENT MANAGEMENT</span>
          <h2>Resource management</h2>
          <p>Upload teaching materials, review details and control what appears in the public library.</p>
        </div>
        <button className="button outline admin-refresh" type="button" onClick={() => void loadResources()} disabled={loading}>
          <RefreshCw size={15}/> Refresh
        </button>
      </div>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {message && <p className="auth-feedback success" role="status">{message}</p>}

      <form className="admin-resource-form" onSubmit={saveResource}>
        <div className="admin-form-title">
          <h3>{editingId ? 'Edit resource' : 'Upload a teaching resource'}</h3>
          {editingId && <button type="button" className="text-button" onClick={resetForm}>Cancel edit</button>}
        </div>
        <div className="admin-form-grid">
          <label>Resource title<input required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. SS1 Mathematics — First Term"/></label>
          <label>Subject<input required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Mathematics"/></label>
          <label>Class<select value={form.className} onChange={(e) => setForm({ ...form, className: e.target.value })}>{['JSS1','JSS2','JSS3','SS1','SS2','SS3'].map((v) => <option key={v}>{v}</option>)}</select></label>
          <label>Term<select value={form.term} onChange={(e) => setForm({ ...form, term: e.target.value })}>{['First Term','Second Term','Third Term'].map((v) => <option key={v}>{v}</option>)}</select></label>
          <label>Curriculum<select value={form.curriculum} onChange={(e) => setForm({ ...form, curriculum: e.target.value })}><option>Nigerian National</option><option>State-specific scheme</option></select></label>
          <label>State (if applicable)<input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder="e.g. Lagos"/></label>
          <label>Resource type<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{['Scheme of work','Lesson notes','Classwork / Assignment','Test / Examination','Complete term pack'].map((v) => <option key={v}>{v}</option>)}</select></label>
          <label>Price (₦)<input required type="number" min="0" step="1" value={editingOpenLicensed ? '0' : form.price} disabled={editingOpenLicensed} onChange={(e) => setForm({ ...form, price: e.target.value })}/>{editingOpenLicensed && <small>Open-licensed materials must remain free to access.</small>}</label>
          <label className="admin-form-wide">Description<textarea required rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Describe what teachers will receive."/></label>
          <label className="admin-form-wide">Topics (separate with commas)<input value={form.topics} onChange={(e) => setForm({ ...form, topics: e.target.value })} placeholder="Number bases, Indices, Logarithms"/></label>
          <label className="admin-form-wide admin-file-field">
            <span>{editingId ? 'Replace file (optional)' : 'Teaching material file (PDF, DOC, DOCX, PPT, PPTX)'}</span>
            <input type="file" accept=".pdf,.doc,.docx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation" required={!editingId} disabled={editingOpenLicensed} onChange={(e) => setFile(e.target.files?.[0] || null)}/>
            <small>{editingOpenLicensed ? 'The imported open textbook is kept unchanged so its recorded source and checksum remain accurate. Upload a modified version as a separate original resource.' : file ? file.name : 'Maximum file size: 10 MB. Files are uploaded as authenticated private assets.'}</small>
          </label>
        </div>
        <button className="button primary" type="submit" disabled={saving}>
          {saving ? 'Saving resource…' : <><UploadCloud size={16}/> {editingId ? 'Save changes' : 'Upload resource as draft'}</>}
        </button>
      </form>

      <div className="admin-secure-note"><ShieldCheck size={17}/><span>New uploads use a server-generated signature and Cloudinary authenticated delivery. Older uploads made with the unsigned preset must be replaced before they can be published again.</span></div>

      <div className="admin-resource-list-heading">
        <h3>All teaching resources <span>{items.length}</span></h3>
        <small>New uploads start as drafts and are not visible to teachers until published.</small>
      </div>
      {loading ? <p className="admin-list-state">Loading resources…</p> : items.length === 0 ? (
        <div className="admin-list-state"><FileText size={24}/><b>No resources uploaded yet</b><span>Your first teaching material will appear here.</span></div>
      ) : (
        <div className="admin-resource-list">
          {items.map((item) => (
            <article className="admin-resource-row" key={item.id}>
              <div className="admin-resource-main">
                <span className={'admin-resource-status status-' + (item.status || 'draft')}>{item.status || 'draft'}</span>
                <h4>{item.title}</h4>
                <p>{item.className} · {item.subject} · {item.term} · {item.isOpenLicensed ? 'FREE OPEN RESOURCE' : '₦' + Number(item.price || 0).toLocaleString('en-NG')}</p>
                {item.fileName && <small>{item.fileName}</small>}
                {item.generatedContent && <details className="generated-lesson-preview"><summary>Preview generated lesson note</summary><small>Draft · {item.generatedContent.durationMinutes || 40} minutes · {item.curriculumEdition || 'Curriculum version needs confirmation'}</small>{item.generatedContent.contentMarkdown ? <pre className="generated-lesson-markdown">{item.generatedContent.contentMarkdown}</pre> : <><h5>Learning objectives</h5><ul>{(item.generatedContent.learningObjectives || []).map((value: string, index: number) => <li key={index}>{value}</li>)}</ul><h5>Lesson content</h5>{(item.generatedContent.contentSections || []).map((section: any, index: number) => <div key={index}><b>{section.heading}</b><p>{section.explanation}</p>{section.workedExample && <small>Example: {section.workedExample}</small>}</div>)}<h5>Evaluation</h5><ol>{(item.generatedContent.assessmentQuestions || []).map((value: string, index: number) => <li key={index}>{value}</li>)}</ol><h5>Assignment</h5><ul>{(item.generatedContent.assignment || []).map((value: string, index: number) => <li key={index}>{value}</li>)}</ul>{item.curriculumSourceUrl && <a href={item.curriculumSourceUrl} target="_blank" rel="noreferrer">Open curriculum reference</a>}</>}</details>}
                {!item.publicId && item.fileUrl && <small className="legacy-file-warning">Legacy public upload — replace with a secure upload.</small>}
                {item.publicId && <small className="secure-file-label">Authenticated file stored securely.</small>}
                {item.isOpenLicensed && <div className="oer-admin-metadata"><b>{item.licenseCode} · {item.licenseReviewStatus === 'approved' ? 'Licence checked' : 'Licence review pending'}</b><small>{item.licenseName}</small>{item.verifiedLicenseIdentifier && <small>Verified licence: {item.verifiedLicenseIdentifier}</small>}{item.rightsReviewNotes && <small>Rights review: {item.rightsReviewNotes}</small>}{item.attributionText && <small>Attribution: {item.attributionText}</small>}{item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noreferrer">Open publisher record</a>}{item.sourceFileUrl && <a href={item.sourceFileUrl} target="_blank" rel="noreferrer">Inspect imported publisher PDF</a>}<small>Curriculum review: {item.curriculumReviewStatus === 'approved' ? 'approved' : 'pending'}</small>{item.curriculumAlignmentNote && <small>Curriculum alignment: {item.curriculumAlignmentNote}</small>}</div>}
              </div>
              <div className="admin-resource-actions">
                <button type="button" className="button outline small" onClick={() => startEdit(item)}><Pencil size={14}/> Edit</button>
                {item.isOpenLicensed && item.licenseReviewStatus !== 'approved' && <button type="button" className="button outline small" onClick={() => void confirmOerReview(item, 'licenseReviewStatus')}>Confirm licence</button>}
                {item.isOpenLicensed && item.curriculumReviewStatus !== 'approved' && <button type="button" className="button outline small" onClick={() => void confirmOerReview(item, 'curriculumReviewStatus')}>Confirm curriculum</button>}
                {item.status === 'published' ? (
                  <button type="button" className="button outline small" onClick={() => void changeStatus(item, 'unpublished')}><EyeOff size={14}/> Unpublish</button>
                ) : (
                  <button type="button" className="button primary small" onClick={() => void changeStatus(item, 'published')}><Eye size={14}/> Publish</button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
