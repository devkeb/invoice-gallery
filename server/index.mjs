import http from 'node:http';

const port = Number(process.env.PORT || 8787);
const apiKey = process.env.OPENAI_API_KEY;

function reply(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(payload));
}

http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') return reply(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/extract') return reply(res, 404, { error: 'Not found' });
  if (!apiKey) return reply(res, 500, { error: 'OPENAI_API_KEY is not configured on the server.' });

  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const multipart = Buffer.concat(chunks);
    const contentType = req.headers['content-type'] || '';
    const boundary = contentType.match(/boundary=(?:\"([^\"]+)\"|([^;]+))/)?.slice(1).find(Boolean);
    if (!boundary) return reply(res, 400, { error: 'Expected a multipart image upload.' });

    const marker = Buffer.from(`\r\n--${boundary}`);
    const headerEnd = multipart.indexOf(Buffer.from('\r\n\r\n'));
    const imageEnd = multipart.indexOf(marker, headerEnd + 4);
    if (headerEnd < 0 || imageEnd < 0) return reply(res, 400, { error: 'Image upload is invalid.' });
    const image = multipart.subarray(headerEnd + 4, imageEnd);

    const aiResponse = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5-mini',
        input: [{
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: [
                'Read this invoice or receipt and extract every purchased product or service line.',
                'For itemNumber, use the printed line number, SKU, or product code when present; otherwise use its 1-based order.',
                'Return quantity, unit price, and the printed line subtotal for every item.',
                'When quantity is 1 and the line prints only one item amount, use that amount for both unitPrice and lineSubtotal instead of leaving either field empty.',
                'Do not treat tax, tender, payment, change, receipt subtotal, or receipt total as purchased items.',
                'Return the receipt subtotal, final total amount, ISO 4217 currency, and invoice date as YYYY-MM-DD.',
                'Return monetary values as decimal strings without currency symbols. Use empty strings and an empty items array when unknown.',
              ].join(' '),
            },
            { type: 'input_image', image_url: `data:image/jpeg;base64,${image.toString('base64')}` },
          ],
        }],
        text: {
          format: {
            type: 'json_schema',
            name: 'invoice',
            strict: true,
            schema: {
              type: 'object',
              properties: {
                seller: { type: 'string' },
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      itemNumber: { type: 'string' },
                      itemName: { type: 'string' },
                      quantity: { type: 'string' },
                      unitPrice: { type: 'string' },
                      lineSubtotal: { type: 'string' },
                    },
                    required: ['itemNumber', 'itemName', 'quantity', 'unitPrice', 'lineSubtotal'],
                    additionalProperties: false,
                  },
                },
                subtotal: { type: 'string' },
                amount: { type: 'string' },
                currency: { type: 'string' },
                date: { type: 'string' },
              },
              required: ['seller', 'items', 'subtotal', 'amount', 'currency', 'date'],
              additionalProperties: false,
            },
          },
        },
      }),
    });
    const result = await aiResponse.json();
    if (!aiResponse.ok) return reply(res, 502, { error: result.error?.message || 'Vision service failed.' });
    const text = result.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text')?.text;
    return reply(res, 200, JSON.parse(text));
  } catch (error) {
    return reply(res, 500, { error: error instanceof Error ? error.message : 'Unexpected server error.' });
  }
}).listen(port, '0.0.0.0', () => console.log(`Invoice extraction server listening on ${port}`));
