/**
 * Side Panel Controller — Transifyr Premium
 */

const TRANSLATE_API = 'https://translate.googleapis.com/translate_a/single';

class App {
  constructor() {
    this.isRunning = false;
    this.transcriptUI = null;
    this.ttsEnabled = false;
    this.recordingStartTime = null;
    this.sessionStartTime = null;
    this.sessionSourceLang = 'auto';
    this.sessionTargetLang = 'vi';
    this.sessionMode = 'one_way';
    
    // State
    this.recognition = null; // Web Speech
    this.intentionalStop = false;
    this.audioContext = null;
  }

  async init() {
    // Wait for crypto to be ready if needed
    await settingsManager.load();
    this.transcriptUI = new TranscriptUI(document.getElementById('transcript-container'));
    this.transcriptUI.showPlaceholder();
    
    this._applySettings(settingsManager.get());
    this._bindEvents();
    settingsManager.onChange((s) => this._applySettings(s));
    
    audioPlayer.init();
    for (const tts of [elevenLabsTTS, googleTTS, edgeTTS]) {
      tts.onAudioChunk = (b64) => audioPlayer.enqueue(b64);
      tts.onError = (err) => this._showToast(err, 'error');
    }
    webSpeechTTS.onError = (err) => this._showToast(err, 'error');
    
    // Listen for messages from content script
    this._initMessageListeners();
    this._initVocabularyEvents();
    
    console.log('✨ Transifyr Premium v1.3.0 initialized');
  }

