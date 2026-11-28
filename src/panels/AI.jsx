import { useI18n } from '../hooks/useI18n'
import { useState, useRef, useEffect, useMemo } from 'react'
import { useStore, usePersistedStore, partnerConfig } from '../store'
import { fmt, parseDate, pName, SYS_CATS } from '../lib/supabase'
import { LOCALE_NAMES } from '../i18n/locales'
import { askAI } from '../lib/aiClient'
import s from './AI.module.css'

const QUICK = [
  'Summarise this month\'s spending',
  'Give me a daily management briefing',
  'Forecast next month\'s spending',
  'Detect unusual or duplicate expenses',
  'Which projects are most profitable?',
  'Compare category spend against budgets',
  'Who received the most payments?',
  'Which category is costing the most?',
  'Show me the advance/loan balance',
  'How much did each partner spend this month?',
  'What are my top 5 payees overall?',
  'Compare this month vs last month',
]

function buildContext(entries, incomes, activeCompany, languageName) {
  const sym = activeCompany?.currency === 'USD' ? '$' : activeCompany?.currency === 'EUR' ? '€' : '₹'
  const cfg  = partnerConfig(activeCompany)
  const now  = new Date()

  // Summary stats
  const approved = entries.filter(e => e.status !== 'rejected')
  const total    = approved.reduce((s, e) => s + (e.amount || 0), 0)

  const thisMonth = approved.filter(e => {
    const d = parseDate(e.date)
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
  })
  const monthTotal = thisMonth.reduce((s, e) => s + (e.amount || 0), 0)

  // By category
  const byCat = {}
  approved.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + (e.amount || 0) })
  const catSummary = Object.entries(byCat).sort((a,b) => b[1]-a[1])
    .map(([n, a]) => `  ${n}: ${sym}${a.toLocaleString('en-IN')}`).join('\n')

  // By person (top 10)
  const byPerson = {}
  approved.forEach(e => { if (e.person) byPerson[e.person] = (byPerson[e.person] || 0) + (e.amount || 0) })
  const personSummary = Object.entries(byPerson).sort((a,b) => b[1]-a[1]).slice(0,10)
    .map(([n, a]) => `  ${n}: ${sym}${a.toLocaleString('en-IN')}`).join('\n')

  // Partner split
  const partnerSplit = cfg.partners.map((name, i) => {
    const code = ['S','R','P3','P4','P5','P6','P7','P8'][i] || `P${i+1}`
    const tot  = approved.filter(e => e.partner === code).reduce((s, e) => s + (e.amount || 0), 0)
    return `  ${name}: ${sym}${tot.toLocaleString('en-IN')}`
  }).join('\n')

  // Recent 20 entries (formatted)
  const recent = [...approved].sort((a,b) => parseDate(b.date) - parseDate(a.date)).slice(0, 20)
    .map(e => `  ${e.date} | ${e.person} | ${e.description || e.category} | ${sym}${e.amount} | ${e.category}${e.payMode ? ' | '+e.payMode : ''}`)
    .join('\n')

  // This month entries
  const thisMonthEntries = thisMonth.sort((a,b) => parseDate(b.date) - parseDate(a.date))
    .map(e => `  ${e.date} | ${e.person} | ${e.description || e.category} | ${sym}${e.amount} | ${e.category}`)
    .join('\n')

  // Advances
  const advances = approved.filter(e => e.category === 'Advance / Hand Loan')
  const advTotal  = advances.reduce((s, e) => s + (e.amount || 0), 0)

  const monthCount = {}
  approved.forEach(entry => {
    const date = parseDate(entry.date)
    if (Number.isNaN(date.getTime())) return
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    monthCount[key] = (monthCount[key] || 0) + (entry.amount || 0)
  })
  const monthlyTrend = Object.entries(monthCount).sort(([a],[b]) => a.localeCompare(b)).slice(-6)
    .map(([month, amount]) => `  ${month}: ${sym}${amount.toLocaleString('en-IN')}`).join('\n')

  const duplicateCandidates = []
  const seen = new Map()
  approved.forEach(entry => {
    const key = `${entry.date}|${entry.person}|${entry.amount}|${entry.category}`
    if (seen.has(key)) duplicateCandidates.push(entry)
    seen.set(key, entry)
  })
  const duplicateSummary = duplicateCandidates.slice(0, 10)
    .map(entry => `  ${entry.date} | ${entry.person} | ${entry.category} | ${sym}${entry.amount}`).join('\n')

  const incomeRows = (incomes || []).filter(row => row.status !== 'rejected')
  const incomeTotal = incomeRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  const thisMonthIncome = incomeRows.filter(row => {
    const date = parseDate(row.date)
    return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear()
  }).reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  const projectTotals = {}
  incomeRows.forEach(row => {
    if (!row.project_id) return
    const key = String(row.project_id)
    projectTotals[key] = projectTotals[key] || { income: 0, cost: 0 }
    projectTotals[key].income += Number(row.amount) || 0
  })
  approved.forEach(entry => {
    if (!entry.project_id) return
    const key = String(entry.project_id)
    projectTotals[key] = projectTotals[key] || { income: 0, cost: 0 }
    projectTotals[key].cost += Number(entry.amount) || 0
  })
  const projectSummary = Object.entries(projectTotals)
    .map(([projectId, totals]) => `  Project ${projectId}: income ${sym}${totals.income.toLocaleString('en-IN')}, cost ${sym}${totals.cost.toLocaleString('en-IN')}, margin ${sym}${(totals.income - totals.cost).toLocaleString('en-IN')}`)
    .join('\n')

  let budgets = {}
  try {
    budgets = JSON.parse(localStorage.getItem(`wb_budgets_${activeCompany?.id}`) || '{}')
  } catch {
    budgets = {}
  }
  const budgetSummary = Object.entries(budgets).map(([category, limit]) => {
    const actual = thisMonth.filter(e => e.category === category).reduce((sum, e) => sum + (e.amount || 0), 0)
    return `  ${category}: spent ${sym}${actual.toLocaleString('en-IN')} of ${sym}${Number(limit).toLocaleString('en-IN')}`
  }).join('\n')

  return `You are a helpful construction finance assistant for WorkBills.
Company: ${activeCompany?.name || 'Unknown'} (${activeCompany?.currency || 'INR'})
Partners: ${cfg.partners.join(', ') || 'Solo'}
Today: ${now.toLocaleDateString('en-IN', { weekday:'long', day:'numeric', month:'long', year:'numeric' })}

=== OVERALL SUMMARY ===
Total entries: ${approved.length}
All-time spend: ${sym}${total.toLocaleString('en-IN')}
This month (${now.toLocaleString('en-IN', { month:'long', year:'numeric' })}): ${sym}${monthTotal.toLocaleString('en-IN')} across ${thisMonth.length} entries
Total advances outstanding: ${sym}${advTotal.toLocaleString('en-IN')}

=== SPEND BY CATEGORY ===
${catSummary || '  No data'}

=== TOP PAYEES (all time) ===
${personSummary || '  No data'}

=== PARTNER SPLIT (all time) ===
${partnerSplit || '  N/A (solo mode)'}

=== THIS MONTH'S ENTRIES ===
${thisMonthEntries || '  No entries this month'}

=== RECENT 20 ENTRIES ===
${recent || '  No entries'}

=== MONTHLY TREND (latest 6 months) ===
${monthlyTrend || '  No monthly data'}

=== INCOME AND PROJECT HEALTH ===
All-time income: ${sym}${incomeTotal.toLocaleString('en-IN')}
This month income: ${sym}${thisMonthIncome.toLocaleString('en-IN')}
${projectSummary || '  No project-level income/cost data'}

=== BUDGET LIMITS ===
${budgetSummary || '  No budgets configured'}

=== POSSIBLE DUPLICATES ===
${duplicateSummary || '  No obvious duplicates found'}

For forecasting, use the monthly trend and clearly state assumptions and confidence. For anomaly checks, compare duplicate keys and unusually large values. For project health, calculate income minus costs and identify low margins. For briefings, provide:
1. headline
2. spending trend
3. budget risks
4. project risks
5. 3 concrete actions
Be concise and evidence-based. Use ${sym} for amounts. Answer in ${languageName} by default, even if the user writes in another language.`
}

