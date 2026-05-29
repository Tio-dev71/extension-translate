/**
 * Background Service Worker — Transifyr Chrome Extension
 */

// ─── Side Panel Setup ─────────────────────────────────
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

// ─── Action Click → Open Side Panel ───────────────────
chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ tabId: tab.id });
});

// ─── Message Router ───────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'open-side-panel':
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) {
          chrome.sidePanel.open({ tabId: tabs[0].id });
        }
      });
      sendResponse({ success: true });
      return false;

    case 'translate-text-request':
      handleExternalTranslation(message.text)
        .then(translated => sendResponse({ translatedText: translated }))
        .catch(err => sendResponse({ error: err.message }));
      return true; // Keep channel open for async

    case 'dictionary-lookup':
      handleDictionaryLookup(message.word)
        .then(result => sendResponse(result))
        .catch(err => sendResponse({ error: err.message }));
      return true;

    case 'save-vocabulary':
      handleSaveVocabulary(message)
        .then(result => sendResponse(result))
        .catch(err => sendResponse({ error: err.message }));
      return true;

    case 'get-vocabulary-notes':
      handleGetVocabularyNotes()
        .then(notes => sendResponse({ notes }))
        .catch(err => sendResponse({ error: err.message }));
      return true;

    case 'delete-vocabulary-note':
      handleDeleteVocabularyNote(message.id)
        .then(result => sendResponse(result))
        .catch(err => sendResponse({ error: err.message }));
      return true;

    case 'clear-all-vocabulary':
      handleClearAllVocabulary()
        .then(result => sendResponse(result))
        .catch(err => sendResponse({ error: err.message }));
      return true;

    case 'get-tab-stream-id':
      chrome.tabCapture.getMediaStreamId({ targetTabId: message.tabId }, (streamId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ streamId });
        }
      });
      return true; // Keep channel open for async callback

    case 'trigger-screenshot-capture':
      handleScreenshotCapture(sender.tab.id);
      return false;
  }
});

// ─── Translation Handler ───────────────────────────────

async function handleExternalTranslation(text) {
  if (!text) return '';
  
  // Try to get target language from storage
  const settings = await chrome.storage.local.get(['targetLanguage']);
  const targetLang = settings.targetLanguage || 'vi';

  const params = new URLSearchParams({
    client: 'gtx',
    sl: 'auto',
    tl: targetLang,
    dt: 't',
    q: text,
  });

  const response = await fetch(`https://translate.googleapis.com/translate_a/single?${params.toString()}`);
  if (!response.ok) throw new Error('Translation failed');

  const data = await response.json();
  if (data && data[0]) {
    let translated = '';
    for (const segment of data[0]) {
      if (segment[0]) translated += segment[0];
    }
    return translated;
  }
  return text;
}

// ─── Dictionary Lookup Handler ─────────────────────────

async function handleDictionaryLookup(word) {
  if (!word) return { error: 'No word provided' };

  // Get target language from settings (key must match STORAGE_KEY in settings.js)
  const settings = await chrome.storage.local.get(['transifyr_settings_v2']);
  const savedSettings = settings.transifyr_settings_v2 || {};
  const targetLang = savedSettings.target_language || 'vi';

  // Request multiple data types:
  // t = translation, rm = romanization/phonetic, bd = dictionary (word types + definitions)
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', 'en');
  url.searchParams.set('tl', targetLang);
  url.searchParams.append('dt', 't');   // translation
  url.searchParams.append('dt', 'rm');  // romanization / phonetic
  url.searchParams.append('dt', 'bd');  // dictionary definitions
  url.searchParams.set('dj', '1');      // return JSON format
  url.searchParams.set('q', word);

  try {
    const response = await fetch(url.toString());
    if (!response.ok) throw new Error('Translation failed');

    const data = await response.json();
    
    // Extract translation
    let translation = '';
    if (data.sentences) {
      for (const s of data.sentences) {
        if (s.trans) translation += s.trans;
      }
    }

    // Extract phonetic / romanization
    let phonetic = '';
    if (data.sentences) {
      for (const s of data.sentences) {
        if (s.src_translit) { phonetic = s.src_translit; break; }
        if (s.translit) { phonetic = s.translit; break; }
      }
    }

    // Extract dictionary definitions with word types (part of speech)
    let definitions = []; // Array of { pos: 'noun', meanings: ['nghĩa 1', 'nghĩa 2'] }
    if (data.dict) {
      for (const entry of data.dict) {
        const pos = entry.pos || '';
        const meanings = (entry.terms || []).slice(0, 4); // Limit to 4 meanings per type
        if (pos && meanings.length > 0) {
          definitions.push({ pos, meanings });
        }
      }
    }

    return { word, translation, phonetic, definitions };
  } catch (err) {
    return { error: err.message };
  }
}

// ─── Vocabulary Storage Handlers ───────────────────────

async function handleSaveVocabulary({ word, translation, phonetic, definitions, context, sourceUrl }) {
  try {
    const result = await chrome.storage.local.get(['vocabulary_notes']);
    const notes = result.vocabulary_notes || [];

    // Check if word already exists (case-insensitive)
    const exists = notes.some(n => n.word.toLowerCase() === word.toLowerCase());
    if (exists) {
      return { success: true, message: 'Already saved' };
    }

    const newNote = {
      id: Date.now().toString(36) + Math.random().toString(36).substr(2, 5),
      word: word,
      translation: translation,
      phonetic: phonetic || '',
      definitions: definitions || [],
      context: context || '',
      sourceUrl: sourceUrl || '',
      savedAt: Date.now()
    };

    notes.unshift(newNote); // Add to beginning

    await chrome.storage.local.set({ vocabulary_notes: notes });

    // Notify sidepanel about new vocabulary
    chrome.runtime.sendMessage({ 
      type: 'vocabulary-updated', 
      note: newNote,
      totalCount: notes.length
    }).catch(() => {}); // Ignore if sidepanel not open

    return { success: true, note: newNote };
  } catch (err) {
    return { error: err.message };
  }
}

async function handleGetVocabularyNotes() {
  const result = await chrome.storage.local.get(['vocabulary_notes']);
  return result.vocabulary_notes || [];
}

async function handleDeleteVocabularyNote(id) {
  try {
    const result = await chrome.storage.local.get(['vocabulary_notes']);
    let notes = result.vocabulary_notes || [];
    notes = notes.filter(n => n.id !== id);
    await chrome.storage.local.set({ vocabulary_notes: notes });
    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
}

async function handleClearAllVocabulary() {
  try {
    await chrome.storage.local.set({ vocabulary_notes: [] });
    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
}

// ─── Screenshot Handler ────────────────────────────────

function handleScreenshotCapture(tabId) {
  chrome.desktopCapture.chooseDesktopMedia(['screen', 'window', 'tab'], (streamId) => {
    if (!streamId) return;
    
    // Send back to content script or handle in background
    // For now, we'll just log it. Real OCR will be implemented in ocr.js
    console.log('[BG] Screenshot stream ID:', streamId);
  });
}
