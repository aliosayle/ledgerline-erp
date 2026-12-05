import { useCallback, useEffect, useRef, useState } from 'react';
import TextBox from 'devextreme-react/text-box';
import TextArea from 'devextreme-react/text-area';
import { toast } from 'sonner';
import { ImagePlus, Trash2 } from 'lucide-react';
import apiService from '../../services/apiService';

type CompanyInfo = {
  id: string;
  companyName: string | null;
  arabicName: string | null;
  address1: string | null;
  address2: string | null;
  tel1: string | null;
  tel2: string | null;
  fax: string | null;
  email: string | null;
  poBox: string | null;
  registrationNumber: string | null;
  vatNo: string | null;
  note: string | null;
  hasLogo: boolean;
  logoMime: string | null;
};

type FormState = {
  companyName: string;
  arabicName: string;
  address1: string;
  address2: string;
  tel1: string;
  tel2: string;
  fax: string;
  email: string;
  poBox: string;
  registrationNumber: string;
  vatNo: string;
  note: string;
};

const EMPTY: FormState = {
  companyName: '',
  arabicName: '',
  address1: '',
  address2: '',
  tel1: '',
  tel2: '',
  fax: '',
  email: '',
  poBox: '',
  registrationNumber: '',
  vatNo: '',
  note: '',
};

const BOX = { height: 30, stylingMode: 'outlined' as const };

function toForm(c: CompanyInfo | null): FormState {
  if (!c) return { ...EMPTY };
  return {
    companyName: c.companyName || '',
    arabicName: c.arabicName || '',
    address1: c.address1 || '',
    address2: c.address2 || '',
    tel1: c.tel1 || '',
    tel2: c.tel2 || '',
    fax: c.fax || '',
    email: c.email || '',
    poBox: c.poBox || '',
    registrationNumber: c.registrationNumber || '',
    vatNo: c.vatNo || '',
    note: c.note || '',
  };
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`grid min-w-0 gap-0.5 ${className || ''}`}>
      <span className="text-[11px] font-medium leading-none text-slate-600">{label}</span>
      <span className="min-w-0">{children}</span>
    </label>
  );
}

