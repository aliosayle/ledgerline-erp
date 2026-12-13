import { useState } from 'react'
import { PageHead, useAction } from '../components/ui'
import { post } from '../lib/api'
import { useFetch } from '../lib/hooks'
import { useLang } from '../lib/i18n'

type Message = { id: number; role: 'user' | 'assistant'; content: string; created_at: string }
type Thread = { id: number; title: string; mode: 'qa' | 'commentary'; messages: Message[]; updated_at: string }

export default function AiChat() {
  const { t } = useLang()
  const { data, error, reload } = useFetch<{ results: Thread[] }>('/ai-chat-threads/', { page_size: 100 })
  const [thread, setThread] = useState<Thread | null>(null)
  const [draft, setDraft] = useState('')
  const { run, busy } = useAction()

  const send = async (mode: 'qa' | 'commentary', message: string) => {
    if (!message.trim()) return
    const r = await run(() => post<Thread>('/ai-chat-threads/send/', { thread_id: thread?.id, message, mode }))
    if (r) { setThread(r); setDraft(''); reload() }
  }

  const moduleOff = /module 'ai' is not enabled/i.test(error || '')

  return (
    <>
      <PageHead title={t('AI Chat', 'محادثة الذكاء الاصطناعي')}
        sub={t('Ask about this company\'s own real numbers -- every answer is read-only and comes from the same reports you can already see.',
               'اسأل عن أرقام هذه الشركة الحقيقية -- كل إجابة للقراءة فقط وتأتي من نفس التقارير التي يمكنك رؤيتها بالفعل.')}
        actions={<button className="sm" onClick={() => { setThread(null); setDraft('') }}>{t('+ New chat', '+ محادثة جديدة')}</button>} />
      {moduleOff
        ? <div className="alert warn">{t("AI features aren't turned on for this company yet. A Controller or CFO can enable the \"ai\" module under Accounting Setup → Company.",
                                          'ميزات الذكاء الاصطناعي غير مُفعّلة لهذه الشركة بعد. يمكن لمراقب مالي أو مدير مالي تفعيل وحدة "ai" من إعدادات الحسابات ← الشركة.')}</div>
        : error ? <div className="alert bad">{error}</div>
        : <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
            <div className="card" style={{ width: 240, flexShrink: 0 }}>
              {(data?.results || []).map((th) => (
                <div key={th.id} onClick={() => setThread(th)}
                  style={{ padding: '6px 4px', cursor: 'pointer', fontWeight: thread?.id === th.id ? 600 : 400 }}>
                  {th.title || t('(untitled)', '(بدون عنوان)')}
                </div>
              ))}
              {!data?.results?.length && <div className="sub">{t('No conversations yet.', 'لا توجد محادثات بعد.')}</div>}
            </div>
            <div className="card" style={{ flex: 1, minWidth: 320 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12 }}>
                {(thread?.messages || []).map((m) => (
                  <div key={m.id} style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '80%' }}>
                    <div className={m.role === 'user' ? 'alert info' : 'alert'} style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
                  </div>
                ))}
                {!thread && <div className="sub">{t('Ask a question, or draft a commentary, to start.', 'اطرح سؤالاً أو اطلب تعليقًا لتبدأ.')}</div>}
              </div>
              <div className="row" style={{ gap: 8 }}>
                <textarea rows={2} style={{ flex: 1 }} value={draft} onChange={(e) => setDraft(e.target.value)}
                  placeholder={t('Ask about this company\'s numbers...', 'اسأل عن أرقام هذه الشركة...')} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button className="primary" disabled={busy || !draft.trim()} onClick={() => send('qa', draft)}>{t('Ask', 'اسأل')}</button>
                  <button className="sm" disabled={busy}
                    onClick={() => send('commentary', draft.trim() || t('Draft a plain-English commentary on this period\'s financial performance.',
                                                                         'اكتب تعليقًا بلغة بسيطة على الأداء المالي لهذه الفترة.'))}>
                    {t('Draft commentary', 'صياغة تعليق')}
                  </button>
                </div>
              </div>
            </div>
          </div>}
    </>
  )
}
