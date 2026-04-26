import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import type { TranscriptMessage } from './lib/api'
import { postInterview, postMemo } from './lib/api'
import { downloadMemoAsDocx } from './lib/memoDocx'

function App() {
  const [transcript, setTranscript] = useState<TranscriptMessage[]>([])
  const [exchangeCount, setExchangeCount] = useState(0)
  const [input, setInput] = useState('')
  const [interviewDone, setInterviewDone] = useState(false)
  const [completionSignal, setCompletionSignal] = useState<string | null>(null)
  const [memo, setMemo] = useState<string | null>(null)
  const [loading, setLoading] = useState<'boot' | 'interview' | 'memo' | null>('boot')
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const canSend = useMemo(() => {
    return !loading && !interviewDone && input.trim().length > 0
  }, [input, interviewDone, loading])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [transcript, memo])

  async function startInterview() {
    setError(null)
    setMemo(null)
    setInterviewDone(false)
    setCompletionSignal(null)
    setTranscript([])
    setExchangeCount(0)
    setLoading('boot')
    try {
      const r = await postInterview({ transcript: [], exchangeCount: 0 })
      if (r.done) {
        setInterviewDone(true)
        setCompletionSignal(r.completion_signal ?? 'Interview complete.')
        setLoading(null)
        return
      }
      setTranscript([{ role: 'agent1', content: r.question }])
      setLoading(null)
    } catch (e) {
      setLoading(null)
      setError(e instanceof Error ? e.message : 'Failed to start interview')
    }
  }

  useEffect(() => {
    void startInterview()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function sendAnswer() {
    const answer = input.trim()
    if (!answer || !canSend) return
    setInput('')
    setError(null)
    setLoading('interview')

    const nextTranscript = [...transcript, { role: 'user', content: answer } as const]
    const nextExchangeCount = exchangeCount + 1
    setTranscript(nextTranscript)
    setExchangeCount(nextExchangeCount)

    try {
      const r = await postInterview({
        transcript: nextTranscript,
        exchangeCount: nextExchangeCount,
      })
      if (r.done) {
        setInterviewDone(true)
        setCompletionSignal(r.completion_signal ?? 'Interview complete.')
        setLoading(null)
        return
      }
      setTranscript((t) => [...t, { role: 'agent1', content: r.question }])
      setLoading(null)
    } catch (e) {
      setLoading(null)
      setError(e instanceof Error ? e.message : 'Interview failed')
    }
  }

  async function generateMemo() {
    setError(null)
    setLoading('memo')
    setMemo(null)
    try {
      const m = await postMemo({ transcript })
      setMemo(m)
      setLoading(null)
    } catch (e) {
      setLoading(null)
      setError(e instanceof Error ? e.message : 'Memo generation failed')
    }
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="dot" aria-hidden="true" />
          <div>
            <div className="title">Decision Memo</div>
            <div className="subtitle">Socratic interview → structured recommendation</div>
          </div>
        </div>
        <div className="actions">
          <button className="btn ghost" type="button" onClick={() => void startInterview()}>
            Reset
          </button>
          <span className="pill">
            Agent 1: Interviewer · {Math.min(exchangeCount, 8)}/8
          </span>
        </div>
      </header>

      <main className="grid">
        <section className="panel">
          <div className="panelHeader">
            <div className="panelTitle">Interview transcript</div>
            <div className="panelMeta">
              {loading ? 'Thinking…' : interviewDone ? 'Complete' : 'In progress'}
            </div>
          </div>

          <div className="chat" ref={scrollRef}>
            {transcript.map((m, idx) => (
              <div key={idx} className={`msg ${m.role}`}>
                <div className="msgRole">{m.role === 'user' ? 'You' : 'Agent 1'}</div>
                <div className="msgBody">{m.content}</div>
              </div>
            ))}

            {interviewDone && (
              <div className="callout">
                <div className="calloutTitle">Interview complete</div>
                <div className="calloutBody">
                  {completionSignal ?? 'Agent 1 signaled completion.'}
                </div>
              </div>
            )}
          </div>

          <div className="composer">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                interviewDone ? 'Interview is complete. Generate the memo.' : 'Type your answer…'
              }
              rows={3}
              disabled={!!loading || interviewDone}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void sendAnswer()
              }}
            />
            <div className="composerRow">
              <div className="hint">Send with Ctrl/⌘ + Enter</div>
              <button className="btn" type="button" disabled={!canSend} onClick={() => void sendAnswer()}>
                Send
              </button>
            </div>
          </div>

          {error && <div className="error">{error}</div>}
        </section>

        <section className="panel">
          <div className="panelHeader">
            <div className="panelTitle">Decision memo</div>
            <div className="panelMeta">Agent 2</div>
          </div>

          <div className="memo">
            {!memo && (
              <div className="empty">
                <div className="emptyTitle">Ready when you are</div>
                <div className="emptyBody">
                  Complete the interview, then generate a structured memo with the required sections.
                </div>
              </div>
            )}
            {memo && <pre className="memoPre">{memo}</pre>}
          </div>

          <div className="footerActions">
            <button
              className="btn"
              type="button"
              disabled={!interviewDone || !!loading}
              onClick={() => void generateMemo()}
            >
              {loading === 'memo' ? 'Generating…' : 'Generate memo'}
            </button>
            {memo && (
              <button
                className="btn ghost"
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(memo)
                }}
              >
                Copy
              </button>
            )}
            {memo && (
              <button
                className="btn ghost"
                type="button"
                onClick={() => void downloadMemoAsDocx(memo)}
              >
                Download as Word document
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}

export default App
