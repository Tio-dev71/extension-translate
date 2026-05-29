/**
 * Transifyr Content Script
 * Handles keyboard shortcuts (Ctrl+T, F2, F3), UI overlays, and dictionary lookup.
 */

console.log('[Transifyr] Content script loaded');

// ─── Keyboard Listener ────────────────────────────────

window.addEventListener('keydown', (event) => {
  // Ctrl + T: Translate & Replace
  if (event.ctrlKey && event.key.toLowerCase() === 't') {
    event.preventDefault();
    handleTranslateAndReplace();
  }

  // F2: Quick Translate
  if (event.key === 'F2') {
    event.preventDefault();
    handleQuickTranslate();
  }

  // F3: Screen Capture (Sends message to background)
  if (event.key === 'F3') {
    event.preventDefault();
    chrome.runtime.sendMessage({ type: 'trigger-screenshot-capture' });
  }

  // Escape: Close dictionary popup
  if (event.key === 'Escape') {
    closeDictPopup();
  }
});

// ─── Feature Handlers ─────────────────────────────────

async function handleTranslateAndReplace() {
  const activeElement = document.activeElement;
  const isInput = activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA' || activeElement.isContentEditable;
  
  if (!isInput) return;

  const text = activeElement.isContentEditable ? activeElement.innerText : activeElement.value;
  if (!text.trim()) return;

  console.log('[Transifyr] Translating and replacing text...');

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'translate-text-request',
      text: text
    });

    if (response && response.translatedText) {
      if (activeElement.isContentEditable) {
        activeElement.innerText = response.translatedText;
      } else {
        activeElement.value = response.translatedText;
      }
    }
  } catch (err) {
    console.error('[Transifyr] Translate & Replace failed:', err);
  }
}

async function handleQuickTranslate() {
  const selection = window.getSelection().toString().trim();
  if (!selection) return;

  console.log('[Transifyr] Quick translating selection...');
  
  // Show a simple loading indicator or just send the request
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'translate-text-request',
      text: selection
    });

    if (response && response.translatedText) {
      showPopup(response.translatedText);
    }
  } catch (err) {
    console.error('[Transifyr] Quick Translate failed:', err);
  }
}

// ─── Dictionary Lookup (Text Selection) ───────────────

let dictPopupTimeout = null;
let lastSelectedText = '';

document.addEventListener('mouseup', (e) => {
  // Don't trigger on clicks inside the popup itself
  const popup = document.getElementById('transifyr-dict-popup');
  if (popup && popup.contains(e.target)) return;

  // Small delay to ensure selection is complete
  clearTimeout(dictPopupTimeout);
  dictPopupTimeout = setTimeout(() => {
    handleDictLookup(e);
  }, 250);
});

// Close popup when clicking elsewhere
document.addEventListener('mousedown', (e) => {
  const popup = document.getElementById('transifyr-dict-popup');
  if (popup && !popup.contains(e.target)) {
    // Prevent immediate closure by stray events right after rendering
    if (popup.dataset.createdAt && Date.now() - parseInt(popup.dataset.createdAt) < 500) return;
    closeDictPopup();
  }
});

async function handleDictLookup(mouseEvent) {
  const selection = window.getSelection();
  const text = selection.toString().trim();

  // Validate: must be 1-5 words, non-empty
  if (!text) return;
  
  const wordCount = text.split(/\s+/).length;
  if (wordCount > 5 || text.length > 60) return;
  
  // Skip if text is just numbers/symbols
  if (!/[a-zA-ZÀ-ÿ]/.test(text)) return;

  lastSelectedText = text;

  // Get position from selection range
  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();

  // Show popup with loading state
  showDictPopup(text, null, rect, true);

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'dictionary-lookup',
      word: text
    });

    if (response && response.translation) {
      showDictPopup(text, response, rect, false);
    } else {
      showDictPopup(text, { translation: 'Không tìm thấy kết quả.' }, rect, false);
    }
  } catch (err) {
    console.error('[Transifyr] Dictionary lookup failed:', err);
    showDictPopup(text, { translation: 'Lỗi tra từ: ' + err.message }, rect, false);
  }
}

