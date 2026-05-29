document.getElementById('btn-open-panel').addEventListener('click', async () => {
  // Open side panel
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    await chrome.sidePanel.open({ tabId: tab.id });
  }
  window.close();
});

// Show capture status
chrome.runtime.sendMessage({ type: 'get-capture-status' }, (response) => {
  if (response?.isCapturing) {
    document.getElementById('status-dot').className = 'dot connected';
    document.getElementById('status-text').textContent = 'Translating...';
  }
});
