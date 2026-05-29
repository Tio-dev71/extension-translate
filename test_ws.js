const WebSocket = require('ws');
const ws = new WebSocket('wss://api.deepgram.com/v1/listen?language=en-US&model=nova-2', ['token', 'fake_key']);
ws.on('open', () => console.log('Open'));
ws.on('error', (err) => console.log('Error:', err.message));
ws.on('close', (code, reason) => console.log('Close:', code, reason.toString()));
