import { createHash, randomUUID } from 'node:crypto'
import { getFirebaseAdminAuth } from '../server/firebaseAdmin.js'

const ALLOWED_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx'])

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ ok: false, error: 'Method not allowed.' })
  }

  const authorization = req.headers?.authorization
  const match = typeof authorization === 'string'
    ? authorization.match(/^Bearer\s+(.+)$/i)
    : null

  if (!match?.[1]) {
    return res.status(401).json({ ok: false, error: 'Sign in as an administrator first.' })
  }

  try {
    const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1], true)
    if (decoded.admin !== true) {
      return res.status(403).json({ ok: false, error: 'Administrator access is required.' })
    }
  } catch {
    return res.status(401).json({ ok: false, error: 'Your session is invalid or has expired. Please sign in again.' })
  }

  const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : ''
  const extension = fileName.split('.').pop()?.toLowerCase() || ''
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    return res.status(400).json({ ok: false, error: 'Only PDF, DOC, DOCX, PPT and PPTX files are accepted.' })
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME
  const apiKey = process.env.CLOUDINARY_API_KEY
  const apiSecret = process.env.CLOUDINARY_API_SECRET
  if (!cloudName || !apiKey || !apiSecret) {
    return res.status(500).json({ ok: false, error: 'Secure file storage is not configured.' })
  }

  const timestamp = Math.floor(Date.now() / 1000)
  const folder = 'lessonnest/resources'
  const publicId = 'resource-' + randomUUID() + '.' + extension
  const type = 'authenticated'
  const signedParameters: Record<string, string | number> = {
    folder,
    public_id: publicId,
    timestamp,
    type,
  }
  const signatureBase = Object.keys(signedParameters)
    .sort()
    .map((key) => key + '=' + signedParameters[key])
    .join('&')
  const signature = createHash('sha1').update(signatureBase + apiSecret).digest('hex')

  return res.status(200).json({
    ok: true,
    cloudName,
    apiKey,
    timestamp,
    folder,
    publicId,
    type,
    resourceType: 'raw',
    signature,
  })
}
