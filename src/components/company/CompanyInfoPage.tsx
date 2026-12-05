import { useCallback, useEffect, useRef, useState } from 'react';
import TextBox from 'devextreme-react/text-box';
import TextArea from 'devextreme-react/text-area';
import { toast } from 'sonner';
import { Building2, ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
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
  dollyReg: string | null;
  hasLogo: boolean;
  logoMime: string | null;
  sourceSystem: string | null;
  importedAt: string | null;
  updatedAt: string | null;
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
  dollyReg: string;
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
  dollyReg: '',
};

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
    dollyReg: c.dollyReg || '',
  };
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1 sm:grid-cols-[minmax(10rem,14rem)_minmax(0,1fr)] sm:items-center sm:gap-x-4">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <span className="min-w-0">{children}</span>
    </label>
  );
}

export function CompanyInfoPage() {
  const [meta, setMeta] = useState<CompanyInfo | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [clearLogo, setClearLogo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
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

  const onImport = async () => {
    setImporting(true);
    try {
      const res = await apiService.importCompanyInfoFromMinerva();
      setMeta(res.data);
      setForm(toForm(res.data));
      setLogoDataUrl(null);
      setClearLogo(false);
      if (res.data.hasLogo) await loadLogoBlob();
      else setLogoPreview(null);
      toast.success(
        res.data.companyName
          ? `Imported from Minerva: ${res.data.companyName}`
          : 'Imported from Minerva'
      );
    } catch (e: any) {
      toast.error(e?.message || 'Minerva import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      data-company-info-page="1"
      className="flex h-full min-h-0 w-full flex-col overflow-auto bg-white"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-brand-ink">
            <Building2 className="h-4 w-4" />
          </span>
          <div>
            <h1 className="text-base font-semibold text-brand-ink">Company Info</h1>
            <p className="text-[11px] text-slate-500">
              Admin-only company letterhead profile. Seeded from Minerva COMPANY (ALIOSS read-only).
              {meta?.importedAt ? ` Last import: ${meta.importedAt}` : null}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={importing || loading || saving}
            onClick={() => void onImport()}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-3 text-[12px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${importing ? 'animate-spin' : ''}`} />
            Re-import Minerva
          </button>
          <button
            type="button"
            disabled={saving || loading || importing}
            onClick={() => void onSave()}
            className="inline-flex h-8 items-center gap-1.5 rounded bg-brand-ink px-3 text-[12px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Apply / Save'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="px-4 py-8 text-sm text-slate-500">Loading…</div>
      ) : (
        <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-5">
          <section className="space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              Company Logo
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-50">
                {logoPreview ? (
                  <img src={logoPreview} alt="Company logo" className="max-h-full max-w-full object-contain" />
                ) : (
                  <span className="text-[11px] text-slate-400">No logo</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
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
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 px-3 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Choose logo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setClearLogo(true);
                    setLogoDataUrl(null);
                    setLogoPreview(null);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 px-3 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              </div>
            </div>
          </section>

          <section className="space-y-3.5">
            <Field label="Company Name">
              <TextBox
                value={form.companyName}
                stylingMode="outlined"
                onValueChanged={(e) => setField('companyName', String(e.value || ''))}
              />
            </Field>
            <Field label="Arabic Company Name">
              <TextBox
                value={form.arabicName}
                stylingMode="outlined"
                onValueChanged={(e) => setField('arabicName', String(e.value || ''))}
              />
            </Field>
            <Field label="Address 1">
              <TextBox
                value={form.address1}
                stylingMode="outlined"
                onValueChanged={(e) => setField('address1', String(e.value || ''))}
              />
            </Field>
            <Field label="Address 2">
              <TextBox
                value={form.address2}
                stylingMode="outlined"
                onValueChanged={(e) => setField('address2', String(e.value || ''))}
              />
            </Field>
            <Field label="Tel 1">
              <TextBox
                value={form.tel1}
                stylingMode="outlined"
                onValueChanged={(e) => setField('tel1', String(e.value || ''))}
              />
            </Field>
            <Field label="Tel 2">
              <TextBox
                value={form.tel2}
                stylingMode="outlined"
                onValueChanged={(e) => setField('tel2', String(e.value || ''))}
              />
            </Field>
            <Field label="Fax">
              <TextBox
                value={form.fax}
                stylingMode="outlined"
                onValueChanged={(e) => setField('fax', String(e.value || ''))}
              />
            </Field>
            <Field label="E-mail">
              <TextBox
                value={form.email}
                stylingMode="outlined"
                onValueChanged={(e) => setField('email', String(e.value || ''))}
              />
            </Field>
            <Field label="Po Box">
              <TextBox
                value={form.poBox}
                stylingMode="outlined"
                onValueChanged={(e) => setField('poBox', String(e.value || ''))}
              />
            </Field>
            <Field label="Registration Number">
              <TextBox
                value={form.registrationNumber}
                stylingMode="outlined"
                onValueChanged={(e) => setField('registrationNumber', String(e.value || ''))}
              />
            </Field>
            <Field label="Vat No">
              <TextBox
                value={form.vatNo}
                stylingMode="outlined"
                onValueChanged={(e) => setField('vatNo', String(e.value || ''))}
              />
            </Field>
            <Field label="Note">
              <TextArea
                value={form.note}
                height={64}
                stylingMode="outlined"
                onValueChanged={(e) => setField('note', String(e.value || ''))}
              />
            </Field>
            <Field label="Dolly Reg">
              <TextBox
                value={form.dollyReg}
                stylingMode="outlined"
                onValueChanged={(e) => setField('dollyReg', String(e.value || ''))}
              />
            </Field>
          </section>
        </div>
      )}
    </div>
  );
}
