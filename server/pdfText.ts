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
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs') as any
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(input),
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
  })
  const pdf = await loadingTask.promise
  const maxPages = Math.min(options.maxPages || 240, pdf.numPages)
  const maxLines = options.maxLines || 18000
  const lines: PdfLine[] = []

  try {
    for (let pageNumber = 1; pageNumber <= maxPages && lines.length < maxLines; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      let current = ''
      for (const item of content.items as any[]) {
        if (typeof item.str !== 'string') continue
        const value = item.str.replace(/\s+/g, ' ').trim()
        if (value) current += (current ? ' ' : '') + value
        if (item.hasEOL && current.trim()) {
          lines.push({ page: pageNumber, text: current.trim().slice(0, 1200) })
          current = ''
          if (lines.length >= maxLines) break
        }
      }
      if (current.trim() && lines.length < maxLines) {
        lines.push({ page: pageNumber, text: current.trim().slice(0, 1200) })
      }
      page.cleanup()
    }
  } finally {
    await pdf.destroy()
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

  return { pageCount: pdf.numPages, lines, chapters }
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
