import { useState, useEffect, useRef } from 'react'
import { useStore, usePersistedStore, ROLE } from '../store'
import { supabase } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { withApiError } from '../lib/apiError'
import { sanitizeName, validateEmail } from '../lib/validators'
import { useDialogAccessibility } from '../hooks/useDialogAccessibility'
import { useProjectOptions } from '../hooks/useProjectOptions'
import { useI18n } from '../hooks/useI18n'
import s from './Team.module.css'

const ROLE_META = {
  owner:   { label: 'Owner',   desc: 'Owner access within assigned projects', color: 'var(--brand)' },
  partner: { label: 'Partner', desc: 'Add/edit and approve within assigned projects', color: '#7c3aed' },
  employee:{ label: 'Employee',desc: 'Add entries to assigned projects; larger expenses require approval', color: '#ea580c' },
}

export default function Team() {
  const { t } = useI18n()
  const toast = useToast()
  const { user, role } = useStore()
  const { activeCompany, activeProjectId } = usePersistedStore()
  const { projects, isLoading: projectsLoading } = useProjectOptions()
  const inviteUrl = `${window.location.origin}/login`

  const [members,   setMembers]   = useState([])
  const [loading,   setLoading]   = useState(true)
  const [showInvite, setShowInvite] = useState(false)
  const [email,     setEmail]     = useState('')
  const [invRole,   setInvRole]   = useState('employee')
  const [invProjectId, setInvProjectId] = useState('')
  const [invName,   setInvName]   = useState('')
  const [saving,    setSaving]    = useState(false)
  const loadRequest = useRef(0)
  const inviteDialogRef = useRef(null)

  useDialogAccessibility(showInvite, inviteDialogRef, () => setShowInvite(false))

  const isOwner = role === 'owner'

  useEffect(() => {
    if (!invProjectId && projects.length) {
      setInvProjectId(projects.some(project => project.id === activeProjectId)
        ? activeProjectId
        : projects[0].id)
    }
  }, [activeProjectId, invProjectId, projects])

  useEffect(() => { load() }, [activeCompany?.id])

  const load = async () => {
    if (!activeCompany?.id) {
      loadRequest.current += 1
      setMembers([])
      setLoading(false)
      return
    }
    const requestId = ++loadRequest.current
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('users').select('*').eq('company_id', activeCompany.id)
      if (requestId !== loadRequest.current) return
      if (!error && data) {
        setMembers(data)
      } else {
        const partners = activeCompany?.partners || []
        setMembers(partners.map((p, i) => ({
          id: `p_${i}`,
          email: p.email || '',
          role: p.role || 'partner',
          name: p.name || '',
          local: true,
        })))
      }
    } catch {
      if (requestId !== loadRequest.current) return
      const partners = activeCompany?.partners || []
      setMembers(partners.map((p, i) => ({
        id: `p_${i}`,
        email: p.email || '',
        role: p.role || 'partner',
        name: p.name || '',
        local: true,
      })))
    } finally {
      if (requestId === loadRequest.current) setLoading(false)
    }
  }

  const invite = async () => {
    const validEmail = validateEmail(email)
    if (!validEmail) { toast(t('Enter a valid email')); return }
    if (!projects.some(project => project.id === invProjectId)) {
      toast(t('Select a project before inviting a team member'))
      return
    }

    setSaving(true)
    try {
      const result = await withApiError(
        () => supabase.from('users').insert([{
          company_id: activeCompany.id,
          email: validEmail,
          role: invRole,
          project_ids: [invProjectId],
        }]),
        '[Team] invite'
      )

      if (!result.success) {
        toast(result.error.message)
        return
      }

      toast(t('✓ {email} invited as {role} for {project}', {
        email: validEmail,
        role: t(ROLE_META[invRole]?.label || invRole),
        project: projects.find(project => project.id === invProjectId)?.name,
      }))
      loadRequest.current += 1
      setMembers(prev => [...prev, {
        id: Date.now(), email: validEmail, role: invRole,
        name: sanitizeName(invName.trim()), project_ids: [invProjectId],
      }])
      setLoading(false)
      setEmail('')
      setInvName('')
      setInvRole('employee')
      setInvProjectId('')
      setShowInvite(false)
    } finally {
      setSaving(false)
    }
  }

  const changeRole = async (id, newRole) => {
    if (!isOwner) { toast(t('Only the owner can change roles')); return }

    const result = await withApiError(
      () => supabase.from('users').update({ role: newRole }).eq('id', id),
      '[Team] changeRole'
    )

    if (result.success) {
      setMembers(prev => prev.map(m => m.id === id ? { ...m, role: newRole } : m))
      toast(t('✓ Role updated'))
    } else {
      toast(result.error.message)
    }
  }

  const changeProjectAccess = async (member, projectId) => {
    if (!isOwner) { toast(t('Only the owner can change project access')); return }
    if (member.local) { toast(t('This local team member cannot be updated in Supabase')); return }
    if (projectId && !projects.some(project => String(project.id) === String(projectId))) {
      toast(t('Select a valid project'))
      return
    }

    const projectIds = projectId ? [String(projectId)] : []
    const result = await withApiError(
      () => supabase.from('users').update({ project_ids: projectIds }).eq('id', member.id),
      '[Team] changeProjectAccess'
    )

    if (result.success) {
      setMembers(prev => prev.map(item =>
        item.id === member.id ? { ...item, project_ids: projectIds } : item
      ))
      toast(projectId
        ? t('✓ {email} assigned to {project}', {
          email: member.email,
          project: projects.find(project => String(project.id) === String(projectId))?.name,
        })
        : t('✓ {email} now has unrestricted company data access', { email: member.email }))
    } else {
      toast(result.error.causeMessage || result.error.message)
    }
  }

  const remove = async (id, email) => {
    if (!isOwner) { toast(t('Only the owner can remove members')); return }
    if (email === user?.email) { toast(t("You can't remove yourself")); return }
    if (!confirm(t('Remove {email}?', { email }))) return

    const result = await withApiError(
      () => supabase.from('users').delete().eq('id', id),
      '[Team] remove'
    )

    if (result.success) {
      setMembers(prev => prev.filter(m => m.id !== id))
      toast(t('Member removed'))
    } else {
      toast(result.error.message)
    }
  }

  return (
    <div className={s.panel}>
      <div className={s.toolbar}>
        <h2 className={s.title}>{t('Team')}</h2>
        {isOwner && (
          <button className="btn-prim" onClick={() => setShowInvite(true)} disabled={!projects.length || projectsLoading}>
            {t('+ Invite')}
          </button>
        )}
      </div>

      {/* Role legend */}
      <div className={s.legend}>
        {Object.entries(ROLE_META).map(([k, m]) => (
          <div key={k} className={s.legendItem}>
            <span className={s.roleDot} style={{ background: m.color }} />
            <div>
              <div style={{ fontSize:12, fontWeight:700 }}>{t(m.label)}</div>
              <div style={{ fontSize:11, color:'var(--txt3)' }}>{t(m.desc)}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Member list */}
      {loading ? (
        <div className="empty-state"><div className="icon">⏳</div><p>{t('Loading…')}</p></div>
      ) : (
        <div className={s.list}>
          {members.map(m => {
            const rm = ROLE_META[m.role] || ROLE_META.employee
            const isMe = m.email === user?.email
            const assignedProjectIds = (m.project_ids || []).map(String)
            const projectAccessValue = assignedProjectIds.length === 1
              ? assignedProjectIds[0]
              : assignedProjectIds.length > 1 ? '__multiple__' : ''
            return (
              <div key={m.id} className={s.memberRow}>
                <div className={s.memberAv} style={{ background: rm.color + '22', color: rm.color }}>
                  {(m.email||'?')[0].toUpperCase()}
                </div>
                <div className={s.memberInfo}>
                  <div className={s.memberEmail}>{m.email} {isMe && <span className={s.youTag}>{t('you')}</span>}</div>
                  {m.name && <div className={s.memberName}>{m.name}</div>}
                  {(m.project_ids || []).length > 0 && (
                    <div className={s.memberName}>
                      {t('Project: {projects}', { projects: (m.project_ids || []).map(id => projects.find(project => String(project.id) === String(id))?.name || t('Assigned project')).join(', ') })}
                    </div>
                  )}
                  <span className={s.roleBadge} style={{ background: rm.color + '18', color: rm.color }}>
                    {rm.label}
                  </span>
                </div>
                {isOwner && !isMe && (
                  <div className={s.memberActions}>
                    {!m.local && projects.length > 0 && (
                      <select
                        className={s.roleSelect}
                        aria-label={t('Project access for {email}', { email: m.email })}
                        value={projectAccessValue}
                        onChange={event => changeProjectAccess(m, event.target.value)}
                      >
                        <option value="">{t('All company data (unrestricted)')}</option>
                        {projectAccessValue === '__multiple__' && (
                          <option value="__multiple__" disabled>{t('Multiple projects assigned')}</option>
                        )}
                        {projects.map(project => (
                          <option key={project.id} value={project.id}>{project.name}</option>
                        ))}
                      </select>
                    )}
                    <select
                      className={s.roleSelect}
                      value={m.role}
                      onChange={e => changeRole(m.id, e.target.value)}
                    >
                      <option value="owner">{t('Owner')}</option>
                      <option value="partner">{t('Partner')}</option>
                      <option value="employee">{t('Employee')}</option>
                    </select>
                    <button className={s.removeBtn} onClick={() => remove(m.id, m.email)}>✕</button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {!projectsLoading && projects.length === 0 && isOwner && (
        <div className="empty-state"><p>{t('Create a project before inviting project-scoped team members.')}</p></div>
      )}

      {/* Share link */}
      <div className="card" style={{ margin:'12px 14px' }}>
        <div className="card-hdr">{t('Invite Link')}</div>
        <div style={{ padding:'12px 14px' }}>
          <p style={{ fontSize:13, color:'var(--txt3)', marginBottom:10, lineHeight:1.6 }}>
            {t('Team members can sign in with Google using their invited email:')}
          </p>
          <div className={s.urlBox}>
            <a className={s.urlText} href={inviteUrl} target="_blank" rel="noreferrer">
              {inviteUrl.replace(/^https?:\/\//, '')}
            </a>
            <button className={s.copyBtn} onClick={async () => {
              try {
                await navigator.clipboard.writeText(inviteUrl)
                toast(t('Copied!'))
              } catch {
                toast(t('Copy unavailable. Open the link and copy it from the address bar.'))
              }
            }}>{t('Copy')}</button>
          </div>
        </div>
      </div>

      {/* Invite modal */}
      {showInvite && (
        <>
          <div className={s.overlay} onClick={() => setShowInvite(false)} />
          <div ref={inviteDialogRef} className={s.modal + ' rise'} role="dialog" aria-modal="true" aria-labelledby="team-invite-title" tabIndex={-1}>
            <div className={s.modalContent}>
              <div className={s.modalHdr}>
                <h3 id="team-invite-title">{t('Invite Team Member')}</h3>
                <button className={s.closeBtn} aria-label={t('Close invite dialog')} onClick={() => setShowInvite(false)}>✕</button>
              </div>

              <div className={s.field}>
                <label className={s.lbl}>{t('Email')}</label>
                <input className="inp" type="email" placeholder={t('member@email.com')} value={email} onChange={e => setEmail(e.target.value)} />
              </div>
              <div className={s.field}>
                <label className={s.lbl}>{t('Name')} <span style={{fontWeight:400,color:'var(--txt4)'}}>{t('optional')}</span></label>
                <input className="inp" placeholder={t('Their name')} value={invName} onChange={e => setInvName(e.target.value)} />
              </div>
              <div className={s.field}>
                <label className={s.lbl}>{t('Role')}</label>
                <div className={s.rolePicker}>
                  {Object.entries(ROLE_META).map(([k, m]) => (
                    <button
                      key={k}
                      className={s.rolePick + (invRole === k ? ' ' + s.rolePickSel : '')}
                      style={invRole === k ? { borderColor: m.color, background: m.color + '14', color: m.color } : {}}
                      onClick={() => setInvRole(k)}
                    >
                      <div style={{ fontWeight:800, fontSize:13 }}>{t(m.label)}</div>
                      <div style={{ fontSize:11, color:'inherit', opacity:.75 }}>{t(m.desc)}</div>
                    </button>
                  ))}
                </div>
              </div>
              <div className={s.field}>
                <label className={s.lbl}>{t('Project access')}</label>
                <select
                  className="inp"
                  value={invProjectId}
                  onChange={event => setInvProjectId(event.target.value)}
                  disabled={projectsLoading || !projects.length}
                >
                  <option value="">{t('Select a project…')}</option>
                  {projects.map(project => (
                    <option key={project.id} value={project.id}>{project.emoji || '📁'} {project.name}</option>
                  ))}
                </select>
                <div style={{fontSize:11,color:'var(--txt3)',marginTop:5}}>
                  {t('This member will only be able to access the selected project.')}
                </div>
              </div>
            </div>
            <div className={s.modalFooter}>
              <button className={s.inviteSubmit} onClick={invite} disabled={saving}>{saving ? t('Inviting…') : t('Send Invite')}</button>
              <p style={{ fontSize:11, color:'var(--txt4)', marginTop:10, textAlign:'center' }}>
                {t("They'll only have access to the selected project after signing in with this email via Google.")}
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
