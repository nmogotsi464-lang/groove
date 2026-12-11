const crypto = require('crypto');
const { connectLambda, getStore } = require('@netlify/blobs');

const SHEET = 'https://sheetdb.io/api/v1/5rx85jjefrjui';
const SITE = 'https://www.groovegalleria.co.za';
const ALLOWED_ORIGINS = ['https://www.groovegalleria.co.za', 'https://groovegalleria.co.za'];

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json'
  };
}

function pfEncode(value) {
  return encodeURIComponent(String(value).trim())
    .replace(/%20/g, '+')
    .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function sign(fields, passphrase) {
  let str = Object.keys(fields).map(k => `${k}=${pfEncode(fields[k])}`).join('&');
  if (passphrase) str += `&passphrase=${pfEncode(passphrase)}`;
  return crypto.createHash('md5').update(str).digest('hex');
}

const clean = (v, max) => String(v || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);

exports.handler = async (event) => {
  connectLambda(event);
  const headers = corsHeaders(event.headers.origin || event.headers.Origin);
  const reply = (statusCode, obj) => ({ statusCode, headers, body: JSON.stringify(obj) });

  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });

  const merchantId = process.env.PAYFAST_MERCHANT_ID;
  const merchantKey = process.env.PAYFAST_MERCHANT_KEY;
  const passphrase = process.env.PAYFAST_PASSPHRASE || '';
  if (!merchantId || !merchantKey) return reply(500, { error: 'Payments are not configured yet.' });

  let data;
  try { data = JSON.parse(event.body || '{}'); } catch (e) { return reply(400, { error: 'Invalid request.' }); }

  const productId = clean(data.id, 60);
  const first = clean(data.name_first, 60);
  const last = clean(data.name_last, 60);
  const email = clean(data.email, 100);
  const phone = clean(data.phone, 30);
  const address = clean(data.address, 300);

  if (!productId) return reply(400, { error: 'No product selected.' });
  if (!first || !last) return reply(400, { error: 'Please enter your first and last name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(400, { error: 'Please enter a valid email address.' });
  if (phone.replace(/\D/g, '').length < 9) return reply(400, { error: 'Please enter a valid phone number.' });
  if (address.length < 10) return reply(400, { error: 'Please enter your full delivery address.' });

  let product;
  try {
    const res = await fetch(`${SHEET}/search?id=${encodeURIComponent(productId)}`);
    const rows = await res.json();
    product = Array.isArray(rows) ? rows.find(r => String(r.id).trim() === productId) : null;
  } catch (e) {
    console.error('Product lookup failed', e);
    return reply(502, { error: 'Could not check the product right now. Please try again.' });
  }
  if (!product) return reply(404, { error: 'That product could not be found.' });

  const price = Number(String(product.price).replace(/[^0-9.]/g, ''));
  if (!isFinite(price) || price < 5) return reply(500, { error: 'This product has no valid price.' });
  if (product.stock !== undefined && String(product.stock).trim() !== '' && Number(product.stock) <= 0) {
    return reply(409, { error: 'Sorry, this item is out of stock.' });
  }

  const orderId = 'GG-' + crypto.randomBytes(6).toString('hex');
  const amount = price.toFixed(2);

  const orders = getStore('orders');
  await orders.setJSON(orderId, {
    orderId,
    status: 'pending',
    productId,
    productName: product.name,
    amount,
    customer: { first, last, email, phone, address },
    createdAt: new Date().toISOString()
  });

  const sandbox = process.env.PAYFAST_SANDBOX === 'true';
  const baseUrl = process.env.URL || 'https://payfastcon.netlify.app';

  const raw = {
    merchant_id: merchantId,
    merchant_key: merchantKey,
    return_url: `${SITE}/success.html?order=${orderId}`,
    cancel_url: `${SITE}/checkout.html?id=${encodeURIComponent(productId)}`,
    notify_url: `${baseUrl}/.netlify/functions/notify`,
    name_first: first,
    name_last: last,
    email_address: email,
    m_payment_id: orderId,
    amount,
    item_name: clean(product.name, 100) || 'Groove Galleria order',
    custom_str1: productId
  };
  const fields = {};
  Object.keys(raw).forEach(k => { if (String(raw[k]).trim() !== '') fields[k] = raw[k]; });
  fields.signature = sign(fields, passphrase);

  return reply(200, {
    url: sandbox ? 'https://sandbox.payfast.co.za/eng/process' : 'https://www.payfast.co.za/eng/process',
    fields
  });
};
