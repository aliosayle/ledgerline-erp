import { useEffect, useRef, useState } from 'react'
import { AccountSelect, PartnerSelect, TaxSelect } from '../components/pickers'
import { DataTable, Field, Modal, PageHead, useAction } from '../components/ui'
import { fetchBlobUrl, post, upload } from '../lib/api'
import { useAuth } from '../lib/auth'
import { fmtDate } from '../lib/format'
import { useFetch, useOptions } from '../lib/hooks'
import { useLang } from '../lib/i18n'

export default function AiReview() {
  const { t } = useLang()
  const { can } = useAuth()
  const { data, error, reload } = useFetch<any>('/ai-suggestions/', { status: 'pending', page_size: 100 })
  const [open, setOpen] = useState<any>(null)
  const moduleOff = /module 'ai' is not enabled/i.test(error || '')
  const extractFile = useRef<HTMLInputElement>(null)
  const { run: runExtract, busy: extracting } = useAction()
  const onExtract = async (file: File | undefined) => {
    if (!file) return
    const form = new FormData()
    form.append('file', file)
    const suggestion = await runExtract(() => upload('/ai/extract-document/', form), t('Extracted -- review before it becomes a bill', 'تم الاستخراج -- راجعه قبل أن يصبح فاتورة'))
    if (extractFile.current) extractFile.current.value = ''
    if (suggestion) reload()
  }
  return (
    <>
      <PageHead title={t('AI Review', 'مراجعة الذكاء الاصطناعي')}
        sub={t('AI-extracted bills wait here until a human reviews and accepts them -- nothing here reaches the books on its own.',
               'تنتظر الفواتير المستخرجة بالذكاء الاصطناعي هنا حتى يراجعها شخص ويقبلها -- لا شيء هنا يصل إلى الدفاتر من تلقاء نفسه.')}
        actions={can('ai.suggestion.use') && <>
          <input ref={extractFile} type="file" style={{ display: 'none' }} accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => onExtract(e.target.files?.[0])} />
          <button className="primary" disabled={extracting} onClick={() => extractFile.current?.click()}>{t('📎 Extract from file', '📎 استخراج من ملف')}</button>
        </>} />
      {moduleOff
        ? <div className="alert warn">{t("AI features aren't turned on for this company yet. A Controller or CFO can enable the \"ai\" module under Accounting Setup → Company.",
                                          'ميزات الذكاء الاصطناعي غير مُفعّلة لهذه الشركة بعد. يمكن لمراقب مالي أو مدير مالي تفعيل وحدة "ai" من إعدادات الحسابات ← الشركة.')}</div>
        : error ? <div className="alert bad">{error}</div>
        : <div className="card">
            <DataTable rows={data?.results} onRow={setOpen} empty={t('No AI suggestions waiting for review.', 'لا توجد مقترحات ذكاء اصطناعي بانتظار المراجعة.')} cols={[
              { key: 'created_at', title: t('Received', 'تم الاستلام'), render: (r) => fmtDate(r.created_at) },
              { key: 'kind', title: t('Type', 'النوع'),
               render: (r) => r.kind === 'anomaly_flag' ? t('Anomaly flag', 'مؤشر شذوذ') : t('Document extraction', 'استخراج مستند') },
              { key: 'vendor', title: t('Vendor / detail', 'المورد / التفاصيل'),
               render: (r) => r.kind === 'anomaly_flag' ? (r.suggested_data?.stats?.vendor || '') : (r.suggested_data?.vendor_name || t('(unreadable)', '(غير مقروء)')) },
              { key: 'lines', title: t('Lines', 'السطور'), num: true,
               render: (r) => r.kind === 'anomaly_flag' ? '--' : (r.suggested_data?.lines?.length ?? 0) },
            ]} />
          </div>}
      {open && (open.kind === 'anomaly_flag'
        ? <AnomalyDialog suggestion={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reload() }} />
        : <ReviewDialog suggestion={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reload() }} />)}
    </>
  )
}

type EditLine = { description: string; quantity: string; unit_price: string; account: number | null; tax: number | null }

