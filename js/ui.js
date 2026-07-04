/**
 * Transcript UI — Transifyr Premium version
 */

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (key) {
            el.innerHTML = chrome.i18n.getMessage(key) || el.innerHTML;
        }
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        const key = el.getAttribute('data-i18n-placeholder');
        if (key) {
            el.setAttribute('placeholder', chrome.i18n.getMessage(key) || el.getAttribute('placeholder'));
        }
    });
});

class TranscriptUI {
    constructor(container) {
        this.container = container;
        this.contentEl = null;
        this.maxChars = 2000;
        this.fontSize = 16;
        this.viewMode = 'single';
        this.segments = [];
        this.sessionLog = [];
        this.provisionalText = '';
        this.provisionalSpeaker = null;
        this.provisionalLanguage = null;
        this.currentSpeaker = null;
        this.currentLanguage = null;
        this.lastConfidence = null;
    }

    configure({ maxLines, showOriginal, fontSize, fontColor, viewMode }) {
        if (maxLines !== undefined) this.maxChars = maxLines * 200;
        if (fontSize !== undefined) {
            this.fontSize = fontSize;
            this.container.style.setProperty('--transcript-font-size', `${fontSize}px`);
        }
        if (fontColor !== undefined) {
            this.fontColor = fontColor;
            this.container.style.setProperty('--transcript-font-color', fontColor);
        }
        if (viewMode !== undefined) {
            this.viewMode = viewMode;
            this.container.classList.toggle('dual-view', viewMode === 'dual');
            this._render();
        }
    }

    addOriginal(text, speaker, language) {
        this._removeListening();
        const seg = {
            original: text, translation: null, status: 'original',
            speaker: speaker || null, language: language || null,
            confidence: this.lastConfidence, createdAt: Date.now(),
        };
        this.segments.push(seg);
        this.sessionLog.push({ ...seg });
        if (speaker) this.currentSpeaker = speaker;
        if (language) this.currentLanguage = language;
        this._cleanupStaleOriginals();
        this._render();
    }

    addTranslation(text) {
        const seg = this.segments.find(s => s.status === 'original');
        if (seg) {
            seg.translation = text;
            seg.status = 'translated';
            const logSeg = this.sessionLog.find(s => s.status === 'original' && s.createdAt === seg.createdAt);
            if (logSeg) { logSeg.translation = text; logSeg.status = 'translated'; }
        } else {
            const newSeg = { original: '', translation: text, status: 'translated', speaker: null, createdAt: Date.now() };
            this.segments.push(newSeg);
            this.sessionLog.push({ ...newSeg });
        }
        this._render();
    }

    setProvisional(text, speaker, language) {
        this._removeListening();
        this.provisionalText = text;
        this.provisionalSpeaker = speaker || null;
        this.provisionalLanguage = language || null;
        this._render();
    }

    clearProvisional() {
        this.provisionalText = '';
        this.provisionalSpeaker = null;
        this.provisionalLanguage = null;
        this._render();
    }

    setInterviewSuggestions(suggestions) {
        const panel = document.getElementById('interview-panel');
        const body = document.getElementById('interview-suggestions');
        if (!panel || !body) return;

        if (!suggestions || suggestions.length === 0) {
            panel.style.display = 'none';
            return;
        }

        panel.style.display = 'flex';
        body.innerHTML = suggestions.map(s => `<div class="suggestion-item">${this._esc(s)}</div>`).join('');
        
        // Add click handler to copy suggestion
        body.querySelectorAll('.suggestion-item').forEach(item => {
            item.onclick = () => {
                navigator.clipboard.writeText(item.textContent);
                if (window.showToast) window.showToast('Copied to clipboard');
            };
        });
    }

    showPlaceholder() {
        this.container.innerHTML = `
            <div id="transcript-content">
                <div class="transcript-placeholder">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3">
                        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
                        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
                        <line x1="12" y1="19" x2="12" y2="23"/>
                        <line x1="8" y1="23" x2="16" y2="23"/>
                    </svg>
                    <p style="font-weight: 500; letter-spacing: 0.5px;">${chrome.i18n.getMessage('placeholderReady') || 'Ready to Translate'}</p>
                    <p style="font-size: 11px; opacity: 0.5; margin-top: -8px;">${chrome.i18n.getMessage('placeholderStart') || 'Select source and press Start'}</p>
                </div>
            </div>
        `;
        this.segments = [];
        this.sessionLog = [];
        this.provisionalText = '';
        this.provisionalSpeaker = null;
        this.provisionalLanguage = null;
        this.currentSpeaker = null;
        this.currentLanguage = null;
        this.lastConfidence = null;
        this.contentEl = this.container.querySelector('#transcript-content');
    }

