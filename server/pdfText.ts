import { DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas'
import { getData } from 'pdf-parse/worker'


export type PdfLine = { page: number; text: string }

export type PdfExtraction = {
  pageCount: number
  lines: PdfLine[]
  chapters: Array<{ title: string; page: number; excerpt: string }>
}

export async function extractPdfStructure(
  input: Uint8Array,
  options: { maxPages?: number; maxLines?: number } = {},
): Promise<PdfExtraction> {
  // pdfjs-dist (used by pdf-parse v2) expects browser canvas globals in Node.
  // Install these before dynamically importing PDFParse so its module can initialise.
  Object.assign(globalThis, { DOMMatrix, ImageData, Path2D })
  const { PDFParse } = await import('pdf-parse')
  // Vercel can omit pdf.worker.mjs from the serverless bundle when pdf.js
  // tries to resolve it dynamically. Provide the bundled worker bytes directly.
  PDFParse.setWorker(getData())
  const parser = new PDFParse({ data: Buffer.from(input) })
  const lines: PdfLine[] = []
  let pageCount = 0
  const maxPages = Math.min(options.maxPages || 240, 240)
  const maxLines = options.maxLines || 18000

  try {
    const result = await parser.getText({ first: 1, last: maxPages, itemJoiner: ' ' })
    pageCount = result.total
    for (const page of result.pages) {
      for (const rawLine of page.text.split(/\r?\n/)) {
        const text = rawLine.replace(/\s+/g, ' ').trim()
        if (!text) continue
        lines.push({ page: page.num, text: text.slice(0, 1200) })
        if (lines.length >= maxLines) break
      }
      if (lines.length >= maxLines) break
    }
  } finally {
    await parser.destroy()
  }

  const headingPattern = /^(?:chapter|unit|module|lesson|theme|topic)\s+(?:\d+|[ivxlcdm]+)(?:\s*[:.)–-]\s*|\s+)(.{2,130})?$/i
  const numberedPattern = /^\d+(?:\.\d+){0,2}[.)]?\s+[A-Z][^.!?]{4,115}$/
  const seen = new Set<string>()
  const chapters: PdfExtraction['chapters'] = []

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const normalized = line.text.replace(/\s+/g, ' ').trim()
    const isHeading = headingPattern.test(normalized) || numberedPattern.test(normalized)
    if (!isHeading || normalized.length < 7 || normalized.length > 150) continue
    const title = normalized.replace(/[.·•]+$/, '').trim()
    const key = title.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const excerpt = lines.slice(index + 1, index + 7)
      .map((entry) => entry.text)
      .join(' ')
      .slice(0, 900)
    chapters.push({ title, page: line.page, excerpt })
    if (chapters.length >= 180) break
  }

  return { pageCount, lines, chapters }
}

export function extractCurriculumEntries(lines: PdfLine[]) {
  const patterns = /\b(theme|topic|learning outcome|learning outcomes|performance objective|performance objectives|competenc(?:y|ies)|content|sub[- ]?topic|students should be able to)\b/i
  const entries: Array<{ page: number; text: string; type: string }> = []
  const seen = new Set<string>()
  for (const line of lines) {
    const text = line.text.replace(/\s+/g, ' ').trim()
    if (text.length < 5 || text.length > 260) continue
    const match = text.match(patterns)
    const numbered = /^\d+(?:\.\d+){0,3}[.)]?\s+\S/.test(text)
    if (!match && !numbered) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    entries.push({
      page: line.page,
      text,
      type: match?.[1]?.toLowerCase() || 'curriculum item',
    })
    if (entries.length >= 650) break
  }
  return entries
}
