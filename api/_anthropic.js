import Anthropic from '@anthropic-ai/sdk'

export function getModel() {
  return process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6'
}

export function getAnthropicClient() {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return null
  return new Anthropic({ apiKey })
}

export function transcriptToText(transcript) {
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

export async function readJsonBody(req) {
  if (req?.body && typeof req.body === 'object') return req.body
  if (typeof req?.body === 'string') {
    try {
      return JSON.parse(req.body)
    } catch {
      return null
    }
  }
  return null
}

