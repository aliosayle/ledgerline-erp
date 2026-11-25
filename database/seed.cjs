/**
 * Seed ATLAS ERP (run after schema.sql).
 * Usage: node database/seed.cjs
 */
const path = require('path');
const { createRequire } = require('module');
const { randomUUID } = require('crypto');

const backendRequire = createRequire(path.join(__dirname, '..', 'backend', 'package.json'));
const bcrypt = backendRequire('bcryptjs');
const mysql = backendRequire('mysql2/promise');
const dotenv = backendRequire('dotenv');

dotenv.config({ path: path.join(__dirname, '..', 'backend', '.env') });

const config = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : 'goldfish',
  database: process.env.DB_NAME || 'ledgerline_erp',
  multipleStatements: true,
};

const PERMS = [
  ['admin:all', 'Full administrative access', 'admin', 'all'],
  ['users:read', 'View users', 'users', 'read'],
  ['users:write', 'Manage users', 'users', 'write'],
  ['permissions:read', 'View permissions', 'permissions', 'read'],
  ['permissions:write', 'Manage permissions', 'permissions', 'write'],
  ['audit:read', 'View audit logs', 'audit', 'read'],
  ['currencies:read', 'View currencies', 'currencies', 'read'],
  ['currencies:write', 'Manage currencies', 'currencies', 'write'],
  ['accounts:read', 'View chart of accounts', 'accounts', 'read'],
  ['accounts:write', 'Manage chart of accounts', 'accounts', 'write'],
  ['sales_orders:read', 'View sales orders', 'sales_orders', 'read'],
  ['sales_orders:write', 'Create/edit sales orders', 'sales_orders', 'write'],
  ['stock:read', 'View stock items', 'stock', 'read'],
  ['stock:write', 'Manage stock items', 'stock', 'write'],
];

