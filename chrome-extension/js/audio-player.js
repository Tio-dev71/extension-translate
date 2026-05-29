class AudioPlayer {
    constructor() {
        this.audioContext = null;
        this._queue = [];
        this._isPlaying = false;
        this._nextStartTime = 0;
        this._enabled = true;
        this._currentSource = null;
        this._maxQueueSize = 10;
    }

    init() {
        if (this.audioContext) return;
        this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }

    async resume() {
        if (this.audioContext && this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
        }
    }

    async enqueue(base64Audio) {
        if (!this._enabled || !this.audioContext || !base64Audio) return;
        await this.resume();

        const binaryStr = atob(base64Audio);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
        }

        try {
            const audioBuffer = await this.audioContext.decodeAudioData(bytes.buffer.slice(0));
            if (this._queue.length >= this._maxQueueSize) {
                const dropped = this._queue.length - this._maxQueueSize + 1;
                this._queue.splice(0, dropped);
            }
            this._queue.push(audioBuffer);
            this._scheduleNext();
        } catch (e) {
            if (bytes.length > 100) {
                console.warn('[AudioPlayer] Decode failed:', bytes.length, e.message);
            }
        }
    }

    _scheduleNext() {
        if (this._queue.length === 0 || !this.audioContext) {
            this._isPlaying = false;
            return;
        }
        if (this._isPlaying && this._nextStartTime > this.audioContext.currentTime + 0.1) return;

        const buffer = this._queue.shift();
        const source = this.audioContext.createBufferSource();
        source.buffer = buffer;
        source.connect(this.audioContext.destination);

        const currentTime = this.audioContext.currentTime;
        const startTime = Math.max(currentTime, this._nextStartTime);
        source.start(startTime);
        this._nextStartTime = startTime + buffer.duration;
        this._currentSource = source;
        this._isPlaying = true;

        source.onended = () => {
            if (this._queue.length > 0) this._scheduleNext();
            else { this._isPlaying = false; this._currentSource = null; }
        };
    }

    stop() {
        this._queue = [];
        this._isPlaying = false;
        this._nextStartTime = 0;
        if (this._currentSource) {
            try { this._currentSource.stop(); } catch (e) { }
            this._currentSource = null;
        }
        if (this.audioContext && this.audioContext.state !== 'closed') {
            this.audioContext.close().catch(() => { });
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
    }

    setEnabled(enabled) {
        this._enabled = enabled;
        if (!enabled) this.stop();
    }

    get isActive() { return this._isPlaying || this._queue.length > 0; }
    get enabled() { return this._enabled; }
}

const audioPlayer = new AudioPlayer();