    showListening() {
        this._removeListening();
        this._ensureContent();
        const placeholder = this.contentEl.querySelector('.transcript-placeholder');
        if (placeholder) placeholder.style.display = 'none';

        const indicator = document.createElement('div');
        indicator.className = 'listening-indicator';
        indicator.innerHTML = `
            <div class="listening-waves">
                <span></span><span></span><span></span><span></span><span></span>
            </div>
            <p>${chrome.i18n.getMessage('statusListening') || 'Capturing Audio...'}</p>
        `;
        this.contentEl.appendChild(indicator);
    }

    _ensureContent() {
        if (!this.contentEl) {
            this.showPlaceholder();
        }
    }

    _removeListening() {
        const indicator = this.container.querySelector('.listening-indicator');
        if (indicator) indicator.remove();
    }

    hideListening() {
        this._removeListening();
        if (this.segments.length === 0 && !this.provisionalText) {
            const placeholder = this.contentEl?.querySelector('.transcript-placeholder');
            if (placeholder) placeholder.style.display = 'flex';
        }
    }

    _render() {
        this._ensureContent();
        this._trimSegments();
        
        let html = '';
        let lastRenderedSpeaker = null;

        for (const seg of this.segments) {
            let speakerHtml = '';
            let speakerClass = '';
            
            if (seg.speaker) {
                speakerClass = `speaker-${seg.speaker}`;
            }

            if (seg.speaker && seg.speaker !== lastRenderedSpeaker) {
                const langText = seg.language ? `<span class="lang-badge">${this._langEmoji(seg.language)}</span>` : '';
                speakerHtml = `<div class="speaker-label ${speakerClass}">Speaker ${seg.speaker} ${langText}</div>`;
                lastRenderedSpeaker = seg.speaker;
            }

            if (seg.status === 'translated' && seg.translation) {
                html += `
                    <div class="seg-block ${speakerClass}">
                        ${speakerHtml}
                        ${seg.original ? `<div class="seg-original">${this._esc(seg.original)}</div>` : ''}
                        <div class="seg-translated">${this._esc(seg.translation)}</div>
                    </div>
                `;
            } else if (seg.status === 'original' && seg.original) {
                html += `
                    <div class="seg-block ${speakerClass}">
                        ${speakerHtml}
                        <div class="seg-original">${this._esc(seg.original)}</div>
                        <div class="seg-translated" style="opacity: 0.3">...</div>
                    </div>
                `;
            }
        }

        if (this.provisionalText) {
            html += `
                <div class="seg-block" style="border-left-style: dashed; opacity: 0.6">
                    <div class="seg-translated">${this._esc(this.provisionalText)}</div>
                </div>
            `;
        }

        const placeholder = this.contentEl.querySelector('.transcript-placeholder');
        if (placeholder && (this.segments.length > 0 || this.provisionalText)) {
            placeholder.style.display = 'none';
        }

        // Render to a flow container inside contentEl to avoid flickering placeholder
        let flow = this.contentEl.querySelector('.transcript-flow');
        if (!flow) {
            flow = document.createElement('div');
            flow.className = 'transcript-flow';
            this.contentEl.appendChild(flow);
        }
        flow.innerHTML = html;

        this._smartScroll(this.container);
    }

    _smartScroll(el) {
        if ((el.scrollHeight - el.scrollTop - el.clientHeight) < 150) {
            el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        }
    }

    _trimSegments() {
        let totalLen = 0;
        for (const seg of this.segments) totalLen += (seg.translation || seg.original || '').length;
        while (totalLen > this.maxChars && this.segments.length > 5) {
            totalLen -= (this.segments.shift().translation || '').length;
        }
    }

    _cleanupStaleOriginals() {
        const now = Date.now();
        this.segments = this.segments.filter(seg => !(seg.status === 'original' && (now - seg.createdAt) > 15000));
    }

    _esc(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    _langEmoji(langCode) {
        const flags = {
            'en': '🇬🇧', 'ja': '🇯🇵', 'ko': '🇰🇷', 'zh': '🇨🇳',
            'vi': '🇻🇳', 'fr': '🇫🇷', 'de': '🇩🇪', 'es': '🇪🇸',
            'th': '🇹🇭', 'id': '🇮🇩', 'pt': '🇵🇹', 'ru': '🇷🇺',
        };
        return `${flags[langCode] || '🌐'} ${langCode.toUpperCase()}`;
    }
}