  _initMessageListeners() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.type === 'translate-text-request') {
        const s = settingsManager.get();
        const targetLang = s.target_language || 'vi';
        this._translateText(message.text, targetLang, 'auto')
          .then(translated => sendResponse({ translatedText: translated }))
          .catch(err => sendResponse({ error: err.message }));
        return true;
      }
      
      if (message.type === 'stt-status') {
        this._updateStatus(message.status);
        if (message.status === 'disconnected' && this.isRunning) {
          this.stop();
        }
      } else if (message.type === 'stt-error') {
        this._showToast(message.error, 'error');
        if (this.isRunning) this.stop();
      } else if (message.type === 'stt-provisional') {
        this.transcriptUI.setProvisional(message.text, message.speaker, message.language);
      } else if (message.type === 'stt-original') {
        const s = settingsManager.get();
        this._handleSTTResult(message.text, true, s, message.speaker);
      }
    });
  }

  _bindEvents() {
    const $ = (id) => document.getElementById(id);
    
    // Navigation
    $('btn-settings').addEventListener('click', () => this._showView('settings'));
    $('btn-sessions').addEventListener('click', () => this._showView('sessions'));
    $('btn-vocabulary').addEventListener('click', () => this._showView('vocabulary'));
    $('btn-back').addEventListener('click', () => this._showView('overlay'));
    $('btn-sessions-back').addEventListener('click', () => this._showView('overlay'));
    $('btn-close-interview')?.addEventListener('click', () => $('interview-panel').style.display = 'none');
    
    // Source
    $('btn-source-tab')?.addEventListener('click', () => this._setAudioSource('tab'));
    $('btn-source-mic')?.addEventListener('click', () => this._setAudioSource('microphone'));
    
    // Actions
    $('btn-start').addEventListener('click', async () => {
      if (this.isRunning) await this.stop(); else await this.start();
    });
    $('btn-clear').addEventListener('click', () => {
      this.transcriptUI.clear(); this.transcriptUI.showPlaceholder(); this.recordingStartTime = null;
    });
    $('btn-copy').addEventListener('click', async () => {
      const t = this.transcriptUI.getPlainText();
      if (t) { await navigator.clipboard.writeText(t); this._showToast('Copied', 'success'); }
    });
    
    // UI Tools
    $('btn-view-mode').addEventListener('click', () => this._toggleViewMode());
    $('btn-font-up').addEventListener('click', () => this._adjustFontSize(4));
    $('btn-font-down').addEventListener('click', () => this._adjustFontSize(-4));
    document.querySelectorAll('.color-dot').forEach(dot => {
      dot.addEventListener('click', () => {
        document.querySelectorAll('.color-dot').forEach(d => d.classList.remove('active'));
        dot.classList.add('active');
        this.transcriptUI.configure({ fontColor: dot.dataset.color });
      });
    });
    
    // TTS
    $('btn-tts').addEventListener('click', () => this._toggleTTS());
    
    // Settings Tabs
    document.querySelectorAll('.settings-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.settings-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.settings-tab-content').forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(tab.dataset.tab)?.classList.add('active');
      });
    });

    // Settings Interactions
    $('select-stt-provider')?.addEventListener('change', (e) => this._updateSTTProviderUI(e.target.value));
    $('check-ollama-enabled')?.addEventListener('change', (e) => $('section-ollama-details').style.display = e.target.checked ? 'block' : 'none');
    $('btn-save-settings').addEventListener('click', () => this._saveSettingsFromForm());
    $('btn-save-settings-top')?.addEventListener('click', () => this._saveSettingsFromForm());
  }

  _showView(view) {
    document.getElementById('overlay-view').classList.toggle('active', view === 'overlay');
    document.getElementById('settings-view').classList.toggle('active', view === 'settings');
    document.getElementById('sessions-view').classList.toggle('active', view === 'sessions');
    document.getElementById('vocabulary-view').classList.toggle('active', view === 'vocabulary');
    if (view === 'settings') this._populateSettingsForm();
    if (view === 'sessions') this._showSessions();
    if (view === 'vocabulary') this._showVocabulary();
  }

  _applySettings(s) {
    if (this.transcriptUI) {
      this.transcriptUI.configure({ 
        maxLines: s.max_lines || 5, 
        showOriginal: s.show_original !== false, 
        fontSize: s.font_size || 16 
      });
    }
    this._updateSourceToggle(s.audio_source || 'tab');
  }

  _setAudioSource(source) {
    settingsManager.save({ audio_source: source });
  }

  _updateSourceToggle(source) {
    const tabBtn = document.getElementById('btn-source-tab');
    const micBtn = document.getElementById('btn-source-mic');
    if (tabBtn && micBtn) {
      tabBtn.classList.toggle('active', source === 'tab');
      micBtn.classList.toggle('active', source === 'microphone');
    }
  }

  async start() {
    const s = settingsManager.get();
    const source = s.audio_source || 'tab';
    const provider = s.stt_provider || 'webspeech';

    // Validation
    if (source === 'tab' && provider === 'webspeech') {
      this._showToast('Web Speech API cannot capture Tab audio. Please switch to Deepgram or Soniox.', 'error');
      this._showView('settings');
      return;
    }
    if (provider === 'deepgram' && !s.deepgram_api_key) {
      this._showToast('Enter Deepgram Key in Settings', 'error');
      this._showView('settings');
      return;
    }
    if (provider === 'soniox' && !s.soniox_api_key) {
      this._showToast('Enter Soniox Key in Settings', 'error');
      this._showView('settings');
      return;
    }

    this.isRunning = true;
    this.intentionalStop = false;
    this._updateStartButton();

    if (!this.recordingStartTime) this.recordingStartTime = Date.now();
    this.transcriptUI.showListening();
    this._updateStatus('connecting');

    try {
      if (provider === 'webspeech') {
        await this._startWebSpeech(s);
        this._updateStatus('connected');
      } else if (source === 'tab') {
        await this._startTabCapture(s, provider);
      } else {
        // Microphone capture
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (provider === 'deepgram') {
          await this._startDeepgram(s, stream);
        } else if (provider === 'soniox') {
          await this._startSoniox(s, stream);
        }
        this._updateStatus('connected');
      }
    } catch (err) {
      this._showToast(`Failed: ${err.message}`, 'error');
      this.stop();
    }
  }

  async stop() {
    this.isRunning = false;
    this.intentionalStop = true;
    this._updateStartButton();

    deepgramSTT.disconnect();
    sonioxSTT.disconnect();
    
    // Stop Web Speech in offscreen document
    chrome.runtime.sendMessage({ type: 'offscreen-stop-capture' }).catch(() => {});
    
    // Forcefully close offscreen document
    if (chrome.offscreen && chrome.offscreen.closeDocument) {
      chrome.offscreen.closeDocument().catch(() => {});
    }
    
    // Clean up tab audio playback
    if (this._tabAudioEl) {
      this._tabAudioEl.pause();
      this._tabAudioEl.srcObject = null;
      this._tabAudioEl = null;
    }
    if (this._tabStream) {
      this._tabStream.getTracks().forEach(t => t.stop());
      this._tabStream = null;
    }
    
    if (this.recognition) this.recognition.stop();
    if (this.audioContext) this.audioContext.close();
    
    this._updateStatus('disconnected');
    this.transcriptUI.clearProvisional();
    this.transcriptUI.hideListening();
    this._showToast('Stopped', 'info');
  }

  async _startTabCapture(s, provider) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error('No active tab');
    
    if (tab.url && tab.url.startsWith('chrome://')) {
      throw new Error('Cannot capture Chrome system pages. Open a website like YouTube.');
    }

    // Request stream ID from background service worker (it has the invocation context)
    const bgResponse = await chrome.runtime.sendMessage({ type: 'get-tab-stream-id', tabId: tab.id });
    if (bgResponse && bgResponse.error) throw new Error(bgResponse.error);
    if (!bgResponse || !bgResponse.streamId) throw new Error('Could not get tab audio stream.');

    // Get the actual media stream in the side panel
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: bgResponse.streamId
        }
      },
      video: false
    });

    // Save stream for cleanup
    this._tabStream = stream;

    // Play back audio so user can hear the tab
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.srcObject = stream;
    this._tabAudioEl = audio;

    // Pass the stream to STT provider
    if (provider === 'deepgram') {
      await this._startDeepgram(s, stream);
    } else if (provider === 'soniox') {
      await this._startSoniox(s, stream);
    }
    this._updateStatus('connected');
  }

  async _startDeepgram(s, stream) {
    deepgramSTT.onTranscript = (text, isFinal) => this._handleSTTResult(text, isFinal, s);
    deepgramSTT.onError = (err) => {
      this._showToast(err, 'error');
      if (this.isRunning) this.stop();
    };
    deepgramSTT.onStatus = (status) => {
      if (status === 'disconnected' && this.isRunning) this.stop();
    };
    await deepgramSTT.connect({ apiKey: s.deepgram_api_key, sourceLanguage: s.source_language }, stream);
  }

  async _startSoniox(s, stream) {
    sonioxSTT.onTranscript = (text, isFinal, speakerId) => this._handleSTTResult(text, isFinal, s, speakerId);
    sonioxSTT.onError = (err) => {
      this._showToast(err, 'error');
      if (this.isRunning) this.stop();
    };
    sonioxSTT.onStatus = (status) => {
      if (status === 'disconnected' && this.isRunning) this.stop();
    };
    await sonioxSTT.connect({ apiKey: s.soniox_api_key, sourceLanguage: s.source_language }, stream);
  }

  async _startWebSpeech(s) {
    // Web Speech API does not work natively in side panels in Chrome.
    // Must delegate to an offscreen document.
    const config = {
      sourceLanguage: s.source_language,
      targetLanguage: s.target_language,
      translationType: s.translation_type || 'one_way'
    };
    
    try {
      await this._ensureOffscreenDocument();
      await chrome.runtime.sendMessage({ type: 'offscreen-start-capture', sttConfig: config });
    } catch (err) {
      this._showToast(`Failed to start Web Speech: ${err.message}`, 'error');
      this.stop();
    }
  }

  async _ensureOffscreenDocument() {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
      justification: 'Capture tab/microphone audio and play back tab audio'
    });
  }

  async _handleSTTResult(text, isFinal, s, speakerId) {
    if (!isFinal) {
        this.transcriptUI.setProvisional(text, speakerId);
        return;
    }

    this.transcriptUI.addOriginal(text, speakerId, s.source_language);
    this.transcriptUI.clearProvisional();

    const targetLang = s.target_language || 'vi';
    let translated;
    
    if (s.ollama_enabled) {
        translated = await this._translateWithOllama(text, targetLang, s);
    } else {
        translated = await this._translateText(text, targetLang, s.source_language);
    }

    if (translated) {
        this.transcriptUI.addTranslation(translated);
        if (this.ttsEnabled) this._speakIfEnabled(translated);
        
        // Trigger Interview Assistant if context is enough
        if (s.ollama_enabled) this._getInterviewSuggestions(text, translated, s);
    }
  }

  async _translateText(text, targetLang, sourceLang) {
    try {
      const params = new URLSearchParams({ client: 'gtx', sl: sourceLang || 'auto', tl: targetLang, dt: 't', q: text });
      const res = await fetch(`${TRANSLATE_API}?${params.toString()}`);
      const data = await res.json();
      return data[0].map(s => s[0]).join('');
    } catch (e) { return text; }
  }

  async _translateWithOllama(text, targetLang, s) {
    try {
      const prompt = `Translate this into ${targetLang}: "${text}". Return only the translation.`;
      const res = await fetch(`${s.ollama_url}/api/generate`, {
        method: 'POST',
        body: JSON.stringify({ model: s.ollama_model, prompt, stream: false })
      });
      const data = await res.json();
      return data.response.trim();
    } catch (e) { return this._translateText(text, targetLang, s.source_language); }
  }

  async _getInterviewSuggestions(original, translated, s) {
    try {
      const prompt = `Based on this transcript segment: "${original}" (Translated: "${translated}"), suggest 3 professional follow-up questions or answers for an interview context. Return as a JSON array of strings.`;
      const res = await fetch(`${s.ollama_url}/api/generate`, {
        method: 'POST',
        body: JSON.stringify({ model: s.ollama_model, prompt, stream: false })
      });
      const data = await res.json();
      // Heuristic to extract JSON array
      const match = data.response.match(/\[.*\]/s);
      if (match) {
          const suggestions = JSON.parse(match[0]);
          this.transcriptUI.setInterviewSuggestions(suggestions);
      }
    } catch (e) {}
  }

  // ─── UI / Settings Handlers ───────────────────────────

  _updateSTTProviderUI(p) {
    document.getElementById('section-deepgram-key').style.display = p === 'deepgram' ? 'block' : 'none';
    document.getElementById('section-soniox-key').style.display = p === 'soniox' ? 'block' : 'none';
  }

  _populateSettingsForm() {
    const s = settingsManager.get();
    const $ = (id) => document.getElementById(id);
    
    $('select-stt-provider').value = s.stt_provider || 'webspeech';
    this._updateSTTProviderUI(s.stt_provider);
    
    $('input-deepgram-key').value = s.deepgram_api_key || '';
    $('input-soniox-key').value = s.soniox_api_key || '';
    
    $('check-ollama-enabled').checked = !!s.ollama_enabled;
    $('section-ollama-details').style.display = s.ollama_enabled ? 'block' : 'none';
    $('input-ollama-url').value = s.ollama_url || 'http://localhost:11434';
    $('input-ollama-model').value = s.ollama_model || 'llama3';
    
    $('select-source-lang').value = s.source_language || 'auto';
    $('select-target-lang').value = s.target_language || 'vi';
    $('range-font-size').value = s.font_size || 16;
    $('range-max-lines').value = s.max_lines || 5;
    $('check-show-original').checked = s.show_original !== false;
    
    $('select-tts-provider').value = s.tts_provider || 'webspeech';
    $('input-elevenlabs-key').value = s.elevenlabs_api_key || '';
  }

  async _saveSettingsFromForm() {
    const $ = (id) => document.getElementById(id);
    const s = {
      stt_provider: $('select-stt-provider').value,
      deepgram_api_key: $('input-deepgram-key').value.trim(),
      soniox_api_key: $('input-soniox-key').value.trim(),
      ollama_enabled: $('check-ollama-enabled').checked,
      ollama_url: $('input-ollama-url').value.trim(),
      ollama_model: $('input-ollama-model').value.trim(),
      source_language: $('select-source-lang').value,
      target_language: $('select-target-lang').value,
      font_size: parseInt($('range-font-size').value),
      max_lines: parseInt($('range-max-lines').value),
      show_original: $('check-show-original').checked,
      tts_provider: $('select-tts-provider').value,
      elevenlabs_api_key: $('input-elevenlabs-key').value.trim(),
    };
    await settingsManager.save(s);
    this._showToast('Settings saved', 'success');
    this._showView('overlay');
  }

  _updateStartButton() {
    const btn = document.getElementById('btn-start');
    btn.classList.toggle('recording', this.isRunning);
    document.getElementById('icon-play').style.display = this.isRunning ? 'none' : 'block';
    document.getElementById('icon-stop').style.display = this.isRunning ? 'block' : 'none';
  }

  _updateStatus(status) {
    const dot = document.getElementById('status-indicator');
    const text = document.getElementById('status-text');
    dot.className = 'status-dot ' + status;
    text.textContent = status.charAt(0).toUpperCase() + status.slice(1);
  }

  _showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast ${type} show`;
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 3000);
  }

  _speakIfEnabled(text) {
      if (!this.ttsEnabled) return;
      const s = settingsManager.get();
      const provider = s.tts_provider || 'webspeech';
      
      if (provider === 'elevenlabs' && typeof elevenLabsTTS !== 'undefined') {
          elevenLabsTTS.speak(text, { voiceId: s.elevenlabs_voice });
      } else if (provider === 'google' && typeof googleTTS !== 'undefined') {
          googleTTS.speak(text, { voice: s.google_voice });
      } else if (provider === 'edge' && typeof edgeTTS !== 'undefined') {
          edgeTTS.speak(text);
      } else {
          webSpeechTTS.speak(text);
      }
  }

  _toggleTTS() {
      this.ttsEnabled = !this.ttsEnabled;
      const btn = document.getElementById('btn-tts');
      btn.classList.toggle('active', this.ttsEnabled);
      this._showToast(this.ttsEnabled ? 'TTS On' : 'TTS Off', 'info');
  }

  _toggleViewMode() {
      const isDual = this.transcriptUI.viewMode === 'dual';
      this.transcriptUI.configure({ viewMode: isDual ? 'single' : 'dual' });
  }

  _adjustFontSize(delta) {
      const s = settingsManager.get();
      const ns = Math.max(12, Math.min(60, (s.font_size || 16) + delta));
      settingsManager.save({ font_size: ns });
  }

  // ─── Vocabulary Notes ────────────────────────────────

  _initVocabularyEvents() {
    const $ = (id) => document.getElementById(id);
    
    $('btn-vocab-back')?.addEventListener('click', () => this._showView('overlay'));
    $('btn-vocab-export')?.addEventListener('click', () => this._exportVocabulary());
    $('btn-vocab-clear')?.addEventListener('click', () => this._clearAllVocabulary());
    $('vocab-search')?.addEventListener('input', (e) => this._filterVocabulary(e.target.value));

    // Listen for new vocabulary from content script
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type === 'vocabulary-updated') {
        // Refresh if vocabulary view is active
        if (document.getElementById('vocabulary-view')?.classList.contains('active')) {
          this._showVocabulary();
        }
      }
    });
  }

  async _showVocabulary() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'get-vocabulary-notes' });
      this._vocabNotes = response?.notes || [];
      this._renderVocabulary(this._vocabNotes);
    } catch (err) {
      console.error('[Transifyr] Failed to load vocabulary:', err);
    }
  }

  _renderVocabulary(notes) {
    const listEl = document.getElementById('vocab-list');
    const emptyEl = document.getElementById('vocab-empty');
    const countEl = document.getElementById('vocab-count');

    if (!listEl || !emptyEl) return;

    countEl.textContent = notes.length;

    if (notes.length === 0) {
      listEl.style.display = 'none';
      emptyEl.style.display = 'flex';
      return;
    }

    listEl.style.display = 'flex';
    emptyEl.style.display = 'none';

    listEl.innerHTML = notes.map(note => {
      const date = new Date(note.savedAt);
      const dateStr = date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const timeStr = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      const sourceHost = note.sourceUrl ? (() => { try { return new URL(note.sourceUrl).hostname; } catch { return ''; } })() : '';

      // Phonetic
      const phoneticHtml = note.phonetic 
        ? `<span class="vocab-card-phonetic">/${this._escVocab(note.phonetic)}/</span>` 
        : '';

      // Word type badges
      let posHtml = '';
      if (note.definitions && note.definitions.length > 0) {
        posHtml = note.definitions.map(d => 
          `<span class="vocab-card-pos">${this._escVocab(d.pos)}</span>`
        ).join('');
      }

      // Translation: prefer definitions, fall back to plain translation
      let translationText = note.translation;
      if (note.definitions && note.definitions.length > 0) {
        translationText = note.definitions.map(d => d.meanings.join(', ')).join(' · ');
      }

      return `
        <div class="vocab-card" data-id="${note.id}">
          <div class="vocab-card-top">
            <div class="vocab-card-word">${this._escVocab(note.word)}</div>
            ${phoneticHtml}
          </div>
          ${posHtml ? `<div class="vocab-card-pos-row">${posHtml}</div>` : ''}
          <div class="vocab-card-translation">${this._escVocab(translationText)}</div>
          <div class="vocab-card-meta">
            <span class="vocab-card-date">${dateStr} ${timeStr}</span>
            ${sourceHost ? `<span class="vocab-card-source" title="${this._escVocab(note.sourceUrl)}">${sourceHost}</span>` : ''}
          </div>
          <button class="vocab-card-delete" data-id="${note.id}" title="Xóa">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      `;
    }).join('');

    // Bind delete buttons
    listEl.querySelectorAll('.vocab-card-delete').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        await this._deleteVocabularyNote(id);
      });
    });
  }

  async _deleteVocabularyNote(id) {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'delete-vocabulary-note', id });
      if (response?.success) {
        // Remove card with animation
        const card = document.querySelector(`.vocab-card[data-id="${id}"]`);
        if (card) {
          card.style.transition = 'all 0.3s ease';
          card.style.opacity = '0';
          card.style.transform = 'translateX(30px)';
          card.style.maxHeight = card.offsetHeight + 'px';
          setTimeout(() => {
            card.style.maxHeight = '0';
            card.style.padding = '0';
            card.style.margin = '0';
            card.style.border = 'none';
          }, 150);
          setTimeout(() => card.remove(), 400);
        }
        // Update count
        this._vocabNotes = this._vocabNotes.filter(n => n.id !== id);
        document.getElementById('vocab-count').textContent = this._vocabNotes.length;
        if (this._vocabNotes.length === 0) {
          document.getElementById('vocab-list').style.display = 'none';
          document.getElementById('vocab-empty').style.display = 'flex';
        }
        this._showToast('Đã xóa', 'success');
      }
    } catch (err) {
      this._showToast('Lỗi khi xóa', 'error');
    }
  }

  _filterVocabulary(query) {
    if (!this._vocabNotes) return;
    const q = query.toLowerCase().trim();
    if (!q) {
      this._renderVocabulary(this._vocabNotes);
      return;
    }
    const filtered = this._vocabNotes.filter(n =>
      n.word.toLowerCase().includes(q) || n.translation.toLowerCase().includes(q)
    );
    this._renderVocabulary(filtered);
  }

  async _exportVocabulary() {
    if (!this._vocabNotes || this._vocabNotes.length === 0) {
      this._showToast('Không có từ vựng để export', 'info');
      return;
    }

    const lines = this._vocabNotes.map(n => `${n.word}\t${n.translation}`);
    const text = `Tiodev - TranslatorApp Vocabulary Notes\n${'='.repeat(40)}\n\n` + lines.join('\n');
    
    try {
      await navigator.clipboard.writeText(text);
      this._showToast(`Đã copy ${this._vocabNotes.length} từ`, 'success');
    } catch {
      // Fallback: download as file
      const blob = new Blob([text], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `transifyr-vocab-${new Date().toISOString().slice(0, 10)}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      this._showToast('Đã tải file', 'success');
    }
  }

  async _clearAllVocabulary() {
    if (!this._vocabNotes || this._vocabNotes.length === 0) return;
    
    // Simple confirm via visual feedback
    const clearBtn = document.getElementById('btn-vocab-clear');
    if (clearBtn && !clearBtn.dataset.confirming) {
      clearBtn.dataset.confirming = 'true';
      clearBtn.style.color = 'var(--error)';
      this._showToast('Nhấn lần nữa để xóa tất cả', 'warning');
      setTimeout(() => {
        delete clearBtn.dataset.confirming;
        clearBtn.style.color = '';
      }, 3000);
      return;
    }

    try {
      const response = await chrome.runtime.sendMessage({ type: 'clear-all-vocabulary' });
      if (response?.success) {
        this._vocabNotes = [];
        this._renderVocabulary([]);
        this._showToast('Đã xóa tất cả từ vựng', 'success');
        delete clearBtn?.dataset?.confirming;
        if (clearBtn) clearBtn.style.color = '';
      }
    } catch (err) {
      this._showToast('Lỗi', 'error');
    }
  }

  _escVocab(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}

window.showToast = (msg, type) => {
    const toast = document.createElement('div');
    toast.className = `toast ${type || 'info'} show`;
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 3000);
};

document.addEventListener('DOMContentLoaded', () => { new App().init(); });
