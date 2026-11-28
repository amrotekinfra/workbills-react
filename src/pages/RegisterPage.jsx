import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { devLog } from '../lib/devLog'
import { useToast } from '../components/Toast'
import { useI18n } from '../hooks/useI18n'
import LanguageSelect from '../components/LanguageSelect'
import { checkRateLimit, recordFailedAttempt, resetRateLimit, getCountdownString } from '../lib/rateLimiter'
import { sanitizeName, sanitizeDescription, validateEmail, validateSlug } from '../lib/validators'
import s from './Register.module.css'

const CURRENCIES = [
  { v:'INR', l:'₹ INR — Indian Rupee' },
  { v:'USD', l:'$ USD — US Dollar'    },
  { v:'EUR', l:'€ EUR — Euro'         },
  { v:'AED', l:'د.إ AED — UAE Dirham'  },
]
const EMOJIS = ['🏗️','🏢','🏠','🏭','🌿','⚡','🚀','💼','🔑','📐','🛠️','🌊']
const RESERVED_SLUGS = new Set(['app', 'admin', 'login', 'register', 'api', 'manifest', 'sw', 'demo'])

export default function RegisterPage() {
  const toast = useToast()
  const nav   = useNavigate()
  const { t } = useI18n()

  const [name,     setName]     = useState('')
  const [slug,     setSlug]     = useState('')
  const [email,    setEmail]    = useState('')
  const [currency, setCurrency] = useState('INR')
  const [emoji,    setEmoji]    = useState('🏗️')
  const [slugMsg,  setSlugMsg]  = useState({ ok:false, msg:'' })
  const [partners, setPartners] = useState([{ name:'', email:'' }])
  const [loading,  setLoading]  = useState(false)
  const [done,     setDone]     = useState(null)

  const handleName = val => {
    setName(val)
    const sl = val.toLowerCase()
      .replace(/[^a-z0-9\s-]/g,'')
      .replace(/\s+/g,'-')
      .replace(/-+/g,'-')
      .slice(0,40)
    setSlug(sl)
    if (sl.length >= 3) checkSlug(sl)
  }

  const checkSlug = async val => {
    if (!val || val.length < 3) { setSlugMsg({ ok:false, msg:t('Min 3 characters') }); return false }
    if (RESERVED_SLUGS.has(val)) {
      setSlugMsg({ ok:false, msg:t('This URL is reserved — choose another name') })
      return false
    }
    if (!/^[a-z0-9][a-z0-9-]+[a-z0-9]$/.test(val)) {
      setSlugMsg({ ok:false, msg:t('Lowercase letters, numbers and hyphens only') }); return false
    }
    const { data } = await supabase.from('companies').select('id').eq('slug', val).maybeSingle()
    if (data) { setSlugMsg({ ok:false, msg:t('Already taken — try another name') }); return false }
    setSlugMsg({ ok:true, msg:t('✓  workbills.app/{url}', { url: val }) })
    return true
  }

  const submit = async () => {
    // Rate limit check
    const rateLimit = checkRateLimit(email)
    if (rateLimit.limited) {
      const countdown = getCountdownString(rateLimit.minutesRemaining)
      toast(t('Too many attempts. Try again in {countdown}', { countdown }))
      return
    }

    // Validate email
    const validEmail = validateEmail(email)
    if (!validEmail) { toast(t('Enter a valid email')); return }

    if (!name.trim()) { toast(t('Enter a company name')); return }
    const slugOk = await checkSlug(slug)
    if (!slugOk) { toast(t('Fix the URL before continuing')); return }

    setLoading(true)
    try {
      const pList = partners
        .filter(p => p.name.trim())
        .map(p => ({
          name: sanitizeName(p.name.trim()),
          email: validateEmail(p.email.trim()) || null,
          role: 'partner'
        }))

      // Schema: companies(id uuid, name, subtitle, emoji, color, currency, partners jsonb, slug)
      // NO owner_email column — don't include it
      const { data: co, error: ce } = await supabase
        .from('companies')
        .insert([{
          name:     sanitizeName(name.trim()),
          slug:     slug,
          emoji:    emoji,
          color:    '#3a6652',
          currency: currency,
          partners: pList,       // stored as JSONB
        }])
        .select('id, slug, name, emoji, currency, partners')
        .single()

      if (ce) {
        devLog.error('[RegisterPage] company insert failed')
        recordFailedAttempt(email)
        toast(t('Registration failed: {message}', { message: ce.message || ce.details || t('Database error') }))
        return
      }

      devLog.info('[RegisterPage] company created')

      // Schema: users(id uuid, company_id uuid FK, email, role)
      // company_id MUST be the UUID, not the slug string
      const { error: ue } = await supabase.from('users').insert([{
        company_id: co.id,                    // ← real UUID
        email:      validEmail,
        role:       'owner',
      }])
      if (ue && !ue.message?.includes('duplicate')) {
        devLog.warn('[RegisterPage] users insert warning')
      }

      // Insert partners into users table
      await Promise.all(
        pList.filter(p => p.email).map(p =>
          supabase.from('users').insert([{
            company_id: co.id,                // ← real UUID
            email:      p.email,
            role:       'partner',
          }]).then(r => r.error && devLog.warn('[RegisterPage] partner user insert'))
        )
      )

      // Save to localStorage so findCompany fallback works
      const local = JSON.parse(localStorage.getItem('wb_companies') || '[]')
      local.push({
        id:         co.id,   // UUID
        slug:       slug,
        emoji,
        name:       sanitizeName(name.trim()),
        partners:   pList,
        currency,
        ownerEmail: validEmail,
      })
      localStorage.setItem('wb_companies', JSON.stringify(local))

      devLog.info('[RegisterPage] registration complete')
      resetRateLimit(email)
      setDone({ url: `${window.location.host}/${slug}`, origin: window.location.origin })

    } catch (e) {
      devLog.error('[RegisterPage] fatal error')
      recordFailedAttempt(email)
      toast(t('Registration failed: {message}', { message: e?.message || JSON.stringify(e) }))
    } finally {
      setLoading(false)
    }
  }

  const filledPartners = partners.filter(p => p.name.trim())

  if (done) return (
    <div className={s.overlay}>
      <div className={s.success}>
        <div style={{ fontSize:48, marginBottom:16 }}>🎉</div>
        <h2>{t('Your workspace is ready!')}</h2>
        <p>{t('Sign in with Google to get started. Share your URL with your team.')}</p>
        <div className={s.urlBox}>
          <span>{done.url}</span>
          <button onClick={() => { navigator.clipboard?.writeText(`${done.origin || window.location.origin}/${slug}`); toast(t('Copied!')) }}>{t('Copy')}</button>
        </div>
        <button className={s.submitBtn} onClick={() => nav(`/${slug}`)}>{t('Sign in now →')}</button>
      </div>
    </div>
  )

  return (
    <div className={s.page}>
      <nav className={s.nav}>
        <div className={s.logo} onClick={() => nav('/')}>
          <span className={s.badge}>💼</span> WorkBills
        </div>
        <LanguageSelect />
        <Link to="/login" className={s.link}>{t('Sign in →')}</Link>
      </nav>

      <div className={s.body}>
        <div className={s.form}>
          <h1>{t('Register your company')}</h1>
          <p className={s.sub}>{t('Free forever. Your own private URL. Works on mobile.')}</p>

          {/* Emoji */}
          <div className={s.field}>
            <label className={s.lbl}>{t('Company emoji')}</label>
            <div className={s.emojiRow}>
              {EMOJIS.map(e => (
                <button key={e} className={s.eBtn + (emoji===e?' '+s.eBtnSel:'')} onClick={() => setEmoji(e)}>{e}</button>
              ))}
            </div>
          </div>

          {/* Name */}
          <div className={s.field}>
            <label className={s.lbl}>{t('Company name')}</label>
            <input className="inp" placeholder={t('e.g. Amrotek Infra')} value={name}
              onChange={e => handleName(e.target.value)} />
          </div>

          {/* Slug */}
          <div className={s.field}>
            <label className={s.lbl}>{t('Your custom URL')}</label>
            <div className={s.slugRow}>
              <span className={s.pre}>workbills.app/</span>
              <input className={s.slugIn} value={slug}
                onChange={e => {
                  const normalized = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-')
                  setSlug(normalized)
                  checkSlug(normalized)
                }} />
            </div>
            {slugMsg.msg && (
              <div className={s.slugMsg + ' ' + (slugMsg.ok ? s.ok : s.bad)}>{slugMsg.msg}</div>
            )}
          </div>

          {/* Email */}
          <div className={s.field}>
            <label className={s.lbl}>{t('Your email (owner)')}</label>
            <input className="inp" type="email" placeholder={t('you@gmail.com')} value={email}
              onChange={e => setEmail(e.target.value)} />
          </div>

          {/* Currency */}
          <div className={s.field}>
            <label className={s.lbl}>{t('Currency')}</label>
            <select className="inp" value={currency} onChange={e => setCurrency(e.target.value)}>
              {CURRENCIES.map(c => <option key={c.v} value={c.v}>{t(c.l)}</option>)}
            </select>
          </div>

          {/* Partners */}
          <div className={s.field}>
            <label className={s.lbl}>{t('Partners')} <span className={s.opt}>{t('optional')}</span></label>
            {partners.map((p, i) => (
              <div key={i} className={s.pRow}>
                <span className={s.pEmoji}>👤</span>
                <div className={s.pInputs}>
                  <input className="inp" placeholder={t('Partner name')} value={p.name}
                    onChange={e => setPartners(prev => prev.map((r,j) => j===i ? {...r, name:e.target.value} : r))} />
                  <input className="inp" type="email" placeholder={t('Email (optional)')} value={p.email}
                    onChange={e => setPartners(prev => prev.map((r,j) => j===i ? {...r, email:e.target.value} : r))} />
                </div>
                {partners.length > 1 && (
                  <button className={s.rm} onClick={() => setPartners(prev => prev.filter((_,j) => j!==i))}>×</button>
                )}
              </div>
            ))}
            <button className={s.addP} onClick={() => setPartners(prev => [...prev, { name:'', email:'' }])}>
              {t('+ Add another partner')}
            </button>
          </div>

          <button className={s.submitBtn} onClick={submit} disabled={loading}>
            {loading ? t('Creating…') : t('Create Company Workspace →')}
          </button>
          <p className={s.terms}>{t('By registering you agree to our terms. Free forever — no credit card.')}</p>
        </div>

        {/* Preview */}
        <div className={s.preview}>
          <div className={s.previewLbl}>{t('Preview')}</div>
          <div className={s.previewCard}>
            <div className={s.previewEmoji}>{emoji}</div>
            <div className={s.previewName}>{name || t('Your Company')}</div>
            <div className={s.previewUrl}>workbills.app/{slug || 'your-company'}</div>
            <div className={s.previewCurr}>{currency}</div>
            {filledPartners.length > 0 && (
              <div className={s.previewPartners}>
                {filledPartners.map((p,i) => (
                  <div key={i} className={s.previewPartner}><span>👤</span> {p.name}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
