/**
 * Web Speech TTS — Browser built-in SpeechSynthesis API
 * Free, no API key needed. Replaces Edge TTS Rust proxy.
 */

class WebSpeechTTS {
    constructor() {
        this.voice = null;
        this.voiceName = null;
        this.rate = 1.2;
        this.pitch = 1.0;
        this.volume = 1.0;
        this.lang = 'vi-VN';
        this.isConnected = false;

        this.onAudioChunk = null;   // Not used — Web Speech plays directly
        this.onError = null;
        this.onStatusChange = null;

        this._isSpeaking = false;
        this._voicesLoaded = false;
    }

    configure({ voice, lang, rate }) {
        if (voice) this.voiceName = voice;
        if (lang) this.lang = lang;
        if (rate) this.rate = rate;
        this._loadVoice();
    }

    _loadVoice() {
        const voices = speechSynthesis.getVoices();
        if (voices.length === 0) {
            speechSynthesis.addEventListener('voiceschanged', () => this._loadVoice(), { once: true });
            return;
        }
        this._voicesLoaded = true;

        if (this.voiceName) {
            this.voice = voices.find(v => v.name === this.voiceName);
        }
        if (!this.voice) {
            this.voice = voices.find(v => v.lang.startsWith('vi'));
        }
    }

    connect() {
        this._loadVoice();
        this.isConnected = true;
        this._setStatus('connected');
    }

    speak(text) {
        if (!text?.trim()) return;

        const utterance = new SpeechSynthesisUtterance(text.trim());
        utterance.lang = this.lang;
        utterance.rate = this.rate;
        utterance.pitch = this.pitch;
        utterance.volume = this.volume;
        if (this.voice) utterance.voice = this.voice;

        utterance.onstart = () => { this._isSpeaking = true; };
        utterance.onend = () => { this._isSpeaking = false; };
        utterance.onerror = (event) => {
            this._isSpeaking = false;
            if (event.error !== 'canceled') {
                this.onError?.(`Speech error: ${event.error}`);
            }
        };

        speechSynthesis.speak(utterance);
    }

    disconnect() {
        speechSynthesis.cancel();
        this._isSpeaking = false;
        this.isConnected = false;
        this._setStatus('disconnected');
    }

    _setStatus(status) { this.onStatusChange?.(status); }

    static getVietnameseVoices() {
        return speechSynthesis.getVoices().filter(v => v.lang.startsWith('vi'));
    }

    static getAllVoices() {
        return speechSynthesis.getVoices();
    }
}

const webSpeechTTS = new WebSpeechTTS();