function showDictPopup(word, responseData, selectionRect, isLoading) {
  try {
    closeDictPopup(true); // Remove existing without animation

    const popup = document.createElement('div');
    popup.id = 'transifyr-dict-popup';
    popup.dataset.createdAt = Date.now().toString();

    // Calculate position (fixed to viewport)
    const margin = 10;
  let top = selectionRect.bottom + margin;
  let left = selectionRect.left;

  // Check if popup would go off-screen bottom
  const viewportHeight = window.innerHeight;
  const popupEstimatedHeight = 200;
  if (selectionRect.bottom + popupEstimatedHeight + margin > viewportHeight) {
    top = selectionRect.top - popupEstimatedHeight - margin;
    popup.classList.add('arrow-bottom');
  }

  // Keep within viewport horizontally
  const viewportWidth = window.innerWidth;
  if (left + 340 > viewportWidth) {
    left = viewportWidth - 360;
  }
  if (left < 10) left = 10;

  popup.style.setProperty('position', 'fixed', 'important');
  popup.style.setProperty('top', `${top}px`, 'important');
  popup.style.setProperty('left', `${left}px`, 'important');
  popup.style.setProperty('z-index', '2147483647', 'important');
  popup.style.setProperty('display', 'block', 'important');
  popup.style.setProperty('width', '340px', 'important');
  popup.style.setProperty('background', '#0c0e14', 'important');
  popup.style.setProperty('color', '#ffffff', 'important');
  popup.style.setProperty('border-radius', '12px', 'important');
  popup.style.setProperty('box-shadow', '0 20px 40px rgba(0,0,0,0.6)', 'important');
  popup.style.setProperty('font-family', 'sans-serif', 'important');
  popup.style.setProperty('font-size', '14px', 'important');
  popup.style.setProperty('line-height', '1.5', 'important');
  popup.style.setProperty('padding', '12px', 'important');
  popup.style.setProperty('visibility', 'visible', 'important');
  popup.style.setProperty('opacity', '1', 'important');
  popup.style.setProperty('pointer-events', 'auto', 'important');

  if (isLoading) {
    popup.innerHTML = `
      <div class="transifyr-dict-header">
        <div class="transifyr-dict-word-info">
          <span class="transifyr-dict-word">${escapeHtml(word)}</span>
        </div>
        <button class="transifyr-dict-close" title="Close">✕</button>
      </div>
      <div class="transifyr-dict-body">
        <div class="transifyr-dict-loading">
          <div class="transifyr-dict-loading-dots">
            <span></span><span></span><span></span>
          </div>
          <span class="transifyr-dict-loading-text">Đang tra...</span>
        </div>
      </div>
    `;
  } else {
    const translation = responseData.translation || '';
    const phonetic = responseData.phonetic || '';
    const definitions = responseData.definitions || [];
    
    // Build phonetic line
    const phoneticHtml = phonetic 
      ? `<span class="transifyr-dict-phonetic">/${escapeHtml(phonetic)}/</span>` 
      : '';

    // Build definitions by word type
    let bodyHtml = '';
    if (definitions && definitions.length > 0) {
      bodyHtml = `<div class="transifyr-dict-definitions">`;
      for (const def of definitions) {
        bodyHtml += `
          <div class="transifyr-dict-def-group">
            <span class="transifyr-dict-def-pos">${escapeHtml(def.pos)}</span>
            <span class="transifyr-dict-translation">${escapeHtml(def.meanings.join(', '))}</span>
          </div>
        `;
      }
      bodyHtml += `</div>`;
    } else {
      bodyHtml = `<div class="transifyr-dict-translation">${escapeHtml(translation)}</div>`;
    }

    popup.innerHTML = `
      <div class="transifyr-dict-header">
        <div class="transifyr-dict-word-info">
          <span class="transifyr-dict-word">${escapeHtml(word)}</span>
          ${phoneticHtml}
        </div>
        <button class="transifyr-dict-close" title="Close">✕</button>
      </div>
      <div class="transifyr-dict-body">
        ${bodyHtml}
      </div>
      <div class="transifyr-dict-footer">
        <span class="transifyr-dict-brand">Tiodev - TranslatorApp</span>
        <button class="transifyr-dict-save-btn" title="Lưu từ vựng">
          📌 Lưu lại
        </button>
      </div>
    `;

    // Store response data for save
    popup._dictData = responseData;
  }

  // Append to documentElement (html) instead of body to bypass body CSS restrictions
  document.documentElement.appendChild(popup);

  // Bind close button
  const closeBtn = popup.querySelector('.transifyr-dict-close');
  if (closeBtn) closeBtn.addEventListener('click', () => closeDictPopup());

  // Bind save button
  const saveBtn = popup.querySelector('.transifyr-dict-save-btn');
  if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        const data = popup._dictData || {};
        handleSaveVocabulary(word, data.translation || '', data.phonetic || '', data.definitions || [], saveBtn);
      });
    }
  } catch (err) {
    console.error('[Transifyr] showDictPopup error:', err);
    // Ultimate fallback if parsing fails
    if (!document.getElementById('transifyr-dict-popup')) {
      const fallback = document.createElement('div');
      fallback.id = 'transifyr-dict-popup';
      fallback.style.cssText = 'position:fixed;top:100px;left:100px;z-index:2147483647;background:black;color:white;padding:15px;border-radius:10px;font-family:sans-serif;width:300px;';
      fallback.innerHTML = `Lỗi hiển thị từ vựng: ${escapeHtml(err.message)}`;
      document.documentElement.appendChild(fallback);
      setTimeout(() => { if (fallback) fallback.remove(); }, 3000);
    }
  }
}

