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
  const transcriptText = transcriptToText(transcript)

  const system = [
    'You are Agent 2: you write a formatted strategic decision memo.',
    'Use the interview transcript as your only source of truth.',
    'Write clearly and concisely; use bullets where helpful.',
    '',
    'Output MUST be markdown with EXACTLY these top-level sections, in this order:',
    '1. Decision Required',
    '2. Strategic Context',
    '3. Options Considered',
    '4. Analysis',
    '5. Recommendation',
    '6. Rationale',
    '7. Key Risks and Mitigations',
    "8. Devil's Advocate",
    '9. Success Metrics',
    '10. Next Steps',
    '',
    'Each section must have content. If information is missing, make explicit assumptions and label them as assumptions.',
  ].join('\n')

  const user = ['Interview transcript:', transcriptText || '(empty)', '', 'Produce the decision memo now.'].join(
    '\n',
  )

  try {
    const msg = await client.messages.create({
      model: getModel(),
      max_tokens: 1800,
      temperature: 0.3,
      system,
      messages: [{ role: 'user', content: user }],
    })

    const memo = msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('').trim()
    return res.status(200).json({ memo })
  } catch (err) {
    const status = Number.isFinite(err?.status) ? err.status : 502
    return res.status(status).json({
      error: 'Anthropic API error',
      message: err?.message || 'Request failed',
    })
  }
}

