/**
 * Settings Manager — Transifyr version
 */

const STORAGE_KEY = 'transifyr_settings_v2'; // New key for the updated version

const DEFAULT_SETTINGS = {
  source_language: 'auto',
  target_language: 'vi',
  audio_source: 'tab',          // 'microphone' | 'tab'
  stt_provider: 'deepgram',     // 'deepgram' | 'soniox' | 'webspeech'
  deepgram_api_key: '',
  soniox_api_key: '',
  ollama_enabled: false,
  ollama_url: 'http://localhost:11434',
  ollama_model: 'llama3',
  overlay_opacity: 0.85,
  font_size: 16,
  max_lines: 5,
  show_original: true,
  translation_type: 'one_way',   // 'one_way' | 'two_way'
  language_a: 'ja',
  language_b: 'vi',
  // TTS
  tts_enabled: false,
  tts_provider: 'webspeech',     // 'webspeech' | 'google' | 'elevenlabs'
  tts_voice_id: '21m00Tcm4TlvDq8ikWAM',
  tts_speed: 1.2,
  elevenlabs_api_key: '',
  google_tts_api_key: '',
  google_tts_voice: 'vi-VN-Chirp3-HD-Aoede',
  google_tts_speed: 1.0,
  webspeech_voice: '',
  webspeech_lang: 'vi-VN',
  webspeech_rate: 1.2,
};

const SENSITIVE_FIELDS = [
  'deepgram_api_key',
  'soniox_api_key',
  'elevenlabs_api_key',
  'google_tts_api_key'
];

class SettingsManager {
  constructor() {
    this.settings = { ...DEFAULT_SETTINGS };
    this._listeners = [];
    this._loaded = false;
  }

  async load() {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEY);
      const saved = result[STORAGE_KEY];
      if (saved) {
        // Decrypt sensitive fields
        for (const field of SENSITIVE_FIELDS) {
          if (saved[field] && window.cryptoUtils) {
            saved[field] = await window.cryptoUtils.decrypt(saved[field]);
          }
        }
        this.settings = { ...DEFAULT_SETTINGS, ...saved };
      } else {
        this.settings = { ...DEFAULT_SETTINGS };
      }
    } catch (err) {
      console.error('[Settings] Load failed:', err);
      this.settings = { ...DEFAULT_SETTINGS };
    }
    this._loaded = true;
    this._notify();
    return this.settings;
  }

  async save(newSettings) {
    try {
      const merged = { ...this.settings, ...newSettings };
      
      // Clone for encryption
      const toSave = { ...merged };
      for (const field of SENSITIVE_FIELDS) {
        if (toSave[field] && window.cryptoUtils) {
          toSave[field] = await window.cryptoUtils.encrypt(toSave[field]);
        }
      }

      await chrome.storage.local.set({ [STORAGE_KEY]: toSave });
      this.settings = merged;
      this._notify();
      return true;
    } catch (err) {
      console.error('[Settings] Save failed:', err);
      throw err;
    }
  }

  get() {
    return { ...this.settings };
  }

  onChange(callback) {
    this._listeners.push(callback);
    return () => {
      this._listeners = this._listeners.filter(l => l !== callback);
    };
  }

  _notify() {
    const settings = this.get();
    this._listeners.forEach(cb => cb(settings));
  }
}

// Listen for storage changes
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) {
    const newVal = changes[STORAGE_KEY].newValue;
    if (newVal) {
      // Decrypt for local instance
      const decrypted = { ...newVal };
      for (const field of SENSITIVE_FIELDS) {
        if (decrypted[field] && window.cryptoUtils) {
          decrypted[field] = await window.cryptoUtils.decrypt(decrypted[field]);
        }
      }
      settingsManager.settings = { ...DEFAULT_SETTINGS, ...decrypted };
      settingsManager._notify();
    }
  }
});

const settingsManager = new SettingsManager();
