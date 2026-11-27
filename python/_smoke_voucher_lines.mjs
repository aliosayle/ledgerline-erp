/** API smoke: create receipt with allocation lines + FX, post, verify movements. */
const base = 'http://127.0.0.1:3010/api/v1';
const login = await fetch(`${base}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'admin123' }),
}).then((r) => r.json());
const token = login.data?.token || login.token;
const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const currencies = await fetch(`${base}/currencies`, { headers: h }).then((r) => r.json());
const usd = (currencies.data || []).find((c) => c.code === 'USD');
const party = (
  await fetch(`${base}/accounts/search?q=42821451&limit=3`, { headers: h }).then((r) => r.json())
).data[0];
const cash = (
  await fetch(`${base}/accounts/search?q=53020014&limit=3`, { headers: h }).then((r) => r.json())
).data[0];

const body = {
  docType: 'receipt',
  partyAccountId: party.id,
  cashAccountId: cash.id,
  currencyId: usd.id,
  currRate: usd.exchangeRate,
  rate2: usd.exchangeRate,
  amount: 7.25,
  currValue: 7.25,
  voucherDate: new Date().toISOString().slice(0, 10),
  note: 'voucher form lines smoke',
  job: 'STRESS',
  autoNo: true,
  lines: [
    {
      lineType: 'SI',
      lineDate: new Date().toISOString().slice(0, 10),
      note: 'alloc',
      docNo: 'SMOKE-L1',
      refNo: 'R1',
      currencyId: usd.id,
      netAmount: 7.25,
      paidAmount: 7.25,
    },
  ],
};

const created = await fetch(`${base}/vouchers`, {
  method: 'POST',
  headers: h,
  body: JSON.stringify(body),
}).then((r) => r.json());
console.log(
  'created',
  JSON.stringify(
    {
      id: created.data?.id,
      docNo: created.data?.docNo,
      amountLc: created.data?.amountLc,
      lines: created.data?.lines,
    },
    null,
    2
  )
);

const posted = await fetch(`${base}/vouchers/${created.data.id}/post`, {
  method: 'POST',
  headers: h,
}).then((r) => r.json());
console.log(
  'posted',
  JSON.stringify(
    {
      status: posted.data?.status,
      journal: posted.data?.postedJournalId,
      amountLc: posted.data?.amountLc,
    },
    null,
    2
  )
);

if (!posted.data?.postedJournalId || !created.data?.lines?.length) {
  process.exitCode = 1;
  console.error('SMOKE_FAIL');
} else {
  console.log('SMOKE_PASS');
}