function closeDictPopup(immediate) {
  const popup = document.getElementById('transifyr-dict-popup');
  if (!popup) return;

  if (immediate) {
    popup.remove();
  } else {
    popup.classList.add('hiding');
    setTimeout(() => popup.remove(), 150);
  }
  lastSelectedText = '';
}

async function handleSaveVocabulary(word, translation, phonetic, definitions, btnEl) {
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'save-vocabulary',
      word: word,
      translation: translation,
      phonetic: phonetic,
      definitions: definitions,
      context: window.getSelection().toString().trim(),
      sourceUrl: window.location.href
    });

    if (response && response.success) {
      btnEl.innerHTML = '✓ Đã lưu';
      btnEl.classList.add('saved');
    }
  } catch (err) {
    console.error('[Transifyr] Save vocabulary failed:', err);
  }
}

// ─── UI Helpers ───────────────────────────────────────

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function showPopup(text) {
  // Remove existing popup if any
  const existing = document.getElementById('transifyr-quick-popup');
  if (existing) existing.remove();

  const popup = document.createElement('div');
  popup.id = 'transifyr-quick-popup';
  popup.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    z-index: 2147483647;
    background: rgba(15, 15, 20, 0.95);
    backdrop-filter: blur(10px);
    color: white;
    padding: 16px;
    border-radius: 12px;
    box-shadow: 0 10px 30px rgba(0,0,0,0.5);
    border: 1px solid rgba(255,255,255,0.1);
    max-width: 350px;
    font-family: 'Inter', sans-serif;
    animation: transifyr-slide-in 0.3s ease-out;
  `;

  popup.innerHTML = `
    <div style="font-size: 11px; color: rgba(255,255,255,0.5); margin-bottom: 8px; text-transform: uppercase; letter-spacing: 1px;">Translation</div>
    <div style="font-size: 14px; line-height: 1.5;">${text}</div>
    <button id="transifyr-popup-close" style="position: absolute; top: 8px; right: 8px; background: none; border: none; color: white; opacity: 0.5; cursor: pointer;">✕</button>
  `;

  document.body.appendChild(popup);

  // Add animation styles if not present
  if (!document.getElementById('transifyr-styles')) {
    const style = document.createElement('style');
    style.id = 'transifyr-styles';
    style.innerHTML = `
      @keyframes transifyr-slide-in {
        from { transform: translateX(50px); opacity: 0; }
        to { transform: translateX(0); opacity: 1; }
      }
    `;
    document.head.appendChild(style);
  }

  document.getElementById('transifyr-popup-close').onclick = () => popup.remove();
  
  // Auto-hide after 10 seconds
  setTimeout(() => {
    if (popup.parentElement) popup.remove();
  }, 10000);
}
