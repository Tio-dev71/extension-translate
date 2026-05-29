/**
 * Google Cloud TTS (Chirp 3 HD) — REST API
 * (Unchanged from Tauri version — pure fetch, no native deps)
 */

const GOOGLE_TTS_ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';

class GoogleTTS {
    constructor() {
        this.apiKey = '';
        this.voice = 'vi-VN-Chirp3-HD-Aoede';
        this.languageCode = 'vi-VN';
        this.speakingRate = 1.0;
        this.isConnected = false;
        this._queue = [];
        this._isSpeaking = false;

        this.onAudioChunk = null;
        this.onError = null;
        this.onStatusChange = null;
    }

    configure({ apiKey, voice, languageCode, speakingRate }) {
        if (apiKey) this.apiKey = apiKey;
        if (voice) this.voice = voice;
        if (languageCode) this.languageCode = languageCode;
        if (speakingRate !== undefined) this.speakingRate = speakingRate;
    }

    connect() {
        if (!this.apiKey) { this.onError?.('Google TTS API key is missing'); return; }
        this.isConnected = true;
        this._setStatus('connected');
    }

    speak(text) {
        if (!text?.trim()) return;
        this._queue.push(text.trim());
        if (!this._isSpeaking) this._processQueue();
    }

    async _processQueue() {
        if (this._queue.length === 0) { this._isSpeaking = false; return; }
        this._isSpeaking = true;
        const text = this._queue.shift();

        try {
            const response = await fetch(`${GOOGLE_TTS_ENDPOINT}?key=${this.apiKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    input: { text },
                    voice: { languageCode: this.languageCode, name: this.voice },
                    audioConfig: { audioEncoding: 'MP3', speakingRate: this.speakingRate },
                }),
            });

            if (!response.ok) {
                const err = await response.json().catch(() => ({}));
                throw new Error(err.error?.message || `HTTP ${response.status}`);
            }

            const data = await response.json();
            if (data.audioContent && this.onAudioChunk) {
                this.onAudioChunk(data.audioContent, true);
            }
        } catch (err) {
            let msg = err.message;
            if (msg.includes('blocked')) msg = 'API blocked — enable Cloud Text-to-Speech API in Google Cloud Console';
            this.onError?.(`Google TTS: ${msg}`);
        }

        this._processQueue();
    }

    disconnect() {
        this._queue = [];
        this._isSpeaking = false;
        this.isConnected = false;
        this._setStatus('disconnected');
    }

    _setStatus(status) { this.onStatusChange?.(status); }
}

const googleTTS = new GoogleTTS();
