// Starts a PayFast payment.
// 1. Looks up the product and its price on the server (the browser's price is never trusted).
// 2. Saves the order as "pending".
// 3. Returns a signed PayFast request for the browser to submit.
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

// PayFast expects PHP-style urlencode: "+" for spaces, uppercase hex, and !'()* encoded.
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

  const first = clean(data.name_first, 60);
  const last = clean(data.name_last, 60);
  const email = clean(data.email, 100);
  const phone = clean(data.phone, 30);
  const address = clean(data.address, 300);

  // Cart items: [{ id, quantity }]. Same product listed twice is merged.
  let incoming = Array.isArray(data.items) ? data.items : (data.id ? [{ id: data.id, quantity: data.quantity }] : []);
  if (!incoming.length) return reply(400, { error: 'Your cart is empty.' });
  if (incoming.length > 20) return reply(400, { error: 'Too many items in the cart.' });
  const wanted = new Map();
  for (const it of incoming) {
    const id = clean(it && it.id, 60);
    const q = Math.floor(Number(it && it.quantity) || 1);
    if (!id) return reply(400, { error: 'An item in your cart is invalid.' });
    if (q < 1 || q > 10) return reply(400, { error: 'Quantity must be between 1 and 10 for each item.' });
    wanted.set(id, (wanted.get(id) || 0) + q);
  }
  for (const q of wanted.values()) if (q > 10) return reply(400, { error: 'You can order at most 10 of one item.' });
  if (!first || !last) return reply(400, { error: 'Please enter your first and last name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(400, { error: 'Please enter a valid email address.' });
  if (phone.replace(/\D/g, '').length < 9) return reply(400, { error: 'Please enter a valid phone number.' });
  if (address.length < 10) return reply(400, { error: 'Please enter your full delivery address.' });

  // Look up the real product and price.
  let catalog;
  try {
    const res = await fetch(SHEET);
    catalog = await res.json();
    if (!Array.isArray(catalog)) throw new Error('bad catalog');
  } catch (e) {
    console.error('Product lookup failed', e);
    return reply(502, { error: 'Could not check the products right now. Please try again.' });
  }

  const orderItems = [];
  let totalCents = 0;
  for (const [id, quantity] of wanted) {
    const product = catalog.find(r => String(r.id).trim() === id);
    if (!product) return reply(404, { error: 'An item in your cart could not be found. Please remove it and try again.' });
    const price = Number(String(product.price).replace(/[^0-9.]/g, ''));
    if (!isFinite(price) || price < 1) return reply(500, { error: `${product.name} has no valid price.` });
    if (product.stock !== undefined && String(product.stock).trim() !== '') {
      const stock = Number(product.stock);
      if (stock <= 0) return reply(409, { error: `Sorry, ${product.name} is out of stock.` });
      if (quantity > stock) return reply(409, { error: `Sorry, only ${stock} of ${product.name} in stock.` });
    }
    const unitCents = Math.round(price * 100);
    totalCents += unitCents * quantity;
    orderItems.push({ id, name: String(product.name || id), quantity, unitPrice: (unitCents / 100).toFixed(2) });
  }
  if (totalCents < 500) return reply(400, { error: 'The minimum order is R5.00.' });

  const orderId = 'GG-' + crypto.randomBytes(6).toString('hex');
  const amount = (totalCents / 100).toFixed(2);

  // Save the order as pending before sending the buyer to PayFast.
  const orders = getStore('orders');
  await orders.setJSON(orderId, {
    orderId,
    status: 'pending',
    items: orderItems,
    amount,
    customer: { first, last, email, phone, address },
    createdAt: new Date().toISOString()
  });

  const sandbox = process.env.PAYFAST_SANDBOX === 'true';
  const baseUrl = process.env.URL || 'https://payfastcon.netlify.app';

  // Order matters: PayFast signs the fields in exactly this order.
  const raw = {
    merchant_id: merchantId,
    merchant_key: merchantKey,
    return_url: `${SITE}/success.html?order=${orderId}`,
    cancel_url: `${SITE}/checkout.html`,
    notify_url: `${baseUrl}/.netlify/functions/notify`,
    name_first: first,
    name_last: last,
    email_address: email,
    m_payment_id: orderId,
    amount,
    item_name: orderItems.length === 1
      ? (clean(orderItems[0].name, 80) + (orderItems[0].quantity > 1 ? ` x${orderItems[0].quantity}` : ''))
      : `Groove Galleria order (${orderItems.reduce((n, i) => n + i.quantity, 0)} items)`,
    item_description: orderItems.map(i => `${i.name} x${i.quantity}`).join(', ').slice(0, 255)
  };
  const fields = {};
  Object.keys(raw).forEach(k => { if (String(raw[k]).trim() !== '') fields[k] = raw[k]; });
  fields.signature = sign(fields, passphrase);

  return reply(200, {
    url: sandbox ? 'https://sandbox.payfast.co.za/eng/process' : 'https://www.payfast.co.za/eng/process',
    fields
  });
};
