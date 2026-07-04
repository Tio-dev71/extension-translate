/**
 * Microsoft Edge TTS — Free WebSocket API
 */

const EDGE_TTS_URL = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4';

class EdgeTTS {
    constructor() {
        this.voice = 'vi-VN-HoaiMyNeural';
        this.isConnected = false;
        this._queue = [];
        this._isSpeaking = false;

        this.onAudioChunk = null;
        this.onError = null;
        this.onStatusChange = null;
    }

    configure({ voice }) {
        if (voice) this.voice = voice;
    }

    connect() {
        this.isConnected = true;
        this._setStatus('connected');
    }

    speak(text) {
        if (!text?.trim()) return;
        this._queue.push(text.trim());
        if (!this._isSpeaking) this._processQueue();
    }

    _generateUuid() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
            const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    _buildHeaders(headers) {
        return Object.entries(headers).map(([k, v]) => `${k}:${v}`).join('\r\n') + '\r\n\r\n';
    }

    _getAudioConfigMessage() {
        const config = {
            context: {
                synthesis: {
                    audio: {
                        metadataOptions: { sentenceBoundaryEnabled: false, wordBoundaryEnabled: false },
                        outputFormat: "audio-24khz-48kbitrate-mono-mp3",
                    },
                },
            },
        };
        const headers = {
            'X-Timestamp': new Date().toISOString(),
            'Content-Type': 'application/json; charset=utf-8',
            'Path': 'speech.config'
        };
        return this._buildHeaders(headers) + JSON.stringify(config);
    }

    _getSSMLMessage(text, voice, requestId) {
        // Escape XML for SSML
        const escapedText = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
        const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${voice}'><prosody rate='+0%' pitch='+0%'>${escapedText}</prosody></voice></speak>`;
        const headers = {
            'X-RequestId': requestId,
            'Content-Type': 'application/ssml+xml',
            'X-Timestamp': new Date().toISOString(),
            'Path': 'ssml'
        };
        return this._buildHeaders(headers) + ssml;
    }

    _blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const b64 = reader.result.split(',')[1];
                resolve(b64);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    async _processQueue() {
        if (this._queue.length === 0) { this._isSpeaking = false; return; }
        this._isSpeaking = true;
        const text = this._queue.shift();

        try {
            const connectionId = this._generateUuid();
            const wsUrl = `${EDGE_TTS_URL}&ConnectionId=${connectionId}`;
            const ws = new WebSocket(wsUrl);

            await new Promise((resolve, reject) => {
                ws.onopen = () => {
                    ws.send(this._getAudioConfigMessage());
                    ws.send(this._getSSMLMessage(text, this.voice, connectionId));
                };

                let audioBuffer = [];
                
                ws.onmessage = async (event) => {
                    if (typeof event.data === 'string') {
                        if (event.data.includes('Path:turn.end')) {
                            // Turn end means TTS is finished for this request
                            if (audioBuffer.length > 0) {
                                const combinedBlob = new Blob(audioBuffer, { type: 'audio/mp3' });
                                const base64 = await this._blobToBase64(combinedBlob);
                                if (this.onAudioChunk) {
                                    this.onAudioChunk(base64, true);
                                }
                            }
                            ws.close();
                            resolve();
                        }
                    } else if (event.data instanceof Blob) {
                        // Binary message comes in as Blob in browser WebSocket by default (or ArrayBuffer if binaryType is set)
                        // It starts with a 2-byte header length, then headers, then audio data.
                        // For simplicity, we can extract the audio part if needed, but often the headers are tiny or we can just parse the Blob.
                        // Actually Edge TTS binary frame starts with headers text. We need to split it.
                        const textData = await event.data.text();
                        const headerEnd = textData.indexOf('Path:audio\r\n');
                        if (headerEnd !== -1) {
                            // Find the end of headers (\r\n\r\n)
                            const dataOffset = textData.indexOf('\r\n\r\n') + 4;
                            const audioBlob = event.data.slice(dataOffset);
                            audioBuffer.push(audioBlob);
                        }
                    }
                };

                ws.onerror = (err) => {
                    reject(new Error('Edge TTS WebSocket error'));
                };

                ws.onclose = () => {
                    resolve();
                };
            });
        } catch (err) {
            this.onError?.(`Edge TTS: ${err.message}`);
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

const edgeTTS = new EdgeTTS();
