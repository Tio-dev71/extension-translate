/**
 * ElevenLabs TTS — WebSocket streaming client
 * Uses Flash v2.5 model for ultra-low-latency text-to-speech
 * (Unchanged from Tauri version — pure WebSocket, no native deps)
 */

class ElevenLabsTTS {
    constructor() {
        this.ws = null;
        this.apiKey = null;
        this.voiceId = null;
        this.modelId = 'eleven_flash_v2_5';
        this.outputFormat = 'mp3_44100_128';
        this.isConnected = false;

        this.onAudioChunk = null;
        this.onError = null;
        this.onStatusChange = null;

        this._textQueue = [];
        this._reconnectAttempts = 0;
        this._maxReconnectAttempts = 3;
        this._intentionalClose = false;
        this._sendTimestamps = {};
        this._stats = { requests: 0, totalTTFB: 0, minTTFB: Infinity, maxTTFB: 0, chunks: 0, totalAudioBytes: 0 };
    }

    configure({ apiKey, voiceId }) {
        this.apiKey = apiKey;
        this.voiceId = voiceId || 'FTYCiQT21H9XQvhRu0ch';
    }

    connect() {
        if (!this.apiKey || !this.voiceId) return;
        if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;

        this._intentionalClose = false;
        this._setStatus('connecting');

        const url = `wss://api.elevenlabs.io/v1/text-to-speech/${this.voiceId}/stream-input`
            + `?model_id=${this.modelId}&output_format=${this.outputFormat}`;

        this.ws = new WebSocket(url);

        this.ws.onopen = () => {
            this.isConnected = true;
            this._reconnectAttempts = 0;
            this.ws.send(JSON.stringify({
                text: ' ',
                voice_settings: { stability: 0.5, similarity_boost: 0.75 },
                xi_api_key: this.apiKey,
            }));
            this._setStatus('connected');
            this._flushQueue();
        };

        this.ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                if (data.audio && this.onAudioChunk) {
                    const pendingKey = Object.keys(this._sendTimestamps)[0];
                    if (pendingKey && this._sendTimestamps[pendingKey]) {
                        const ttfb = performance.now() - this._sendTimestamps[pendingKey];
                        this._stats.requests++;
                        this._stats.totalTTFB += ttfb;
                        this._stats.minTTFB = Math.min(this._stats.minTTFB, ttfb);
                        this._stats.maxTTFB = Math.max(this._stats.maxTTFB, ttfb);
                        delete this._sendTimestamps[pendingKey];
                    }
                    this._stats.chunks++;
                    this._stats.totalAudioBytes += data.audio.length * 0.75;
                    this.onAudioChunk(data.audio, data.isFinal || false);
                }
                if (data.error) {
                    this.onError?.(`TTS error: ${data.error}`);
                }
            } catch (e) { }
        };

        this.ws.onerror = () => {
            this.onError?.('TTS connection error');
            this._setStatus('error');
        };

        this.ws.onclose = (event) => {
            this.isConnected = false;
            if (this._intentionalClose) { this._setStatus('disconnected'); return; }
            if (this._reconnectAttempts < this._maxReconnectAttempts) {
                this._reconnectAttempts++;
                setTimeout(() => this.connect(), this._reconnectAttempts * 2000);
            } else {
                this._setStatus('disconnected');
                this.onError?.('TTS disconnected after max retries');
            }
        };
    }

    speak(text) {
        if (!text?.trim()) return;
        if (this.isConnected && this.ws?.readyState === WebSocket.OPEN) {
            this._sendText(text);
        } else {
            this._textQueue.push(text);
            if (!this.ws || this.ws.readyState === WebSocket.CLOSED) this.connect();
        }
    }

    _sendText(text) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this._sendTimestamps[text] = performance.now();
        this.ws.send(JSON.stringify({ text: text + ' ', flush: true }));
    }

    _flushQueue() {
        while (this._textQueue.length > 0) {
            this._sendText(this._textQueue.shift());
        }
    }

    disconnect() {
        this._intentionalClose = true;
        this._textQueue = [];
        if (this.ws) {
            if (this.ws.readyState === WebSocket.OPEN) {
                try { this.ws.send(JSON.stringify({ text: '' })); } catch (e) { }
            }
            this.ws.close();
            this.ws = null;
        }
        this.isConnected = false;
        this._reconnectAttempts = 0;
        this._setStatus('disconnected');
    }

    _setStatus(status) { this.onStatusChange?.(status); }
}

const elevenLabsTTS = new ElevenLabsTTS();