function ReviewDialog({ suggestion, onClose, onDone }: { suggestion: any; onClose: () => void; onDone: () => void }) {
  const { t } = useLang()
  const { run, busy } = useAction()
  const sd = suggestion.suggested_data || {}
  const accounts = useOptions<any>('/accounts/')
  const accByCode: Record<string, any> = Object.fromEntries(accounts.map((a: any) => [a.code, a]))
  const accById: Record<number, any> = Object.fromEntries(accounts.map((a: any) => [a.id, a]))
  const taxes = useOptions<any>('/taxes/', { scope: 'purchase' })
  const taxByCode: Record<string, any> = Object.fromEntries(taxes.map((x: any) => [x.code, x]))
  const taxById: Record<number, any> = Object.fromEntries(taxes.map((x: any) => [x.id, x]))

  const [partner, setPartner] = useState<number | null>(null)
  const [date, setDate] = useState(sd.document_date || '')
  const [reference, setReference] = useState(sd.reference || '')
  const [lines, setLines] = useState<EditLine[]>(() => (sd.lines || []).map((l: any) => ({
    description: l.description || '', quantity: String(l.quantity ?? 1), unit_price: String(l.unit_price ?? 0),
    account: accByCode[l.account_code]?.id ?? null, tax: l.tax_code ? (taxByCode[l.tax_code]?.id ?? null) : null,
  })))
  const setLine = (i: number, k: keyof EditLine, v: any) => setLines((ls) => ls.map((l, j) => j === i ? { ...l, [k]: v } : l))

  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!suggestion.source_attachment) return
    let active = true
    let url = ''
    fetchBlobUrl(`/attachments/${suggestion.source_attachment}/download/`).then((u) => { if (active) { url = u; setPreview(u) } else URL.revokeObjectURL(u) })
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [suggestion.source_attachment])

  const canSubmit = !!partner && !!date && lines.length > 0 && lines.every((l) => l.account)

  const accept = async () => {
    const data = {
      document_date: date, reference, currency: sd.currency, partner_id: partner,
      lines: lines.map((l) => ({
        description: l.description, quantity: Number(l.quantity) || 1, unit_price: Number(l.unit_price) || 0,
        account_code: l.account ? accById[l.account]?.code : undefined,
        tax_code: l.tax ? taxById[l.tax]?.code : undefined,
      })),
    }
    const r = await run(() => post(`/ai-suggestions/${suggestion.id}/accept/`, { data }), t('Draft bill created', 'تم إنشاء مسودة فاتورة'))
    if (r) onDone()
  }
  const reject = async () => {
    if (await run(() => post(`/ai-suggestions/${suggestion.id}/reject/`), t('Suggestion rejected', 'تم رفض المقترح'))) onDone()
  }

  return (
    <Modal wide title={t('Review AI extraction', 'مراجعة استخراج الذكاء الاصطناعي')} onClose={onClose}
      footer={<>
        <button className="danger" disabled={busy} onClick={reject}>{t('Reject', 'رفض')}</button>
        <span style={{ flex: 1 }} />
        <button className="primary" disabled={busy || !canSubmit} onClick={accept}>{t('Accept & create draft bill', 'قبول وإنشاء مسودة فاتورة')}</button>
      </>}>
      <div className="alert info">{t('Check every field below against the original document -- nothing is saved to the books until you accept.',
                                        'تحقق من كل حقل أدناه مقابل المستند الأصلي -- لا شيء يُحفظ في الدفاتر حتى تقبل.')}</div>
      <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
        {preview && <img src={preview} alt="" style={{ maxWidth: 240, maxHeight: 320, objectFit: 'contain', border: '1px solid var(--border)', borderRadius: 6 }} />}
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="grid form">
            <Field label={t(`Vendor (AI read it as "${sd.vendor_name || '?'}" -- confirm)`, `المورد (قرأه الذكاء الاصطناعي كـ "${sd.vendor_name || '؟'}" -- تأكد)`)}>
              <PartnerSelect kind="vendor" value={partner} onChange={setPartner} />
            </Field>
            <Field label={t('Bill date', 'تاريخ الفاتورة')}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label={t('Reference (bill number)', 'المرجع (رقم الفاتورة)')}><input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          </div>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data lines">
          <thead><tr><th>{t('Description', 'الوصف')}</th><th className="num">{t('Qty', 'الكمية')}</th><th className="num">{t('Unit price', 'سعر الوحدة')}</th><th>{t('Account', 'الحساب')}</th><th>{t('VAT', 'ضريبة القيمة المضافة')}</th></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td><input value={l.description} onChange={(e) => setLine(i, 'description', e.target.value)} /></td>
              <td className="num"><input className="num" value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} /></td>
              <td className="num"><input className="num" value={l.unit_price} onChange={(e) => setLine(i, 'unit_price', e.target.value)} /></td>
              <td><AccountSelect value={l.account} onChange={(v) => setLine(i, 'account', v)} filter={(a) => !a.reconcilable} /></td>
              <td><TaxSelect scope="purchase" value={l.tax} onChange={(v) => setLine(i, 'tax', v)} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {!lines.length && <div className="alert warn">{t("The AI couldn't read any line items from this document -- reject it and enter the bill manually instead.",
                                                           'لم يتمكن الذكاء الاصطناعي من قراءة أي سطور من هذا المستند -- ارفضه وأدخل الفاتورة يدويًا.')}</div>}
    </Modal>
  )
}

