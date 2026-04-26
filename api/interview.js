import { getAnthropicClient, getModel, readJsonBody, transcriptToText } from './_anthropic.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const client = getAnthropicClient()
  if (!client) {
    return res.status(400).json({
      error: 'Missing ANTHROPIC_API_KEY. Set it in Vercel environment variables.',
    })
  }

  const body = (await readJsonBody(req)) ?? {}
  const transcript = Array.isArray(body?.transcript) ? body.transcript : []
  const exchangeCount = Number.isFinite(body?.exchangeCount)
    ? Number(body.exchangeCount)
    : Math.floor(transcript.filter((m) => m?.role === 'user').length)

  const transcriptText = transcriptToText(transcript)

  const system = [
    'You are Agent 1: a Socratic interviewer for a strategic decision memo.',
    'Ask EXACTLY ONE question at a time, and keep it concise.',
    'Your job is to gather enough information to draft a high-quality decision memo.',
    'You should generally finish after 6 to 8 user answers (exchanges).',
    'When you have enough information, set done=true and provide a brief completion_signal.',
    '',
    'You MUST respond as strict JSON with this exact shape:',
    '{ "question": string | null, "done": boolean, "completion_signal": string | null }',
    'No extra keys. No markdown. No prose outside JSON.',
    '',
    'Memo sections you are collecting for:',
    '- Decision Required',
    '- Strategic Context',
    '- Options Considered',
    '- Analysis',
    '- Recommendation',
    '- Rationale',
    '- Key Risks and Mitigations',
    "- Devil’s Advocate",
    '- Success Metrics',
    '- Next Steps',
    '',
    'If exchangeCount is already >= 8, you should strongly prefer done=true unless critical info is missing.',
  ].join('\n')

  const user = [
    `exchangeCount: ${exchangeCount}`,
    '',
    'Interview transcript so far:',
    transcriptText || '(empty)',
    '',
    'Return the next single best question to ask OR done=true if sufficient.',
  ].join('\n')

  try {
    const msg = await client.messages.create({
      model: getModel(),
      max_tokens: 400,
      temperature: 0.4,
      system,
      messages: [{ role: 'user', content: user }],
    })

    const text = msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('').trim()

    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      return res.status(502).json({
        error: 'Invalid model response (non-JSON).',
        raw: text.slice(0, 2000),
      })
    }

    const question = parsed?.question ?? null
    const done = Boolean(parsed?.done)
    const completion_signal = parsed?.completion_signal ?? null

    if (done) return res.status(200).json({ question: null, done: true, completion_signal })
    if (typeof question !== 'string' || !question.trim()) {
      return res.status(502).json({
        error: 'Invalid model response (missing question).',
        raw: text.slice(0, 2000),
      })
    }

    return res.status(200).json({ question: question.trim(), done: false, completion_signal: null })
  } catch (err) {
    const status = Number.isFinite(err?.status) ? err.status : 502
    return res.status(status).json({
      error: 'Anthropic API error',
      message: err?.message || 'Request failed',
    })
  }
}

