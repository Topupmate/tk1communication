const PRECOMPUTED_SERVICES = new Set(['data', 'cable']);
const PERCENT_TYPES = new Set(['per', 'percent', 'percentage']);

const toNumber = (value) => {
  if (value == null || value === '') return null;
  const parsed = parseFloat(String(value).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
};

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const decodeBase64 = (input) => {
  const clean = String(input).replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(clean)) return null;
  let bits = 0;
  let buffer = 0;
  let out = '';
  for (const ch of clean) {
    buffer = (buffer << 6) | BASE64_CHARS.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
};

const decodeHex = (input) => {
  let out = '';
  for (let i = 0; i < input.length; i += 2) {
    out += String.fromCharCode(parseInt(input.slice(i, i + 2), 16));
  }
  return out;
};

// Some backends send a plan's cashback as hex(base64("user|agent|vendor|type|status")),
// e.g. "4e587731664456385a6d78686448785062673d3d" -> "5|5|5|flat|On".
const isEncodedCashback = (value) =>
  typeof value === 'string' &&
  value.length >= 16 &&
  value.length % 2 === 0 &&
  /^[0-9a-f]+$/i.test(value);

export function decodePlanCashback(value) {
  if (!isEncodedCashback(value)) return null;
  const decoded = decodeBase64(decodeHex(value));
  const parts = decoded ? decoded.split('|') : [];
  if (parts.length !== 5) return null;
  const [user, agent, vendor, type, status] = parts;
  const amounts = [user, agent, vendor].map(toNumber);
  if (amounts.some((n) => n == null)) return null;
  return {
    user: amounts[0],
    agent: amounts[1],
    vendor: amounts[2],
    type: String(type).toLowerCase(),
    status: String(status).toLowerCase(),
  };
}

const PRICE_FIELD = {
  subscriber: 'userprice',
  agent: 'agentprice',
  vendor: 'vendorprice',
  dealer: 'dealerprice',
};

function resolveEncodedCashback({ encoded, accountType, amount, plan }) {
  if (encoded.status !== 'on') return null;

  const account = String(accountType || 'subscriber').toLowerCase();
  // The encoded value carries no dealer amount, so dealers get none.
  const value =
    account === 'agent'
      ? encoded.agent
      : account === 'vendor'
        ? encoded.vendor
        : account === 'dealer'
          ? null
          : encoded.user;
  if (value == null || value === 0) return null;

  if (encoded.type === 'flat') return value;
  if (PERCENT_TYPES.has(encoded.type)) {
    const spend =
      toNumber(amount) ??
      toNumber(plan?.[PRICE_FIELD[account] || 'userprice']);
    if (spend == null || spend <= 0) return null;
    return (value * spend) / 100;
  }
  return null;
}

// Data and cable already include a naira cashback when it is not 0.
// Other services use cashbackRate and cashbackType against the amount.
export function resolveCashback({
  service,
  amount,
  plan,
  settings,
  accountType,
}) {
  const source = plan || {};

  if (isEncodedCashback(source.cashback)) {
    const encoded = decodePlanCashback(source.cashback);
    // A value that does not decode is corrupt on the server: show nothing.
    if (!encoded) return null;
    return resolveEncodedCashback({ encoded, accountType, amount, plan });
  }

  const precomputed = toNumber(source.cashback);

  if (PRECOMPUTED_SERVICES.has(service)) {
    return precomputed && precomputed !== 0 ? precomputed : null;
  }

  const rate = toNumber(source.cashbackRate ?? settings?.cashbackRate);
  const type = String(
    source.cashbackType || settings?.cashbackType || ''
  ).toLowerCase();
  const spend = toNumber(amount);

  if (rate != null && rate !== 0) {
    if (type === 'per') {
      if (spend == null || spend <= 0) return null;
      return (rate * spend) / 100;
    }
    return rate;
  }

  const fallback = precomputed ?? toNumber(settings?.cashback);
  return fallback && fallback !== 0 ? fallback : null;
}
