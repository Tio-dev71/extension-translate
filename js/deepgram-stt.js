/**
 * Deepgram STT Client (WebSocket Streaming)
 */

class DeepgramSTT {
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

    const lang = config.sourceLanguage === 'auto' ? 'en-US' : (LANG_TO_BCP47[config.sourceLanguage] || 'en-US');

    // Deepgram Streaming endpoint options
    // model=nova-2 gives the best general performance
    // interim_results=true gives streaming provisional results
    const wsUrl = `wss://api.deepgram.com/v1/listen?language=${lang}&model=nova-2&interim_results=true&endpointing=300`;

    try {
      this.ws = new WebSocket(wsUrl, ['token', config.apiKey]);
      
      this.ws.onopen = () => {
        console.log('[Deepgram] WebSocket connected');
        if (this.onStatus) this.onStatus('connected');
        this._startRecording();
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'Results') {
            const transcript = data.channel.alternatives[0].transcript;
            if (!transcript) return;

            if (data.is_final) {
              if (this.onTranscript) this.onTranscript(transcript, true);
            } else {
              if (this.onTranscript) this.onTranscript(transcript, false);
            }
          }
        } catch (e) {
          console.error('[Deepgram] Error parsing message:', e);
        }
      };

      this.ws.onerror = (error) => {
        console.error('[Deepgram] WebSocket error', error);
        if (this.onError) this.onError('Deepgram connection error. Check your API key.');
      };

      this.ws.onclose = () => {
        console.log('[Deepgram] WebSocket closed');
        this.disconnect();
        if (this.onStatus) this.onStatus('disconnected');
      };
    } catch (e) {
      if (this.onError) this.onError(e.message);
    }
  }

  _startRecording() {
    if (!this.stream || !this.ws) return;
    
    // Use MediaRecorder to capture chunks of audio from the stream
    // Deepgram accepts webm audio directly over the websocket
    this.mediaRecorder = new MediaRecorder(this.stream, { mimeType: 'audio/webm' });
    
    this.mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0 && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(event.data);
      }
    };
    
    // Send data every 250ms for low latency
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
      // Send close message gracefully if open
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'CloseStream' }));
      }
      this.ws.close();
      this.ws = null;
    }
  }
}

const deepgramSTT = new DeepgramSTT();
