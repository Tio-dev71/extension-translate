/**
 * Encryption utility using AES-256-GCM
 */

class CryptoUtils {
  constructor() {
    this.algo = { name: 'AES-GCM', length: 256 };
    this.salt = 'transifyr-salt-v1'; // Simple salt for PBKDF2
  }

  async _getEncryptionKey() {
    // In a real extension, we might use a user-provided password.
    // For now, we'll derive a key from a fixed "device" secret or use chrome.instanceID if available.
    // To keep it simple but functional, we'll use a hardcoded seed combined with a local storage random secret.
    let seed = await this._getOrCreateSeed();
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(seed),
      'PBKDF2',
      false,
      ['deriveKey']
    );

    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: enc.encode(this.salt),
        iterations: 100000,
        hash: 'SHA-256'
      },
      keyMaterial,
      this.algo,
      false,
      ['encrypt', 'decrypt']
    );
  }

  async _getOrCreateSeed() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['crypto_seed'], (result) => {
        if (result.crypto_seed) {
          resolve(result.crypto_seed);
        } else {
          const newSeed = Array.from(crypto.getRandomValues(new Uint8Array(32)))
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
          chrome.storage.local.set({ crypto_seed: newSeed }, () => resolve(newSeed));
        }
      });
    });
  }

  async encrypt(text) {
    if (!text) return '';
    try {
      const key = await this._getEncryptionKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const enc = new TextEncoder();
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        enc.encode(text)
      );

      // Return IV + Encrypted Data as Base64
      const combined = new Uint8Array(iv.length + encrypted.byteLength);
      combined.set(iv);
      combined.set(new Uint8Array(encrypted), iv.length);

      return btoa(String.fromCharCode(...combined));
    } catch (e) {
      console.error('Encryption failed:', e);
      return text;
    }
  }

  async decrypt(base64) {
    if (!base64 || !base64.includes('=')) return base64; // Simple heuristic to avoid decrypting non-base64
    try {
      const key = await this._getEncryptionKey();
      const combined = new Uint8Array(atob(base64).split('').map(c => c.charCodeAt(0)));
      const iv = combined.slice(0, 12);
      const data = combined.slice(12);

      const decrypted = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        data
      );

      return new TextDecoder().decode(decrypted);
    } catch (e) {
      // If decryption fails, it might not be encrypted
      return base64;
    }
  }
}

const cryptoUtils = new CryptoUtils();
window.cryptoUtils = cryptoUtils;
