import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
  type IRunOptions,
} from 'docx'

function sanitizeInlineText(input: string): string {
  // Remove emojis (incl. checkmarks) while keeping normal punctuation.
  // This targets common emoji ranges, including variation selectors and ZWJ.
  const withoutEmoji = input.replace(
    /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu,
    '',
  )

  let s = withoutEmoji

  // Remove markdown table separator fragments even if they appear inline.
  // Examples: "|---|---|---|", "| :--- | ---: |"
  s = s.replace(/(?:\\?\|\s*:?-{2,}:?\s*){2,}\\?\|?/g, ' ')
  s = s.replace(/["'`]\s*(?:\\?\|\s*:?-{2,}:?\s*){2,}\\?\|?\s*["'`]/g, ' ')

  // Remove all em/en dashes (they're usually used as separators in generated memos).
  s = s.replaceAll('—', ' ').replaceAll('–', ' ')

  // Remove any "decorative" hyphen runs like "--" / "---".
  s = s.replace(/-{2,}/g, ' ')

  // Hyphens should only remain within hyphenated words (between two word chars).
  // This removes any hyphen that is not between two letters/numbers.
  s = s.replace(/(?<![\p{L}\p{N}])-(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])-(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}])-(?![\p{L}\p{N}])/gu, ' ')

  return s.replace(/\s{2,}/g, ' ').trimEnd()
}

function isMarkdownTableSeparatorRow(trimmedLine: string): boolean {
  // Matches rows like: | --- | ---: | :---: |
  // i.e. only pipes, colons, dashes, and spaces.
  const s = trimmedLine.trim().replace(/^["'`]+|["'`]+$/g, '').replaceAll('\\|', '|')
  if (!s.includes('|')) return false
  if (!/[-]/.test(s)) return false

  // Super aggressive: if the line becomes empty after removing separator chars,
  // treat it as a separator row (even if it has extra leading/trailing pipes).
  const stripped = s.replace(/[|\s:-]/g, '')
  if (stripped.length === 0) return true

  // Fallback strict check.
  return /^\|?[\s:-]+\|[\s|:-]*\|?$/.test(s)
}

function parseMarkdownTableRow(trimmedLine: string): string[] | null {
  const s = trimmedLine.trim().replaceAll('\\|', '|')
  const pipeCount = (s.match(/\|/g) ?? []).length
  if (pipeCount < 2) return null
  // Likely a markdown table row; split, trimming outer empty cells.
  const rawCells = s.split('|').map((c) => sanitizeInlineText(c.trim()))
  const cells = rawCells.filter((c) => c.length > 0)
  if (cells.length < 2) return null
  return cells
}

function baseRun(text: string, extra?: Partial<IRunOptions>): TextRun {
  return new TextRun({
    text,
    color: '000000',
    font: 'Calibri',
    size: 22, // 11pt (half-points)
    ...extra,
  })
}

function buildRunsFromMarkdown(text: string): TextRun[] {
  // Minimal inline support: **bold**
  const runs: TextRun[] = []
  const parts = sanitizeInlineText(text).split('**')
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i]
    if (!t) continue
    runs.push(baseRun(t, { bold: i % 2 === 1 }))
  }
  return runs.length ? runs : [baseRun(sanitizeInlineText(text))]
}

function headingLevelFromHashes(hashCount: number) {
  switch (hashCount) {
    case 1:
      return HeadingLevel.HEADING_1
    case 2:
      return HeadingLevel.HEADING_2
    case 3:
      return HeadingLevel.HEADING_3
    case 4:
      return HeadingLevel.HEADING_4
    case 5:
      return HeadingLevel.HEADING_5
    default:
      return HeadingLevel.HEADING_6
  }
}

function memoMarkdownToDoc(memo: string): Document {
  const lines = memo.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
  const children: Paragraph[] = []

  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [baseRun('Decision Memo', { bold: true, size: 32 })],
    }),
  )

  let lastWasContent = false

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    const trimmed = line.trim()

    // Skip decorative divider lines like "---", "———", "___", etc.
    if (/^[-—–_]{3,}$/.test(trimmed)) continue

    // Skip markdown table separator rows like "|---|---|---|".
    if (isMarkdownTableSeparatorRow(trimmed)) continue

    if (!trimmed) {
      // Keep one blank line as a spacer between content blocks.
      if (lastWasContent) {
        children.push(new Paragraph({ children: [baseRun('')] }))
        lastWasContent = false
      }
      continue
    }

    const tableCells = parseMarkdownTableRow(trimmed)
    if (tableCells) {
      // Convert markdown tables to clean bullets, no pipes/separators.
      // Common memo pattern: Risk | Likelihood | Mitigation
      if (tableCells.length >= 3) {
        const [a, b, c, ...rest] = tableCells
        const restText = rest.length ? ` ${rest.join(' ')}` : ''
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            children: [
              baseRun(a, { bold: true }),
              baseRun(` (Likelihood: ${b}). `),
              baseRun(`Mitigation: ${c}${restText}`),
            ],
          }),
        )
      } else {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            children: buildRunsFromMarkdown(tableCells.join(' ')),
          }),
        )
      }
      lastWasContent = true
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      const level = headingLevelFromHashes(headingMatch[1].length)
      children.push(
        new Paragraph({
          heading: level,
          children: buildRunsFromMarkdown(headingMatch[2].trim()),
        }),
      )
      lastWasContent = true
      continue
    }

    // If the model outputs "1. Decision Required" (without hashes), treat it like a section header.
    const numberedTopLevelMatch = trimmed.match(/^(\d+)\.\s+(.+)$/)
    if (numberedTopLevelMatch) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          children: buildRunsFromMarkdown(numberedTopLevelMatch[2].trim()),
        }),
      )
      lastWasContent = true
      continue
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/)
    if (bulletMatch) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          children: buildRunsFromMarkdown(bulletMatch[1].trim()),
        }),
      )
      lastWasContent = true
      continue
    }

    children.push(
      new Paragraph({
        children: buildRunsFromMarkdown(trimmed),
      }),
    )
    lastWasContent = true
  }

  return new Document({
    styles: {
      default: {
        document: {
          run: {
            font: 'Calibri',
            size: 22,
            color: '000000',
          },
        },
      },
    },
    sections: [{ children }],
  })
}

function formatDateForFilename(d: Date): string {
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export async function downloadMemoAsDocx(memo: string, opts?: { filename?: string }) {
  const doc = memoMarkdownToDoc(memo)
  const blob = await Packer.toBlob(doc)
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = opts?.filename ?? `decision-memo-${formatDateForFilename(new Date())}.docx`
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