const ANOMALY_LABELS: Record<string, [string, string]> = {
  amount_outlier: ['Amount far outside this vendor\'s history', 'مبلغ بعيد جدًا عن سجل هذا المورد'],
  duplicate_invoice: ['Possible duplicate invoice', 'احتمال فاتورة مكررة'],
  near_approval_threshold: ['Amount just under an approval threshold', 'مبلغ أقل بقليل من حد الاعتماد'],
  weekend_posting: ['Posted on a weekend', 'تم الترحيل في عطلة نهاية الأسبوع'],
  fast_new_vendor_payment: ['Payment to a brand-new vendor, very soon after setup', 'دفعة لمورد جديد تمامًا بعد وقت قصير من إضافته'],
}

function AnomalyDialog({ suggestion, onClose, onDone }: { suggestion: any; onClose: () => void; onDone: () => void }) {
  const { t } = useLang()
  const { run, busy } = useAction()
  const sd = suggestion.suggested_data || {}
  const label = ANOMALY_LABELS[sd.anomaly_type]
  const escalate = async () => {
    if (await run(() => post(`/ai-suggestions/${suggestion.id}/escalate/`), t('Flagged as a confirmed issue', 'تم وضع علامة كمشكلة مؤكدة'))) onDone()
  }
  const dismiss = async () => {
    if (await run(() => post(`/ai-suggestions/${suggestion.id}/reject/`), t('Dismissed', 'تم الرفض'))) onDone()
  }
  return (
    <Modal title={t('Review anomaly flag', 'مراجعة مؤشر الشذوذ')} onClose={onClose}
      footer={<>
        <button className="danger" disabled={busy} onClick={dismiss}>{t('Dismiss (false positive)', 'رفض (إنذار كاذب)')}</button>
        <span style={{ flex: 1 }} />
        <button className="primary" disabled={busy} onClick={escalate}>{t('Escalate (confirmed issue)', 'تصعيد (مشكلة مؤكدة)')}</button>
      </>}>
      <div className="alert warn">{label ? t(label[0], label[1]) : sd.anomaly_type}</div>
      <p>{sd.narrative || t('AI explanation unavailable -- showing raw statistics below.', 'شرح الذكاء الاصطناعي غير متاح -- الإحصاءات الخام أدناه.')}</p>
      <div className="grid form">
        {Object.entries(sd.stats || {}).map(([k, v]) => (
          <Field key={k} label={k.replace(/_/g, ' ')}><input readOnly value={String(v)} /></Field>
        ))}
      </div>
    </Modal>
  )
}
