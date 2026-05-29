/**
 * Soniox STT Client (WebSocket Streaming)
 */

class SonioxSTT {
    constructor() {
        this.ws = null;
        this.mediaRecorder = null;
        this.stream = null;
        
        // Callbacks
        this.onTranscript = null;
        this.onStatus = null;
        this.onError = null;
    }

    async connect(config, stream) {
        if (this.ws) this.disconnect();
        this.stream = stream;

        const lang = config.sourceLanguage === 'auto' ? 'en' : config.sourceLanguage;
        
        // Soniox Real-time endpoint
        const wsUrl = `wss://api.soniox.com/v1/stream`;

        try {
            this.ws = new WebSocket(wsUrl);
            
            this.ws.onopen = () => {
                console.log('[Soniox] WebSocket connected');
                
                // Send initial config
                const initialConfig = {
                    api_key: config.apiKey,
                    model: 'en-US-v2', // Default model, will be adjusted by lang if possible
                    language: lang,
                    enable_intermediate_results: true,
                    enable_speaker_diarization: true,
                };
                this.ws.send(JSON.stringify(initialConfig));
                
                if (this.onStatus) this.onStatus('connected');
                this._startRecording();
            };

            this.ws.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    
                    if (data.error) {
                        throw new Error(data.error.message);
                    }

                    if (data.result) {
                        const transcript = data.result.transcript;
                        if (!transcript) return;

                        const isFinal = data.result.is_final;
                        let speaker = data.result.speaker_id;
                        if (speaker === undefined) speaker = data.result.speaker;
                        if (speaker === undefined && data.result.words && data.result.words.length > 0) {
                            speaker = data.result.words[0].speaker;
                        }

                        if (this.onTranscript) {
                            this.onTranscript(transcript, isFinal, speaker);
                        }
                    }
                } catch (e) {
                    console.error('[Soniox] Error parsing message:', e);
                }
            };

            this.ws.onerror = (error) => {
                console.error('[Soniox] WebSocket error', error);
                if (this.onError) this.onError('Soniox connection error. Check your API key.');
            };

            this.ws.onclose = () => {
                console.log('[Soniox] WebSocket closed');
                this.disconnect();
                if (this.onStatus) this.onStatus('disconnected');
            };
        } catch (e) {
            if (this.onError) this.onError(e.message);
        }
    }

    _startRecording() {
        if (!this.stream || !this.ws) return;
        
        // Soniox typically expects raw PCM or specific formats. 
        // We'll use MediaRecorder with opus/webm as a common denominator if supported.
        this.mediaRecorder = new MediaRecorder(this.stream, { mimeType: 'audio/webm' });
        
        this.mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0 && this.ws?.readyState === WebSocket.OPEN) {
                this.ws.send(event.data);
            }
        };
        
        this.mediaRecorder.start(250);
    }

    disconnect() {
        if (this.mediaRecorder) {
            if (this.mediaRecorder.state !== 'inactive') {
                this.mediaRecorder.stop();
            }
            this.mediaRecorder = null;
        }
        
        if (this.stream) {
            this.stream.getTracks().forEach(t => t.stop());
            this.stream = null;
        }

        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
    }
}

const sonioxSTT = new SonioxSTT();
