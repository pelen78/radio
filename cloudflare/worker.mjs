const allowedOrigins = new Set([
  'https://nimbusradio.app',
  'https://www.nimbusradio.app',
  'https://radio-9n9.pages.dev',
]);

const maxMessageLength = 200;
const maxBodyBytes = 4096;

async function readFeedback(request) {
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let body = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(body + decoder.decode());
    bytesRead += value.byteLength;
    if (bytesRead > maxBodyBytes) {
      await reader.cancel();
      throw new RangeError('Feedback body too large');
    }
    body += decoder.decode(value, { stream: true });
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/feedback') {
      return new Response(null, { status: 404 });
    }

    const origin = request.headers.get('Origin');
    if (!allowedOrigins.has(origin)) return new Response(null, { status: 403 });

    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
      'Vary': 'Origin',
    };
    const respond = (status) => new Response(null, { status, headers });

    if (request.method === 'OPTIONS') return respond(204);
    if (request.method !== 'POST') return respond(405);
    if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') {
      return respond(415);
    }

    const { success } = await env.FEEDBACK_LIMIT.limit({
      key: request.headers.get('CF-Connecting-IP') ?? 'unknown',
    });
    if (!success) return respond(429);

    let feedback;
    try {
      feedback = await readFeedback(request);
    } catch (error) {
      return respond(error instanceof RangeError ? 413 : 400);
    }

    const message = typeof feedback?.message === 'string' ? feedback.message.trim() : '';
    if (!message || message.length > maxMessageLength) return respond(400);

    try {
      await env.EMAIL.send({
        from: { name: 'Nimbus Radio', email: env.FEEDBACK_FROM },
        to: env.FEEDBACK_TO,
        subject: '[Nimbus Radio] Feedback',
        text: `Project: Nimbus Radio\nSite: ${origin}\n\n${message}`,
      });
      return respond(204);
    } catch (error) {
      console.error('Nimbus Radio feedback email failed', error?.code ?? 'unknown');
      return respond(502);
    }
  },
};