export default function AIPanel() {
  const { t, locale } = useI18n()
  const { entries, incomes } = useStore()
  const { activeCompany } = usePersistedStore()
  const welcomeText = t('👋 Hi! I’m your WorkBills AI assistant. I can analyse {count} expense entries for **{company}**. Ask me anything — spending trends, top payees, monthly summaries, advance balances, or anything else.', { count: entries.length, company: activeCompany?.name || 'your company' })

  const [messages, setMessages] = useState([
    { role: 'assistant', text: welcomeText }
  ])
  const [input,   setInput]   = useState('')
  const [loading, setLoading] = useState(false)
  const [listening, setListening] = useState(false)
  const bottomRef = useRef(null)
  const inputRef  = useRef(null)

  const context = useMemo(() => buildContext(entries, incomes, activeCompany, LOCALE_NAMES[locale]), [entries, incomes, activeCompany, locale])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    setMessages(previous => previous.length === 1 && previous[0].role === 'assistant'
      ? [{ ...previous[0], text: welcomeText }]
      : previous)
  }, [welcomeText])

  const send = async (text) => {
    const q = (text || input).trim()
    if (!q || loading) return
    setInput('')

    const userMsg = { role: 'user', text: q }
    setMessages(prev => [...prev, userMsg])
    setLoading(true)

    // Build history for multi-turn (last 6 messages, skip the welcome)
    const history = messages.slice(1).concat(userMsg)
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .slice(-6)
      .map(m => ({ role: m.role, content: m.text }))

    try {
      const reply = await askAI({
        system: context,
        messages: history,
        maxTokens: 1000,
        temperature: 0.2,
      }) || t('Sorry, I could not get a response. Please try again.')
      setMessages(prev => [...prev, { role: 'assistant', text: reply }])
    } catch (err) {
      setMessages(prev => [...prev, { role: 'assistant', text: t('⚠️ Connection error. Please check your internet and try again.') }])
    }

    setLoading(false)
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const clear = () => setMessages([{
    role: 'assistant',
    text: t('👋 Conversation cleared. I still have access to all **{count} entries** for {company}. Ask me anything!', { count: entries.length, company: activeCompany?.name })
  }])

  const startVoice = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) {
      setMessages(prev => [...prev, {
        role: 'assistant',
        text: t('Voice input is not available in this browser. You can still type your question.')
      }])
      return
    }

    const recognition = new SpeechRecognition()
    recognition.lang = LOCALE_NAMES[locale]?.startsWith('Hindi') ? 'hi-IN'
      : LOCALE_NAMES[locale]?.startsWith('Telugu') ? 'te-IN'
      : 'en-IN'
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognition.onstart = () => setListening(true)
    recognition.onresult = event => {
      const transcript = event.results?.[0]?.[0]?.transcript || ''
      if (transcript) setInput(transcript)
    }
    recognition.onerror = () => setListening(false)
    recognition.onend = () => setListening(false)
    recognition.start()
  }

  return (
    <div className={s.panel}>
      {/* Header */}
      <div className={s.header}>
        <div className={s.headerLeft}>
          <div className={s.aiIcon}>🤖</div>
          <div>
            <div className={s.headerTitle}>{t("AI Assistant")}</div>
            <div className={s.headerSub}>{entries.length}{' '}{t("entries ·")}{' '}{activeCompany?.name}</div>
          </div>
        </div>
        <button className={s.clearBtn} onClick={clear} title={t("Clear chat")}>{t("↺ Clear")}</button>
      </div>

      {/* Quick prompts */}
      <div className={s.quickRow}>
        {QUICK.map(q => (
          <button key={q} className={s.quickBtn} onClick={() => send(t(q))} disabled={loading}>{t(q)}</button>
        ))}
      </div>

      {/* Messages */}
      <div className={s.messages}>
        {messages.map((m, i) => (
          <div key={i} className={s.msgWrap + ' ' + (m.role === 'user' ? s.msgUser : s.msgBot)}>
            {m.role === 'assistant' && <div className={s.botAvatar}>🤖</div>}
            <div className={s.bubble}>
              <MdText text={m.text} />
            </div>
          </div>
        ))}
        {loading && (
          <div className={s.msgWrap + ' ' + s.msgBot}>
            <div className={s.botAvatar}>🤖</div>
            <div className={s.bubble + ' ' + s.thinking}>
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className={s.inputBar}>
        <button
          type="button"
          className={s.voiceBtn + (listening ? ' ' + s.voiceActive : '')}
          onClick={startVoice}
          disabled={loading}
          aria-label={listening ? t('Listening') : t('Voice input')}
          title={t('Voice input')}
        >
          {listening ? '●' : '🎙'}
        </button>
        <input
          ref={inputRef}
          className={s.input}
          placeholder={t("Ask anything about your expenses…")}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && !e.shiftKey && send()}
          disabled={loading}
        />
        <button
          className={s.sendBtn + (loading || !input.trim() ? ' ' + s.sendDisabled : '')}
          onClick={() => send()}
          disabled={loading || !input.trim()}
        >
          {loading ? '…' : '↑'}
        </button>
      </div>
    </div>
  )
}

// Minimal markdown renderer (bold, newlines, bullets)
function MdText({ text }) {
  const { t } = useI18n()
  const lines = text.split('\n')
  return (
    <div className={s.mdText}>
      {lines.map((line, i) => {
        if (!line.trim()) return <br key={i} />
        const isBullet = /^[-•*]\s/.test(line)
        const content  = parseBold(isBullet ? line.replace(/^[-•*]\s/, '') : line)
        return isBullet
          ? <div key={i} className={s.mdBullet}>• {content}</div>
          : <div key={i}>{content}</div>
      })}
    </div>
  )
}

function parseBold(line) {
  const parts = line.split(/\*\*(.*?)\*\*/)
  return parts.map((p, i) =>
    i % 2 === 1 ? <strong key={i}>{p}</strong> : p
  )
}
