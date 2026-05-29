/**
 * Offscreen Document — Web Speech API + Google Translate
 * Runs in a hidden DOM context, handles:
 * - Speech recognition via Web Speech API (free, built-in Chrome)
 * - Translation via Google Translate API (free)
 * - Forwarding results to side panel via chrome.runtime.sendMessage
 */

// ─── Config ───────────────────────────────────────────
const MAX_RESTART_ATTEMPTS = 5;
const RESTART_DELAY_MS = 1000;

// ─── Language code mapping: our codes → BCP-47 for Web Speech API ───
const LANG_TO_BCP47 = {
  'auto': '',  // Let browser auto-detect
  'en': 'en-US',
  'ja': 'ja-JP',
  'ko': 'ko-KR',
  'zh': 'zh-CN',
  'vi': 'vi-VN',
  'fr': 'fr-FR',
  'de': 'de-DE',
  'es': 'es-ES',
  'th': 'th-TH',
  'id': 'id-ID',
};

// ─── State ────────────────────────────────────────────
let recognition = null;
let isCapturing = false;
let intentionalStop = false;
let restartAttempts = 0;
let currentConfig = null;

// ─── Message Handler ──────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'offscreen-start-capture':
      startCapture(message).then(() => {
        sendResponse({ success: true });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true;

    case 'offscreen-start-tab-capture':
      startTabCapture(message).then(() => {
        sendResponse({ success: true });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true;

    case 'offscreen-stop-capture':
      stopCapture();
      sendResponse({ success: true });
      return false;
  }
});

// ─── Start Capture ────────────────────────────────────

async function startCapture(message) {
  const { sttConfig } = message;
  currentConfig = sttConfig;

  // Stop any existing capture
  stopCapture();

  intentionalStop = false;
  restartAttempts = 0;

  // Initialize Web Speech API
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    throw new Error('Web Speech API is not supported in this browser.');
  }

  recognition = new SpeechRecognition();

  // Configure
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  // Set language
  const sourceLang = sttConfig.sourceLanguage || 'auto';
  if (sourceLang !== 'auto') {
    recognition.lang = LANG_TO_BCP47[sourceLang] || sourceLang;
  }
  // If 'auto', don't set lang — browser will use default

  // ─── Event Handlers ──────────────────────────────

  recognition.onstart = () => {
    console.log('[Offscreen] SpeechRecognition started');
    isCapturing = true;
    sendToUI('stt-status', { status: 'connected' });
  };

  recognition.onerror = (event) => {
    console.error('[Offscreen] SpeechRecognition error:', event.error);

    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      sendToUI('stt-error', { error: 'Microphone access denied. Please allow microphone permission.' });
      sendToUI('stt-status', { status: 'error' });
      return;
    }

    if (event.error === 'no-speech') {
      // Normal — just means silence, don't show error
      return;
    }

    if (event.error === 'network') {
      sendToUI('stt-error', { error: 'Network error. Check your internet connection.' });
      sendToUI('stt-status', { status: 'error' });
      return;
    }

    if (event.error === 'aborted') {
      // Usually happens on intentional stop
      return;
    }

    sendToUI('stt-error', { error: `Speech recognition error: ${event.error}` });
  };

  recognition.onend = () => {
    console.log('[Offscreen] SpeechRecognition ended');
    isCapturing = false;

    if (intentionalStop) {
      sendToUI('stt-status', { status: 'disconnected' });
      return;
    }

    // Auto-restart (Web Speech API stops after a while)
    if (restartAttempts < MAX_RESTART_ATTEMPTS) {
      restartAttempts++;
      console.log(`[Offscreen] Auto-restarting... (${restartAttempts}/${MAX_RESTART_ATTEMPTS})`);
      sendToUI('stt-status', { status: 'connecting' });
      setTimeout(() => {
        if (!intentionalStop && recognition) {
          try {
            recognition.start();
            restartAttempts = 0; // Reset on successful start
          } catch (e) {
            console.error('[Offscreen] Restart failed:', e);
            sendToUI('stt-status', { status: 'error' });
            sendToUI('stt-error', { error: 'Failed to restart speech recognition.' });
          }
        }
      }, RESTART_DELAY_MS);
    } else {
      sendToUI('stt-status', { status: 'error' });
      sendToUI('stt-error', { error: 'Speech recognition stopped after too many restarts. Click Start again.' });
    }
  };

  recognition.onresult = async (event) => {
    // Reset restart counter on successful results
    restartAttempts = 0;

    let interimTranscript = '';
    let finalTranscript = '';

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result[0].transcript;

      if (result.isFinal) {
        finalTranscript += transcript;

        // Send confidence
        if (result[0].confidence) {
          sendToUI('stt-confidence', { confidence: result[0].confidence });
        }
      } else {
        interimTranscript += transcript;
      }
    }

    // Send interim (provisional) text
    if (interimTranscript) {
      sendToUI('stt-provisional', { text: interimTranscript, speaker: null, language: getDetectedLanguage() });
    }

    // Process final transcript
    if (finalTranscript.trim()) {
      const detectedLang = getDetectedLanguage();

      // Send original text
      sendToUI('stt-original', { text: finalTranscript, speaker: null, language: detectedLang });
    }
  };

  // Start recognition
  sendToUI('stt-status', { status: 'connecting' });
  try {
    recognition.start();
  } catch (err) {
    throw new Error(`Failed to start speech recognition: ${err.message}`);
  }
}