async function main() {
  const conn = await mysql.createConnection(config);
  console.log('Connected to', config.database);

  const adminId = randomUUID();
  const passwordHash = await bcrypt.hash('admin123', 12);

  await conn.execute('DELETE FROM user_permissions');
  await conn.execute('DELETE FROM audit_logs');
  await conn.execute('DELETE FROM accounts');
  await conn.execute('DELETE FROM currencies');
  await conn.execute('DELETE FROM permissions');
  await conn.execute('DELETE FROM users');

  await conn.execute(
    `INSERT INTO users (id, username, email, password_hash, first_name, last_name, role, is_active, department)
     VALUES (?, ?, ?, ?, ?, ?, 'admin', TRUE, 'IT')`,
    [adminId, 'admin', 'admin@atlas.local', passwordHash, 'Ali', 'Admin']
  );

  const permIds = {};
  for (const [name, description, resource, action] of PERMS) {
    const id = randomUUID();
    permIds[name] = id;
    await conn.execute(
      `INSERT INTO permissions (id, name, description, resource, action) VALUES (?, ?, ?, ?, ?)`,
      [id, name, description, resource, action]
    );
  }

  for (const name of Object.keys(permIds)) {
    await conn.execute(
      `INSERT INTO user_permissions (user_id, permission_id, granted_by) VALUES (?, ?, ?)`,
      [adminId, permIds[name], adminId]
    );
  }

  // Large catalog so Currencies grid scrolling / paging / filtering feels real.
  // Approximate rates vs USD (seed demo only).
  const currencySeed = [
    ['USD', 'US Dollar', '$', 2, true, 1, 'Base currency'],
    ['EUR', 'Euro', '€', 2, false, 0.92, null],
    ['GBP', 'British Pound', '£', 2, false, 0.79, null],
    ['JPY', 'Japanese Yen', '¥', 0, false, 149.5, null],
    ['CHF', 'Swiss Franc', 'CHF', 2, false, 0.88, null],
    ['CAD', 'Canadian Dollar', 'C$', 2, false, 1.36, null],
    ['AUD', 'Australian Dollar', 'A$', 2, false, 1.52, null],
    ['NZD', 'New Zealand Dollar', 'NZ$', 2, false, 1.64, null],
    ['CNY', 'Chinese Yuan', '¥', 2, false, 7.24, null],
    ['HKD', 'Hong Kong Dollar', 'HK$', 2, false, 7.81, null],
    ['SGD', 'Singapore Dollar', 'S$', 2, false, 1.34, null],
    ['INR', 'Indian Rupee', '₹', 2, false, 83.2, null],
    ['KRW', 'South Korean Won', '₩', 0, false, 1350, null],
    ['TWD', 'New Taiwan Dollar', 'NT$', 2, false, 32.1, null],
    ['THB', 'Thai Baht', '฿', 2, false, 35.4, null],
    ['MYR', 'Malaysian Ringgit', 'RM', 2, false, 4.47, null],
    ['IDR', 'Indonesian Rupiah', 'Rp', 0, false, 15800, null],
    ['PHP', 'Philippine Peso', '₱', 2, false, 56.2, null],
    ['VND', 'Vietnamese Dong', '₫', 0, false, 25400, null],
    ['PKR', 'Pakistani Rupee', '₨', 2, false, 278, null],
    ['BDT', 'Bangladeshi Taka', '৳', 2, false, 110, null],
    ['LKR', 'Sri Lankan Rupee', 'Rs', 2, false, 325, null],
    ['NPR', 'Nepalese Rupee', 'Rs', 2, false, 133, null],
    ['AED', 'UAE Dirham', 'د.إ', 2, false, 3.67, null],
    ['SAR', 'Saudi Riyal', '﷼', 2, false, 3.75, null],
    ['QAR', 'Qatari Riyal', '﷼', 2, false, 3.64, null],
    ['KWD', 'Kuwaiti Dinar', 'د.ك', 3, false, 0.31, null],
    ['BHD', 'Bahraini Dinar', 'BD', 3, false, 0.38, null],
    ['OMR', 'Omani Rial', '﷼', 3, false, 0.38, null],
    ['JOD', 'Jordanian Dinar', 'د.ا', 3, false, 0.71, null],
    ['ILS', 'Israeli Shekel', '₪', 2, false, 3.72, null],
    ['TRY', 'Turkish Lira', '₺', 2, false, 32.5, null],
    ['EGP', 'Egyptian Pound', 'E£', 2, false, 48.2, null],
    ['MAD', 'Moroccan Dirham', 'DH', 2, false, 9.9, null],
    ['TND', 'Tunisian Dinar', 'د.ت', 3, false, 3.1, null],
    ['DZD', 'Algerian Dinar', 'دج', 2, false, 134, null],
    ['LYD', 'Libyan Dinar', 'ل.د', 3, false, 4.8, null],
    ['NGN', 'Nigerian Naira', '₦', 2, false, 1550, null],
    ['GHS', 'Ghanaian Cedi', '₵', 2, false, 15.4, null],
    ['KES', 'Kenyan Shilling', 'KSh', 2, false, 129, null],
    ['TZS', 'Tanzanian Shilling', 'TSh', 2, false, 2650, null],
    ['UGX', 'Ugandan Shilling', 'USh', 0, false, 3750, null],
    ['RWF', 'Rwandan Franc', 'FRw', 0, false, 1300, null],
    ['CDF', 'Congolese Franc', 'FC', 0, false, 2850, null],
    ['XAF', 'Central African CFA Franc', 'FCFA', 0, false, 605, null],
    ['XOF', 'West African CFA Franc', 'CFA', 0, false, 605, null],
    ['ZAR', 'South African Rand', 'R', 2, false, 18.5, null],
    ['BWP', 'Botswana Pula', 'P', 2, false, 13.6, null],
    ['MUR', 'Mauritian Rupee', '₨', 2, false, 46.2, null],
    ['SCR', 'Seychellois Rupee', '₨', 2, false, 14.3, null],
    ['ETB', 'Ethiopian Birr', 'Br', 2, false, 57.2, null],
    ['MZN', 'Mozambican Metical', 'MT', 2, false, 63.8, null],
    ['AOA', 'Angolan Kwanza', 'Kz', 2, false, 850, null],
    ['ZMW', 'Zambian Kwacha', 'ZK', 2, false, 26.4, null],
    ['MWK', 'Malawian Kwacha', 'MK', 2, false, 1730, null],
    ['BRL', 'Brazilian Real', 'R$', 2, false, 5.05, null],
    ['ARS', 'Argentine Peso', '$', 2, false, 920, null],
    ['CLP', 'Chilean Peso', '$', 0, false, 940, null],
    ['COP', 'Colombian Peso', '$', 2, false, 4050, null],
    ['PEN', 'Peruvian Sol', 'S/', 2, false, 3.72, null],
    ['MXN', 'Mexican Peso', 'Mex$', 2, false, 17.1, null],
    ['UYU', 'Uruguayan Peso', '$U', 2, false, 39.5, null],
    ['PYG', 'Paraguayan Guarani', '₲', 0, false, 7450, null],
    ['BOB', 'Bolivian Boliviano', 'Bs', 2, false, 6.91, null],
    ['CRC', 'Costa Rican Colon', '₡', 2, false, 520, null],
    ['GTQ', 'Guatemalan Quetzal', 'Q', 2, false, 7.78, null],
    ['HNL', 'Honduran Lempira', 'L', 2, false, 24.7, null],
    ['NIO', 'Nicaraguan Cordoba', 'C$', 2, false, 36.8, null],
    ['DOP', 'Dominican Peso', 'RD$', 2, false, 59.2, null],
    ['JMD', 'Jamaican Dollar', 'J$', 2, false, 155, null],
    ['TTD', 'Trinidad and Tobago Dollar', 'TT$', 2, false, 6.78, null],
    ['BBD', 'Barbadian Dollar', 'Bds$', 2, false, 2.0, null],
    ['BSD', 'Bahamian Dollar', 'B$', 2, false, 1.0, null],
    ['BZD', 'Belize Dollar', 'BZ$', 2, false, 2.0, null],
    ['XCD', 'East Caribbean Dollar', 'EC$', 2, false, 2.7, null],
    ['RUB', 'Russian Ruble', '₽', 2, false, 92.5, null],
    ['UAH', 'Ukrainian Hryvnia', '₴', 2, false, 40.8, null],
    ['PLN', 'Polish Zloty', 'zł', 2, false, 3.98, null],
    ['CZK', 'Czech Koruna', 'Kč', 2, false, 23.2, null],
    ['HUF', 'Hungarian Forint', 'Ft', 2, false, 360, null],
    ['RON', 'Romanian Leu', 'lei', 2, false, 4.58, null],
    ['BGN', 'Bulgarian Lev', 'лв', 2, false, 1.8, null],
    ['RSD', 'Serbian Dinar', 'дин', 2, false, 108, null],
    ['HRK', 'Croatian Kuna (legacy)', 'kn', 2, false, 6.95, 'Historical reference'],
    ['SEK', 'Swedish Krona', 'kr', 2, false, 10.5, null],
    ['NOK', 'Norwegian Krone', 'kr', 2, false, 10.8, null],
    ['DKK', 'Danish Krone', 'kr', 2, false, 6.88, null],
    ['ISK', 'Icelandic Krona', 'kr', 0, false, 138, null],
    ['RON', 'Romanian Leu', 'lei', 2, false, 4.58, null],
  ];

  // Deduplicate by code (list may contain accidental duplicates) and pad to ~120 with synthetic codes.
  const byCode = new Map();
  for (const row of currencySeed) {
    byCode.set(row[0], row);
  }
  const extras = [
    ['AFN', 'Afghan Afghani', '؋', 2, 70],
    ['ALL', 'Albanian Lek', 'L', 2, 94],
    ['AMD', 'Armenian Dram', '֏', 2, 390],
    ['AZN', 'Azerbaijani Manat', '₼', 2, 1.7],
    ['BAM', 'Bosnia-Herzegovina Convertible Mark', 'KM', 2, 1.8],
    ['BND', 'Brunei Dollar', 'B$', 2, 1.34],
    ['BTN', 'Bhutanese Ngultrum', 'Nu', 2, 83.2],
    ['CUC', 'Cuban Convertible Peso', 'CUC$', 2, 1],
    ['CUP', 'Cuban Peso', '$', 2, 24],
    ['CVE', 'Cape Verdean Escudo', '$', 2, 101],
    ['DJF', 'Djiboutian Franc', 'Fdj', 0, 178],
    ['ERN', 'Eritrean Nakfa', 'Nfk', 2, 15],
    ['FJD', 'Fijian Dollar', 'FJ$', 2, 2.25],
    ['FKP', 'Falkland Islands Pound', '£', 2, 0.79],
    ['GEL', 'Georgian Lari', '₾', 2, 2.7],
    ['GIP', 'Gibraltar Pound', '£', 2, 0.79],
    ['GMD', 'Gambian Dalasi', 'D', 2, 67],
    ['GNF', 'Guinean Franc', 'FG', 0, 8600],
    ['GYD', 'Guyanese Dollar', 'G$', 2, 209],
    ['HTG', 'Haitian Gourde', 'G', 2, 132],
    ['IQD', 'Iraqi Dinar', 'ع.د', 3, 1310],
    ['IRR', 'Iranian Rial', '﷼', 0, 42000],
    ['KGS', 'Kyrgyzstani Som', 'с', 2, 89],
    ['KHR', 'Cambodian Riel', '៛', 2, 4100],
    ['KMF', 'Comorian Franc', 'CF', 0, 450],
    ['KPW', 'North Korean Won', '₩', 2, 900],
    ['KYD', 'Cayman Islands Dollar', 'CI$', 2, 0.83],
    ['KZT', 'Kazakhstani Tenge', '₸', 2, 450],
    ['LAK', 'Lao Kip', '₭', 0, 21500],
    ['LBP', 'Lebanese Pound', 'ل.ل', 2, 89500],
    ['LRD', 'Liberian Dollar', 'L$', 2, 190],
    ['LSL', 'Lesotho Loti', 'L', 2, 18.5],
    ['MDL', 'Moldovan Leu', 'L', 2, 17.8],
    ['MGA', 'Malagasy Ariary', 'Ar', 0, 4500],
    ['MKD', 'Macedonian Denar', 'ден', 2, 56.5],
    ['MMK', 'Myanmar Kyat', 'K', 2, 2100],
    ['MNT', 'Mongolian Tugrik', '₮', 2, 3450],
    ['MOP', 'Macanese Pataca', 'MOP$', 2, 8.04],
    ['MRU', 'Mauritanian Ouguiya', 'UM', 2, 39.5],
    ['MVR', 'Maldivian Rufiyaa', 'Rf', 2, 15.4],
    ['NAD', 'Namibian Dollar', 'N$', 2, 18.5],
    ['PAB', 'Panamanian Balboa', 'B/.', 2, 1],
    ['PGK', 'Papua New Guinean Kina', 'K', 2, 3.85],
    ['SDG', 'Sudanese Pound', 'ج.س', 2, 600],
    ['SHP', 'Saint Helena Pound', '£', 2, 0.79],
    ['SLL', 'Sierra Leonean Leone', 'Le', 2, 22500],
    ['SOS', 'Somali Shilling', 'Sh', 2, 570],
    ['SRD', 'Surinamese Dollar', '$', 2, 35],
    ['SSP', 'South Sudanese Pound', '£', 2, 1300],
    ['STN', 'Sao Tome and Principe Dobra', 'Db', 2, 22.5],
    ['SYP', 'Syrian Pound', '£S', 2, 13000],
    ['SZL', 'Swazi Lilangeni', 'L', 2, 18.5],
    ['TJS', 'Tajikistani Somoni', 'ЅМ', 2, 10.9],
    ['TMT', 'Turkmenistani Manat', 'm', 2, 3.5],
    ['TOP', 'Tongan Paʻanga', 'T$', 2, 2.35],
    ['UZS', 'Uzbekistani Som', 'soʻm', 2, 12600],
    ['VES', 'Venezuelan Bolívar', 'Bs', 2, 36.5],
    ['VUV', 'Vanuatu Vatu', 'VT', 0, 119],
    ['WST', 'Samoan Tala', 'WS$', 2, 2.72],
    ['XPF', 'CFP Franc', '₣', 0, 110],
    ['YER', 'Yemeni Rial', '﷼', 2, 250],
    ['ZWL', 'Zimbabwean Dollar', 'Z$', 2, 13.5],
  ];
  for (const [code, name, symbol, decimals, rate] of extras) {
    if (!byCode.has(code)) {
      byCode.set(code, [code, name, symbol, decimals, false, rate, null]);
    }
  }

  const idsByCode = {};
  for (const row of byCode.values()) {
    const [code, name, symbol, decimals, isBase, rate, notes] = row;
    const id = randomUUID();
    idsByCode[code] = id;
    await conn.execute(
      `INSERT INTO currencies (id, code, name, symbol, decimal_places, is_base, is_active, exchange_rate, notes)
       VALUES (?, ?, ?, ?, ?, ?, TRUE, ?, ?)`,
      [id, code, name, symbol, decimals, isBase ? 1 : 0, rate, notes]
    );
  }
  const usd = idsByCode.USD;
  const eur = idsByCode.EUR;
  console.log(`Seeded ${byCode.size} currencies`);

  // Hierarchical chart of accounts — parents first, then children (100+).
  const idOf = {};
  const accountRows = [];
  let sort = 0;
  const add = (code, name, _typeIgnored = null, parentCode = null, currencyId = usd) => {
    const id = randomUUID();
    idOf[code] = id;
    sort += 10;
    accountRows.push({
      id,
      code,
      name,
      parentId: parentCode ? idOf[parentCode] : null,
      currencyId,
      sort,
    });
  };

  // Assets
  add('1000', 'Current Assets', 'asset');
  add('1100', 'Cash & Cash Equivalents', 'asset', '1000');
  add('1110', 'Petty Cash', 'asset', '1100');
  add('1120', 'Cash on Hand — HQ', 'asset', '1100');
  add('1130', 'Cash on Hand — Branch', 'asset', '1100');
  add('1200', 'Bank Accounts', 'asset', '1000');
  add('1210', 'Operating Bank — USD', 'asset', '1200', usd);
  add('1220', 'Operating Bank — EUR', 'asset', '1200', eur);
  add('1230', 'Operating Bank — CDF', 'asset', '1200', idsByCode.CDF || usd);
  add('1240', 'Payroll Bank — USD', 'asset', '1200', usd);
  add('1250', 'Savings / Reserve', 'asset', '1200', usd);
  add('1300', 'Accounts Receivable', 'asset', '1000');
  add('1310', 'Trade Receivables — Domestic', 'asset', '1300');
  add('1320', 'Trade Receivables — Export', 'asset', '1300');
  add('1330', 'Intercompany Receivables', 'asset', '1300');
  add('1340', 'Allowance for Doubtful Accounts', 'asset', '1300');
  add('1400', 'Inventory', 'asset', '1000');
  add('1410', 'Raw Materials', 'asset', '1400');
  add('1420', 'Work in Progress', 'asset', '1400');
  add('1430', 'Finished Goods', 'asset', '1400');
  add('1440', 'Goods in Transit', 'asset', '1400');
  add('1450', 'Inventory Adjustments', 'asset', '1400');
  add('1500', 'Other Current Assets', 'asset', '1000');
  add('1510', 'Prepaid Expenses', 'asset', '1500');
  add('1520', 'Prepaid Insurance', 'asset', '1500');
  add('1530', 'Prepaid Rent', 'asset', '1500');
  add('1540', 'VAT Recoverable', 'asset', '1500');
  add('1550', 'Employee Advances', 'asset', '1500');
  add('1560', 'Short-term Deposits', 'asset', '1500');
  add('1600', 'Non-Current Assets', 'asset');
  add('1610', 'Property, Plant & Equipment', 'asset', '1600');
  add('1611', 'Land', 'asset', '1610');
  add('1612', 'Buildings', 'asset', '1610');
  add('1613', 'Machinery & Equipment', 'asset', '1610');
  add('1614', 'Vehicles', 'asset', '1610');
  add('1615', 'Office Furniture & Fixtures', 'asset', '1610');
  add('1616', 'IT Equipment', 'asset', '1610');
  add('1620', 'Accumulated Depreciation', 'asset', '1600');
  add('1621', 'Accum. Dep. — Buildings', 'asset', '1620');
  add('1622', 'Accum. Dep. — Machinery', 'asset', '1620');
  add('1623', 'Accum. Dep. — Vehicles', 'asset', '1620');
  add('1624', 'Accum. Dep. — Furniture', 'asset', '1620');
  add('1625', 'Accum. Dep. — IT', 'asset', '1620');
  add('1630', 'Intangible Assets', 'asset', '1600');
  add('1631', 'Software Licenses', 'asset', '1630');
  add('1632', 'Goodwill', 'asset', '1630');
  add('1640', 'Long-term Investments', 'asset', '1600');
  add('1650', 'Security Deposits', 'asset', '1600');

  // Liabilities
  add('2000', 'Current Liabilities', 'liability');
  add('2100', 'Accounts Payable', 'liability', '2000');
  add('2110', 'Trade Payables — Domestic', 'liability', '2100');
  add('2120', 'Trade Payables — Import', 'liability', '2100');
  add('2130', 'Intercompany Payables', 'liability', '2100');
  add('2200', 'Accrued Liabilities', 'liability', '2000');
  add('2210', 'Accrued Salaries', 'liability', '2200');
  add('2220', 'Accrued Bonuses', 'liability', '2200');
  add('2230', 'Accrued Interest', 'liability', '2200');
  add('2240', 'Accrued Utilities', 'liability', '2200');
  add('2300', 'Taxes Payable', 'liability', '2000');
  add('2310', 'VAT Payable', 'liability', '2300');
  add('2320', 'Corporate Tax Payable', 'liability', '2300');
  add('2330', 'Payroll Tax Payable', 'liability', '2300');
  add('2340', 'Withholding Tax Payable', 'liability', '2300');
  add('2400', 'Short-term Debt', 'liability', '2000');
  add('2410', 'Bank Overdraft', 'liability', '2400');
  add('2420', 'Short-term Loans', 'liability', '2400');
  add('2430', 'Current Portion of LTD', 'liability', '2400');
  add('2500', 'Other Current Liabilities', 'liability', '2000');
  add('2510', 'Customer Deposits', 'liability', '2500');
  add('2520', 'Deferred Revenue', 'liability', '2500');
  add('2600', 'Non-Current Liabilities', 'liability');
  add('2610', 'Long-term Loans', 'liability', '2600');
  add('2620', 'Lease Liabilities', 'liability', '2600');
  add('2630', 'Deferred Tax Liabilities', 'liability', '2600');

  // Equity
  add('3000', 'Equity', 'equity');
  add('3100', 'Share Capital', 'equity', '3000');
  add('3110', 'Ordinary Shares', 'equity', '3100');
  add('3120', 'Preferred Shares', 'equity', '3100');
  add('3200', 'Share Premium', 'equity', '3000');
  add('3300', 'Retained Earnings', 'equity', '3000');
  add('3310', 'Retained Earnings — Prior Years', 'equity', '3300');
  add('3320', 'Current Year Earnings', 'equity', '3300');
  add('3400', 'Other Reserves', 'equity', '3000');
  add('3410', 'Revaluation Reserve', 'equity', '3400');
  add('3420', 'Foreign Currency Translation Reserve', 'equity', '3400');
  add('3500', 'Owner Drawings', 'equity', '3000');

  // Revenue
  add('4000', 'Revenue', 'revenue');
  add('4100', 'Product Sales', 'revenue', '4000');
  add('4110', 'Domestic Sales', 'revenue', '4100');
  add('4120', 'Export Sales', 'revenue', '4100');
  add('4130', 'Intercompany Sales', 'revenue', '4100');
  add('4200', 'Service Revenue', 'revenue', '4000');
  add('4210', 'Consulting Fees', 'revenue', '4200');
  add('4220', 'Maintenance Contracts', 'revenue', '4200');
  add('4230', 'Freight / Logistics Income', 'revenue', '4200');
  add('4300', 'Other Income', 'revenue', '4000');
  add('4310', 'Interest Income', 'revenue', '4300');
  add('4320', 'FX Gains', 'revenue', '4300');
  add('4330', 'Rental Income', 'revenue', '4300');
  add('4340', 'Scrap / Disposal Income', 'revenue', '4300');
  add('4400', 'Sales Returns & Allowances', 'revenue', '4000');
  add('4410', 'Sales Returns', 'revenue', '4400');
  add('4420', 'Sales Discounts', 'revenue', '4400');

  // Expenses / COGS
  add('5000', 'Cost of Goods Sold', 'expense');
  add('5100', 'Cost of Materials', 'expense', '5000');
  add('5110', 'Purchases — Local', 'expense', '5100');
  add('5120', 'Purchases — Import', 'expense', '5100');
  add('5130', 'Freight In', 'expense', '5100');
  add('5140', 'Customs & Duties', 'expense', '5100');
  add('5200', 'Direct Labor', 'expense', '5000');
  add('5210', 'Production Wages', 'expense', '5200');
  add('5220', 'Production Overtime', 'expense', '5200');
  add('5300', 'Manufacturing Overhead', 'expense', '5000');
  add('5310', 'Factory Utilities', 'expense', '5300');
  add('5320', 'Factory Supplies', 'expense', '5300');
  add('5330', 'Factory Depreciation', 'expense', '5300');
  add('6000', 'Operating Expenses', 'expense');
  add('6100', 'Personnel Expenses', 'expense', '6000');
  add('6110', 'Salaries & Wages', 'expense', '6100');
  add('6120', 'Employee Benefits', 'expense', '6100');
  add('6130', 'Payroll Taxes', 'expense', '6100');
  add('6140', 'Training & Development', 'expense', '6100');
  add('6150', 'Recruitment', 'expense', '6100');
  add('6200', 'Facilities', 'expense', '6000');
  add('6210', 'Office Rent', 'expense', '6200');
  add('6220', 'Warehouse Rent', 'expense', '6200');
  add('6230', 'Utilities — Office', 'expense', '6200');
  add('6240', 'Repairs & Maintenance', 'expense', '6200');
  add('6250', 'Security', 'expense', '6200');
  add('6300', 'Selling Expenses', 'expense', '6000');
  add('6310', 'Advertising & Marketing', 'expense', '6300');
  add('6320', 'Sales Commissions', 'expense', '6300');
  add('6330', 'Travel — Sales', 'expense', '6300');
  add('6340', 'Customer Entertainment', 'expense', '6300');
  add('6400', 'Administrative Expenses', 'expense', '6000');
  add('6410', 'Office Supplies', 'expense', '6400');
  add('6420', 'IT Subscriptions & SaaS', 'expense', '6400');
  add('6430', 'Professional Fees', 'expense', '6400');
  add('6440', 'Legal Fees', 'expense', '6400');
  add('6450', 'Audit & Accounting Fees', 'expense', '6400');
  add('6460', 'Insurance — General', 'expense', '6400');
  add('6470', 'Insurance — Marine / Cargo', 'expense', '6400');
  add('6480', 'Bank Charges', 'expense', '6400');
  add('6490', 'Telecommunications', 'expense', '6400');
  add('6500', 'Depreciation & Amortization', 'expense', '6000');
  add('6510', 'Depreciation Expense', 'expense', '6500');
  add('6520', 'Amortization Expense', 'expense', '6500');
  add('6600', 'Other Expenses', 'expense', '6000');
  add('6610', 'FX Losses', 'expense', '6600');
  add('6620', 'Bad Debt Expense', 'expense', '6600');
  add('6630', 'Interest Expense', 'expense', '6600');
  add('6640', 'Penalties & Fines', 'expense', '6600');
  add('6650', 'Miscellaneous Expense', 'expense', '6600');

  for (const row of accountRows) {
    await conn.execute(
      `INSERT INTO accounts (id, code, name, parent_id, currency_id, is_active, sort_order, description)
       VALUES (?, ?, ?, ?, ?, TRUE, ?, ?)`,
      [row.id, row.code, row.name, row.parentId, row.currencyId, row.sort, row.name]
    );
  }
  console.log(`Seeded ${accountRows.length} accounts`);

  await conn.execute(
    `INSERT INTO audit_logs (id, user_id, username, action, action_category, entity_type, entity_reference, page, status)
     VALUES (?, ?, 'admin', 'seed', 'system', 'database', 'initial-seed', 'seed.cjs', 'success')`,
    [randomUUID(), adminId]
  );

  await conn.end();
  console.log('Seed complete.');
  console.log('Login: admin / admin123');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
