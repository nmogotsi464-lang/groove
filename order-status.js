// Lets success.html ask whether an order has been confirmed as paid.
// Only returns the status, nothing personal.
const { connectLambda, getStore } = require('@netlify/blobs');

const ALLOWED_ORIGINS = ['https://www.groovegalleria.co.za', 'https://groovegalleria.co.za'];

exports.handler = async (event) => {
  connectLambda(event);
  const origin = event.headers.origin || event.headers.Origin;
  const headers = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Content-Type': 'application/json'
  };
  const id = (event.queryStringParameters || {}).order || '';
  if (!/^GG-[a-f0-9]{12}$/.test(id)) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Bad order id' }) };

  const order = await getStore('orders').get(id, { type: 'json' });
  if (!order) return { statusCode: 404, headers, body: JSON.stringify({ status: 'unknown' }) };
  return { statusCode: 200, headers, body: JSON.stringify({ status: order.status }) };
};
