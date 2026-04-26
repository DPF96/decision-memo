export type TranscriptMessage = {
  role: 'user' | 'agent1'
  content: string
}

export type InterviewResponse =
  | { done: true; question: null; completion_signal: string | null }
  | { done: false; question: string; completion_signal: null }

export async function postInterview(args: {
  transcript: TranscriptMessage[]
  exchangeCount: number
}): Promise<InterviewResponse> {
  const res = await fetch('/api/interview', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Interview failed (${res.status}): ${text}`)
  }
  return (await res.json()) as InterviewResponse
}

export async function postMemo(args: { transcript: TranscriptMessage[] }): Promise<string> {
  const res = await fetch('/api/memo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Memo failed (${res.status}): ${text}`)
  }
  const data = (await res.json()) as { memo: string }
  return data.memo
}

