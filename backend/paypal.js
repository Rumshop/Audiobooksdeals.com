const checkoutSdk = require('@paypal/checkout-server-sdk');

function environment() {
  const clientId = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
  return process.env.PAYPAL_MODE === 'live'
    ? new checkoutSdk.core.LiveEnvironment(clientId, clientSecret)
    : new checkoutSdk.core.SandboxEnvironment(clientId, clientSecret);
}

const client = new checkoutSdk.core.PayPalHttpClient(environment());

/**
 * Creates an order in PayPal. The amount is looked up from the DB by book.id —
 * NEVER taken from client-supplied data, so a buyer can't tamper with the price.
 */
async function createPayPalOrder({ amount, currency, description }) {
  const request = new checkoutSdk.orders.OrdersCreateRequest();
  request.prefer('return=representation');
  request.requestBody({
    intent: 'CAPTURE',
    purchase_units: [{
      amount: { currency_code: currency, value: amount.toFixed(2) },
      description
    }]
  });
  const response = await client.execute(request);
  return response.result.id;
}

/** Captures the payment after the buyer has approved it in the PayPal widget. */
async function capturePayPalOrder(paypalOrderId) {
  const request = new checkoutSdk.orders.OrdersCaptureRequest(paypalOrderId);
  request.requestBody({});
  const response = await client.execute(request);
  return response.result; // includes status: 'COMPLETED' and the capture id
}

module.exports = { createPayPalOrder, capturePayPalOrder };
