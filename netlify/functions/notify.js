const crypto = require('crypto');
const { connectLambda, getStore } = require('@netlify/blobs');

function pfEncode(value) {
  return encodeURIComponent(String(value).trim())
    .replace(/%20/g, '+')
    .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

exports.handler = async (event) => {
  connectLambda(event);
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const passphrase = process.env.PAYFAST_PASSPHRASE || '';
  const sandbox = process.env.PAYFAST_SANDBOX === 'true';

  const params = new URLSearchParams(event.body || '');
  const received = {};
  for (const [k, v] of params.entries()) received[k] = v;

  let str = Object.keys(received).filter(k => k !== 'signature')
    .map(k => `${k}=${pfEncode(received[k])}`).join('&');
  if (passphrase) str += `&passphrase=${pfEncode(passphrase)}`;
  if (crypto.createHash('md5').update(str).digest('hex') !== received.signature) {
    console.error('ITN signatu