// ─── Tab Capture (Deepgram / Soniox) ──────────────────

let tabAudioElement = null;

async function startTabCapture(message) {
  const { streamId, provider, sttConfig } = message;
  currentConfig = sttConfig;
  
  stopCapture();
  isCapturing = true;
  
  sendToUI('stt-status', { status: 'connecting' });

  // Get stream using the ID from background script
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false
  });

  // Play the stream back so the user can hear the tab
  if (!tabAudioElement) {
    tabAudioElement = document.createElement('audio');
    tabAudioElement.autoplay = true;
    document.body.appendChild(tabAudioElement);
  }
  tabAudioElement.srcObject = stream;
  
  // Set up common STT handlers
  const handleTranscript = (text, isFinal, speakerId = null) => {
    if (isFinal) {
      sendToUI('stt-original', { text, speaker: speakerId, language: currentConfig.sourceLanguage });
    } else {
      sendToUI('stt-provisional', { text, speaker: speakerId, language: currentConfig.sourceLanguage });
    }
  };
  
  const handleError = (err) => {
    sendToUI('stt-error', { error: err });
    sendToUI('stt-status', { status: 'error' });
  };
  
  const handleStatus = (status) => {
    sendToUI('stt-status', { status });
  };

  // Start selected provider
  if (provider === 'deepgram') {
    deepgramSTT.onTranscript = handleTranscript;
    deepgramSTT.onError = handleError;
    deepgramSTT.onStatus = handleStatus;
    await deepgramSTT.connect(sttConfig, stream);
  } else if (provider === 'soniox') {
    sonioxSTT.onTranscript = handleTranscript;
    sonioxSTT.onError = handleError;
    sonioxSTT.onStatus = handleStatus;
    await sonioxSTT.connect(sttConfig, stream);
  }
}

// ─── Helpers ──────────────────────────────────────────

function getDetectedLanguage() {
  if (!currentConfig) return null;
  const src = currentConfig.sourceLanguage;
  if (src && src !== 'auto') return src;
  // Web Speech API doesn't expose detected language easily
  return null;
}

// ─── Stop ─────────────────────────────────────────────

function stopCapture() {
  intentionalStop = true;
  isCapturing = false;

  if (recognition) {
    try {
      recognition.stop();
    } catch (e) {}
    recognition = null;
  }

  // Stop Tab Capture providers if running
  if (typeof deepgramSTT !== 'undefined' && deepgramSTT.ws) {
    deepgramSTT.disconnect();
  }
  if (typeof sonioxSTT !== 'undefined' && sonioxSTT.ws) {
    sonioxSTT.disconnect();
  }

  // Stop audio playback
  if (tabAudioElement && tabAudioElement.srcObject) {
    tabAudioElement.srcObject.getTracks().forEach(t => t.stop());
    tabAudioElement.srcObject = null;
  }

  sendToUI('stt-status', { status: 'disconnected' });
}

// ─── Utility ──────────────────────────────────────────

function sendToUI(type, data) {
  chrome.runtime.sendMessage({ type, ...data }).catch(() => {
    // UI may not be listening
  });
}
