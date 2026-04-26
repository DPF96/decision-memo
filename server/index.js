import dotenv from 'dotenv'
import cors from 'cors'
import express from 'express'
import Anthropic from '@anthropic-ai/sdk'
import http from 'node:http'

// Ensure we always load the repo-local .env even if started from another cwd.
dotenv.config({ path: new URL('../.env', import.meta.url) })

const PORT = process.env.PORT ? Number(process.env.PORT) : 5174

const apiKey = process.env.ANTHROPIC_API_KEY
// Use an available model id by default; override via ANTHROPIC_MODEL in .env if needed.
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6'

function maskSecret(value) {
  if (!value) return '(missing)'
  const s = String(value)
  if (s.length <= 10) return '***'
  return `${s.slice(0, 6)}…${s.slice(-4)}`
}

if (!apiKey) {
  // eslint-disable-next-line no-console
  console.warn(
    'Missing ANTHROPIC_API_KEY. Create .env with ANTHROPIC_API_KEY=... to enable AI calls.',
  )
} else {
  // eslint-disable-next-line no-console
  console.log(`Anthropic key loaded: ${maskSecret(apiKey)}`)
  // eslint-disable-next-line no-console
  console.log(`Anthropic model: ${MODEL}`)
}

function getAnthropicClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
}

const app = express()
const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://localhost:5175',
])
const corsOptions = {
  origin(origin, callback) {
    // allow non-browser clients (curl, server-to-server)
    if (!origin) return callback(null, true)
    return callback(null, allowedOrigins.has(origin))
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
}

app.use(cors(corsOptions))
// Express 5 / path-to-regexp doesn't accept '*' here; use a regex for all paths.
app.options(/.*/, cors(corsOptions))
app.use(express.json({ limit: '1mb' }))

app.get('/api/health', (_req, res) => res.json({ ok: true }))

function transcriptToText(transcript) {
  if (!Array.isArray(transcript)) return ''
  return transcript
    .map((m) => {
      const role = m?.role === 'user' ? 'User' : 'Interviewer'
      const content = typeof m?.content === 'string' ? m.content : ''
      return `${role}: ${content}`.trim()
    })
    .filter(Boolean)
    .join('\n')
}

app.post('/api/interview', async (req, res) => {
  try {
    const client = getAnthropicClient()
    if (!client) {
      return res.status(400).json({
        error:
          'Missing ANTHROPIC_API_KEY. Set it in decision-memo/.env and restart `npm run dev`.',
      })
    }

    const transcript = Array.isArray(req.body?.transcript) ? req.body.transcript : []
    const exchangeCount = Number.isFinite(req.body?.exchangeCount)
      ? Number(req.body.exchangeCount)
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
      '- Devil’s Advocate',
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

    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 400,
      temperature: 0.4,
      system,
      messages: [{ role: 'user', content: user }],
    })

    const text = msg.content
      .map((c) => (c.type === 'text' ? c.text : ''))
      .join('')
      .trim()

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

    if (done) {
      return res.json({ question: null, done: true, completion_signal })
    }

    if (typeof question !== 'string' || !question.trim()) {
      return res.status(502).json({
        error: 'Invalid model response (missing question).',
        raw: text.slice(0, 2000),
      })
    }

    return res.json({ question: question.trim(), done: false, completion_signal: null })
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Interview endpoint error:', err)
    const status = Number.isFinite(err?.status) ? err.status : 502
    return res.status(status).json({
      error: 'Anthropic API error',
      message: err?.message || 'Request failed',
    })
  }
})

app.post('/api/memo', async (req, res) => {
  try {
    const client = getAnthropicClient()
    if (!client) {
      return res.status(400).json({
        error:
          'Missing ANTHROPIC_API_KEY. Set it in decision-memo/.env and restart `npm run dev`.',
      })
    }

    const transcript = Array.isArray(req.body?.transcript) ? req.body.transcript : []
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
      '8. Devil\'s Advocate',
      '9. Success Metrics',
      '10. Next Steps',
      '',
      'Each section must have content. If information is missing, make explicit assumptions and label them as assumptions.',
    ].join('\n')

    const user = [
      'Interview transcript:',
      transcriptText || '(empty)',
      '',
      'Produce the decision memo now.',
    ].join('\n')

    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 1800,
      temperature: 0.3,
      system,
      messages: [{ role: 'user', content: user }],
    })

    const memo = msg.content
      .map((c) => (c.type === 'text' ? c.text : ''))
      .join('')
      .trim()

    return res.json({ memo })
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Memo endpoint error:', err)
    const status = Number.isFinite(err?.status) ? err.status : 502
    return res.status(status).json({
      error: 'Anthropic API error',
      message: err?.message || 'Request failed',
    })
  }
})

const server = http.createServer(app)

server.on('error', (err) => {
  // eslint-disable-next-line no-console
  console.error('API server failed to start:', err)
  process.exitCode = 1
})

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`API listening on http://localhost:${PORT}`)
})

// Prevent a mysterious "clean exit" by keeping the server referenced.
// (Some environments/launchers may unref handles, allowing Node to exit.)
server.ref?.()

function shutdown(signal) {
  // eslint-disable-next-line no-console
  console.log(`Received ${signal}, shutting down...`)
  server.close(() => {
    process.exit(0)
  })
  // Fallback in case existing connections keep the process alive.
  setTimeout(() => process.exit(0), 2000).unref?.()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

process.on('unhandledRejection', (reason) => {
  // eslint-disable-next-line no-console
  console.error('Unhandled rejection:', reason)
})

process.on('uncaughtException', (err) => {
  // eslint-disable-next-line no-console
  console.error('Uncaught exception:', err)
})

