const assert = require('assert');

function splitAliases(aliases) {
  return String(aliases || '')
    .split(/[,\n、]/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function normalizeCustomerName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[　\s]/g, '')
    .replace(/[㈱]/g, '株式会社')
    .replace(/株式会社/g, '')
    .replace(/有限会社/g, '')
    .replace(/合同会社/g, '')
    .replace(/[・･\-.]/g, '')
    .trim();
}

function matchCustomer(rawName, customers) {
  const normalizedRaw = normalizeCustomerName(rawName);
  if (!normalizedRaw) {
    return { customer: null };
  }
  for (const customer of customers) {
    const candidates = [customer.customer_name].concat(customer.aliases);
    if (candidates.some((candidate) => normalizeCustomerName(candidate) === normalizedRaw)) {
      return { customer };
    }
  }
  for (const customer of customers) {
    const candidates = [customer.customer_name].concat(customer.aliases);
    if (candidates.some((candidate) => {
      const normalizedCandidate = normalizeCustomerName(candidate);
      return normalizedCandidate && (
        normalizedRaw.includes(normalizedCandidate) || normalizedCandidate.includes(normalizedRaw)
      );
    })) {
      return { customer };
    }
  }
  return { customer: null };
}

const customers = [
  {
    customer_id: 'C001',
    customer_name: '株式会社丸菱ベーカリー',
    aliases: splitAliases('丸菱ベーカリー, まるびしベーカリー'),
    customer_type: '製パン'
  },
  {
    customer_id: 'C002',
    customer_name: '青空カフェ',
    aliases: splitAliases('Aozora Cafe、青空CAFE'),
    customer_type: 'カフェ'
  }
];

assert.strictEqual(matchCustomer('丸菱ベーカリー', customers).customer.customer_id, 'C001');
assert.strictEqual(matchCustomer('株式会社 丸菱ベーカリー', customers).customer.customer_id, 'C001');
assert.strictEqual(matchCustomer('青空 CAFE', customers).customer.customer_id, 'C002');
assert.strictEqual(matchCustomer('未登録ホテル', customers).customer, null);

console.log('customer matching tests passed');