export function CompanyInfoPage() {
  const [, setMeta] = useState<CompanyInfo | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [clearLogo, setClearLogo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const logoObjectUrl = useRef<string | null>(null);

  const setField = useCallback(<K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
  }, []);

  const loadLogoBlob = useCallback(async () => {
    if (logoObjectUrl.current) {
      URL.revokeObjectURL(logoObjectUrl.current);
      logoObjectUrl.current = null;
    }
    try {
      const blob = await apiService.getCompanyInfoLogoBlob();
      const url = URL.createObjectURL(blob);
      logoObjectUrl.current = url;
      setLogoPreview(url);
    } catch {
      setLogoPreview(null);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiService.getCompanyInfo({ seed: true });
      setMeta(res.data);
      setForm(toForm(res.data));
      setLogoDataUrl(null);
      setClearLogo(false);
      if (res.data.hasLogo) await loadLogoBlob();
      else setLogoPreview(null);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to load Company Info');
    } finally {
      setLoading(false);
    }
  }, [loadLogoBlob]);

  useEffect(() => {
    void load();
    return () => {
      if (logoObjectUrl.current) URL.revokeObjectURL(logoObjectUrl.current);
    };
  }, [load]);

  const onPickLogo = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Choose an image file');
      return;
    }
    if (file.size > 2_500_000) {
      toast.error('Logo too large (max ~2.5 MB)');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setLogoDataUrl(dataUrl);
      setLogoPreview(dataUrl);
      setClearLogo(false);
    };
    reader.readAsDataURL(file);
  };

  const onSave = async () => {
    setSaving(true);
    try {
      // Omit dollyReg — keep DB value; UI no longer edits it.
      const body: Record<string, unknown> = { ...form };
      if (clearLogo) body.clearLogo = true;
      else if (logoDataUrl) body.logoDataUrl = logoDataUrl;
      const res = await apiService.updateCompanyInfo(body);
      setMeta(res.data);
      setForm(toForm(res.data));
      setLogoDataUrl(null);
      setClearLogo(false);
      if (res.data.hasLogo) await loadLogoBlob();
      else setLogoPreview(null);
      toast.success('Company Info saved');
    } catch (e: any) {
      toast.error(e?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-company-info-page="1"
      className="flex h-full min-h-0 w-full max-w-none flex-col overflow-hidden bg-white"
    >
      {loading ? (
        <div className="px-3 py-6 text-sm text-slate-500">Loading…</div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-hidden px-3 py-2.5 md:px-4">
            <div className="grid h-full min-h-0 grid-cols-1 gap-x-5 gap-y-2 lg:grid-cols-[7.5rem_minmax(0,1fr)]">
              {/* Logo column */}
              <div className="flex flex-col gap-1.5 lg:pt-0.5">
                <span className="text-[11px] font-medium leading-none text-slate-600">
                  Company Logo
                </span>
                <div className="flex h-[5.5rem] w-[5.5rem] shrink-0 items-center justify-center overflow-hidden border border-slate-200 bg-slate-50">
                  {logoPreview ? (
                    <img
                      src={logoPreview}
                      alt="Company logo"
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-[10px] text-slate-400">No logo</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => onPickLogo(e.target.files?.[0] || null)}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <ImagePlus className="h-3 w-3" />
                    Logo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClearLogo(true);
                      setLogoDataUrl(null);
                      setLogoPreview(null);
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                </div>
              </div>

              {/* Fields — dense 2–3 columns */}
              <div className="grid min-h-0 content-start gap-x-4 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
                <Field label="Company Name" className="sm:col-span-2 xl:col-span-2">
                  <TextBox
                    value={form.companyName}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('companyName', String(e.value || ''))}
                  />
                </Field>
                <Field label="Arabic Company Name">
                  <TextBox
                    value={form.arabicName}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('arabicName', String(e.value || ''))}
                  />
                </Field>
                <Field label="Address 1" className="sm:col-span-2 xl:col-span-2">
                  <TextBox
                    value={form.address1}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('address1', String(e.value || ''))}
                  />
                </Field>
                <Field label="Address 2">
                  <TextBox
                    value={form.address2}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('address2', String(e.value || ''))}
                  />
                </Field>
                <Field label="Tel 1">
                  <TextBox
                    value={form.tel1}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('tel1', String(e.value || ''))}
                  />
                </Field>
                <Field label="Tel 2">
                  <TextBox
                    value={form.tel2}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('tel2', String(e.value || ''))}
                  />
                </Field>
                <Field label="Fax">
                  <TextBox
                    value={form.fax}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('fax', String(e.value || ''))}
                  />
                </Field>
                <Field label="E-mail">
                  <TextBox
                    value={form.email}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('email', String(e.value || ''))}
                  />
                </Field>
                <Field label="Po Box">
                  <TextBox
                    value={form.poBox}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('poBox', String(e.value || ''))}
                  />
                </Field>
                <Field label="Registration Number">
                  <TextBox
                    value={form.registrationNumber}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) =>
                      setField('registrationNumber', String(e.value || ''))
                    }
                  />
                </Field>
                <Field label="Vat No">
                  <TextBox
                    value={form.vatNo}
                    {...BOX}
                    width="100%"
                    onValueChanged={(e) => setField('vatNo', String(e.value || ''))}
                  />
                </Field>
                <Field label="Note" className="sm:col-span-2 xl:col-span-3">
                  <TextArea
                    value={form.note}
                    height={52}
                    stylingMode="outlined"
                    width="100%"
                    onValueChanged={(e) => setField('note', String(e.value || ''))}
                  />
                </Field>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-end border-t border-slate-200 px-3 py-2 md:px-4">
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void onSave()}
              className="inline-flex h-8 items-center rounded bg-brand-ink px-4 text-[12px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
