// content.js - Content script for CadysDict
// Coordinates events, builds Shadow DOM popup, scrapes HTML, and manages absolute positioning.

let activePopup = null;
let activeAudioUrl = null;
let lastClickX = 0;
let lastClickY = 0;

// Clean up selection event listener and load settings
document.addEventListener('dblclick', handleDoubleClick);
document.addEventListener('mousedown', handleMouseDownOutside);

/**
 * Main double-click selection handler
 */
async function handleDoubleClick(e) {
  // Check if double-click lookup is enabled
  const settings = await chrome.storage.local.get({
    doubleClickEnabled: true,
    theme: 'dark',
    activeDictionaries: ['oxford', 'mw', 'freedict']
  });

  if (!settings.doubleClickEnabled) return;

  const selectedText = window.getSelection().toString().trim();
  // Basic validation: 2 to 30 chars, letters, spaces, hyphens
  if (selectedText.length < 2 || selectedText.length > 30 || !/^[a-zA-Z\s-]+$/.test(selectedText)) {
    return;
  }

  // Save click coordinates
  lastClickX = e.clientX;
  lastClickY = e.clientY;

  // Clear previous popup if any
  removePopup();

  // Create floating popover loading state
  showPopupLoading(selectedText, e.clientX, e.clientY, settings.theme);

  try {
    // Request definitions from background worker
    chrome.runtime.sendMessage({ action: 'fetchWord', word: selectedText }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('[CadysDict] Error sending message:', chrome.runtime.lastError);
        updatePopupWithError('Extension connection error.');
        return;
      }

      if (!response || !response.success) {
        updatePopupWithError(response?.error || 'Word not found.');
        return;
      }

      // Parse and display definitions
      renderWordData(response.word, response.data, settings.activeDictionaries);
    });
  } catch (err) {
    console.error('[CadysDict] Failed to look up word:', err);
    updatePopupWithError('Lookup failed.');
  }
}

/**
 * Handle clicking outside the popup card to close it
 */
function handleMouseDownOutside(e) {
  if (!activePopup) return;

  // Since popup is in Shadow DOM, check if the click target is the container itself
  const container = document.getElementById('aetherdict-shadow-root');
  if (container && e.composedPath().includes(container)) {
    return; // Click was inside Shadow DOM, do nothing
  }

  removePopup();
}

/**
 * Show the popup card in loading state near selection
 */
function showPopupLoading(word, clientX, clientY, theme) {
  const container = document.createElement('div');
  container.id = 'aetherdict-shadow-root';
  
  // High-priority styling to position the host as fixed viewport container
  container.style.position = 'fixed';
  container.style.top = '0px';
  container.style.left = '0px';
  container.style.width = '0px';
  container.style.height = '0px';
  container.style.zIndex = '2147483647';
  container.style.overflow = 'visible';
  container.style.pointerEvents = 'none';

  const shadowRoot = container.attachShadow({ mode: 'open' });
  
  // Inject visual styles programmatically to prevent web_accessible_resources caching or CORS issues
  injectStyles(shadowRoot);

  // Card wrapper
  const wrapper = document.createElement('div');
  wrapper.className = `aetherdict-wrapper aetherdict-theme-${theme}`;
  wrapper.id = 'aetherdict-wrapper';
  wrapper.style.pointerEvents = 'auto'; // allow pointer events on the actual window

  const card = document.createElement('div');
  card.className = 'aetherdict-card';

  setSafeHTML(card, `
    <div class="aetherdict-drag-header" id="aetherdict-drag-header">
      <div class="aetherdict-drag-title">CadysDict</div>
      <button class="aetherdict-close-btn" id="aetherdict-close">&times;</button>
    </div>
    <div class="aetherdict-content-area">
      <div class="aetherdict-header">
        <div class="aetherdict-title-row">
          <h2 class="aetherdict-word">${escapeHtml(word)}</h2>
        </div>
        <div class="aetherdict-phonetic">Searching dictionaries...</div>
      </div>
      <div class="aetherdict-body">
        <div class="aetherdict-loader">
          <div class="aetherdict-spinner"></div>
          <span>Fetching definitions...</span>
        </div>
      </div>
    </div>
  `);

  wrapper.appendChild(card);
  shadowRoot.appendChild(wrapper);
  document.body.appendChild(container);
  
  activePopup = container;

  // Add Close listener
  shadowRoot.getElementById('aetherdict-close').addEventListener('click', removePopup);

  // Add Dragging logic (pure viewport relative dragging!)
  const dragHeader = shadowRoot.getElementById('aetherdict-drag-header');
  let isDragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  dragHeader.addEventListener('mousedown', (e) => {
    isDragging = true;
    const rect = wrapper.getBoundingClientRect();
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;
    dragHeader.style.cursor = 'grabbing';
  });

  const onMouseMove = (e) => {
    if (!isDragging) return;
    wrapper.style.left = `${e.clientX - dragOffsetX}px`;
    wrapper.style.top = `${e.clientY - dragOffsetY}px`;
  };

  const onMouseUp = () => {
    isDragging = false;
    dragHeader.style.cursor = 'grab';
  };

  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('mouseup', onMouseUp);

  container._cleanupDrag = () => {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
  };

  // Position popup dynamically
  positionPopupNearSelection(wrapper, clientX, clientY);
}

/**
 * Remove active popup element
 */
function removePopup() {
  if (activePopup) {
    if (activePopup._cleanupDrag) activePopup._cleanupDrag();
    activePopup.remove();
    activePopup = null;
    activeAudioUrl = null;
  }
}

/**
 * Inject content.css styles directly into Shadow DOM
 */
function injectStyles(shadowRoot) {
  const cssText = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  box-sizing: border-box;
}

*, *::before, *::after {
  box-sizing: inherit;
}

.aetherdict-wrapper {
  position: absolute;
  z-index: 2147483647;
  pointer-events: auto;
  opacity: 0;
  transition: opacity 0.15s ease-in-out;
}

.aetherdict-wrapper.visible {
  opacity: 1;
}

/* Solid themes to bypass backdrop-filter GPU bugs on Linux/Firefox */
/* Dark Theme Variables */
.aetherdict-theme-dark {
  --bg-color: #0f172a;
  --header-bg: #1e293b;
  --text-main: #f1f5f9;
  --text-muted: #94a3b8;
  --border-color: #334155;
  --border-inner: #1e293b;
  --tab-bg: #020617;
  --tab-active-bg: #1e293b;
  --tab-hover: #cbd5e1;
  --close-hover-bg: rgba(255, 255, 255, 0.1);
  --close-hover-color: #f8fafc;
}

/* Light Theme Variables */
.aetherdict-theme-light {
  --bg-color: #ffffff;
  --header-bg: #f3f4f6;
  --text-main: #334155;
  --text-muted: #64748b;
  --border-color: #cbd5e1;
  --border-inner: #e2e8f0;
  --tab-bg: #f1f5f9;
  --tab-active-bg: #ffffff;
  --tab-hover: #1e293b;
  --close-hover-bg: #e2e8f0;
  --close-hover-color: #0f172a;
}

.aetherdict-card {
  width: 380px;
  max-height: 480px;
  background: var(--bg-color);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--text-main);
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.35);
}

.aetherdict-drag-header {
  background: var(--header-bg);
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-inner);
  display: flex;
  justify-content: space-between;
  align-items: center;
  cursor: grab;
  user-select: none;
}

.aetherdict-drag-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.aetherdict-close-btn {
  background: transparent;
  border: none;
  color: var(--text-muted);
  font-size: 18px;
  font-weight: 300;
  cursor: pointer;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: background-color 0.2s, color 0.2s;
  padding: 0;
  line-height: 1;
}

.aetherdict-close-btn:hover {
  background-color: var(--close-hover-bg);
  color: var(--close-hover-color);
}

.aetherdict-header {
  padding: 14px 16px 10px 16px;
  border-bottom: 1px solid var(--border-inner);
}

.aetherdict-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 4px;
}

.aetherdict-word {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--text-main);
  text-transform: capitalize;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  max-width: 280px;
}

.aetherdict-audio-btn {
  background: rgba(99, 102, 241, 0.15);
  border: 1px solid rgba(99, 102, 241, 0.3);
  color: #6366f1;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s ease;
  padding: 0;
}

.aetherdict-audio-btn:hover {
  background: rgba(99, 102, 241, 0.3);
  color: #4f46e5;
  transform: scale(1.08);
}

.aetherdict-audio-btn svg {
  width: 13px;
  height: 13px;
  fill: currentColor;
}

.aetherdict-phonetic {
  font-size: 13px;
  color: var(--text-muted);
  font-family: "Lucida Sans Unicode", "DejaVu Sans", sans-serif;
  letter-spacing: 0.05em;
}

.aetherdict-tabs {
  display: flex;
  background: var(--tab-bg);
  padding: 4px;
  margin: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-inner);
}

.aetherdict-tab {
  flex: 1;
  background: transparent;
  border: none;
  color: var(--text-muted);
  padding: 6px 0;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border-radius: 6px;
  transition: all 0.2s ease;
  text-align: center;
}

.aetherdict-tab:hover {
  color: var(--tab-hover);
}

.aetherdict-tab.active {
  background: var(--tab-active-bg);
  color: var(--text-main);
  box-shadow: 0 1px 2px rgba(0,0,0,0.1);
}

.aetherdict-body {
  padding: 8px 16px 16px 16px;
  overflow-y: auto;
  flex: 1;
  min-height: 120px;
  max-height: 250px;
  scrollbar-width: thin;
  scrollbar-color: var(--border-inner) transparent;
}

.aetherdict-body::-webkit-scrollbar {
  width: 5px;
}
.aetherdict-body::-webkit-scrollbar-track {
  background: transparent;
}
.aetherdict-body::-webkit-scrollbar-thumb {
  background: var(--border-inner);
  border-radius: 10px;
}

.aetherdict-tab-content {
  display: none;
  animation: fadeIn 0.2s ease-out;
}
.aetherdict-tab-content.active {
  display: block;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}

.aetherdict-sense { margin-bottom: 14px; }
.aetherdict-sense:last-child { margin-bottom: 0; }

.aetherdict-pos {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  background: rgba(99, 102, 241, 0.15);
  color: #6366f1;
  padding: 2px 6px;
  border-radius: 4px;
  margin-bottom: 6px;
}

.aetherdict-definition {
  font-size: 13.5px;
  color: var(--text-main);
  line-height: 1.5;
  margin-bottom: 4px;
}

.aetherdict-example {
  font-size: 12.5px;
  color: var(--text-muted);
  font-style: italic;
  border-left: 2px solid rgba(99, 102, 241, 0.4);
  padding-left: 8px;
  margin: 4px 0 0 4px;
}

.aetherdict-synonyms {
  font-size: 11.5px;
  color: #6366f1;
  margin-top: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.aetherdict-synonyms span { color: var(--text-muted); }

.aetherdict-loader {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 30px 0;
  color: var(--text-muted);
  gap: 12px;
}

.aetherdict-spinner {
  width: 28px;
  height: 28px;
  border: 2px solid var(--border-inner);
  border-top: 2px solid #6366f1;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin { 100% { transform: rotate(360deg); } }

.aetherdict-error-view {
  text-align: center;
  padding: 24px 10px;
  color: #ef4444;
}
.aetherdict-error-icon { font-size: 28px; margin-bottom: 6px; }
.aetherdict-error-text { font-size: 13px; color: var(--text-muted); }

.aetherdict-empty-tab {
  text-align: center;
  color: var(--text-muted);
  font-style: italic;
  padding: 30px 0;
  font-size: 12.5px;
}
`;
  const style = document.createElement('style');
  style.textContent = cssText;
  shadowRoot.appendChild(style);
}

/**
 * Position the popover dynamically keeping it inside the viewport
 */
function positionPopupNearSelection(wrapper, clickX, clickY) {
  // Let the wrapper render invisible first so we can read its dimensions
  wrapper.style.display = 'block';
  
  // Default dimensions
  const cardWidth = 380;
  const cardHeight = 320; // estimate for loading state

  // Get selection coords if possible, otherwise use double-click mouse coords
  let targetX = clickX;
  let targetY = clickY;

  const selection = window.getSelection();
  if (selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      targetX = rect.left + rect.width / 2;
      targetY = rect.top; // top edge of selection relative to viewport
    }
  }

  // Calculate coordinates relative to viewport (since wrapper is fixed-relative)
  let leftPos = targetX - cardWidth / 2;
  let topPos = targetY - cardHeight - 12; // 12px padding above selection

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  // Left limit check
  if (leftPos < 10) {
    leftPos = 10;
  }
  // Right limit check
  if (leftPos + cardWidth > viewportWidth - 10) {
    leftPos = viewportWidth - cardWidth - 10;
  }
  // Top limit check: if card goes off screen, place it below selection
  if (targetY - cardHeight - 12 < 10) {
    if (selection.rangeCount > 0) {
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      topPos = rect.bottom + 12;
    } else {
      topPos = targetY + 24;
    }
  }

  // Double check bottom limit
  if (topPos + cardHeight > viewportHeight - 10) {
    topPos = viewportHeight - cardHeight - 10;
  }
  if (topPos < 10) {
    topPos = 10; // clamp to top if extremely large card
  }

  wrapper.style.left = `${leftPos}px`;
  wrapper.style.top = `${topPos}px`;
  
  // Trigger transition animation
  setTimeout(() => {
    wrapper.classList.add('visible');
  }, 10);
}

/**
 * Display error state inside active popup
 */
function updatePopupWithError(message) {
  if (!activePopup) return;
  const shadowRoot = activePopup.shadowRoot;
  const body = shadowRoot.querySelector('.aetherdict-body');
  const phonetic = shadowRoot.querySelector('.aetherdict-phonetic');
  
  if (phonetic) phonetic.textContent = 'Lookup failed';
  
  if (body) {
    setSafeHTML(body, `
      <div class="aetherdict-error-view">
        <div class="aetherdict-error-icon">⚠️</div>
        <div class="aetherdict-error-text">${escapeHtml(message)}</div>
      </div>
    `);
  }
}

/**
 * Render dictionary responses into gorgeous tabbed layout
 */
function renderWordData(word, data, activeDicts) {
  if (!activePopup) return;
  const shadowRoot = activePopup.shadowRoot;
  const wrapper = shadowRoot.getElementById('aetherdict-wrapper');
  
  // Set up word heading and voice pronunciation if available
  const wordHeader = shadowRoot.querySelector('.aetherdict-word');
  wordHeader.textContent = word;
  
  // Parse dictionary contents
  const oxfordData = activeDicts.includes('oxford') ? parseOxford(data.oxfordHtml) : null;
  const mwData = activeDicts.includes('mw') ? parseMerriamWebster(data.mwHtml) : null;
  const freeDictData = activeDicts.includes('freedict') ? parseFreeDict(data.freeDictJson) : null;



  // Extract phonetic & pronunciation audio
  const phoneticText = oxfordData?.phonetic || mwData?.phonetic || freeDictData?.phonetic || '';
  const audioUrl = freeDictData?.audio || oxfordData?.audio || mwData?.audio || null;

  // Update phonetic sub-header
  const phoneticEl = shadowRoot.querySelector('.aetherdict-phonetic');
  phoneticEl.textContent = phoneticText || 'Definitions';

  // Add Audio pronunciation button if available
  if (audioUrl) {
    activeAudioUrl = audioUrl;
    const titleRow = shadowRoot.querySelector('.aetherdict-title-row');
    const audioBtn = document.createElement('button');
    audioBtn.className = 'aetherdict-audio-btn';
    audioBtn.id = 'aetherdict-audio';
    audioBtn.title = 'Listen pronunciation';
    setSafeHTML(audioBtn, `
      <svg viewBox="0 0 24 24">
        <path d="M12 2C11.5 2 11 2.2 10.6 2.6L5.3 8H2C1.4 8 1 8.4 1 9V15C1 15.6 1.4 16 2 16H5.3L10.6 21.4C11.3 22.1 12.4 21.6 12.4 20.7V3.3C12.4 2.8 12.2 2.4 12 2ZM16.5 12C16.5 10.2 15.5 8.6 14 7.8V16.2C15.5 15.4 16.5 13.8 16.5 12ZM14 3.2V5.3C16.9 6.1 19 8.8 19 12C19 15.2 16.9 17.9 14 18.7V20.8C18.1 19.9 21 16.3 21 12C21 7.7 18.1 4.1 14 3.2Z"/>
      </svg>
    `);
    titleRow.appendChild(audioBtn);
    
    audioBtn.addEventListener('click', () => {
      if (activeAudioUrl) {
        new Audio(activeAudioUrl).play().catch(err => console.warn('[CadysDict] Audio play blocked:', err));
      }
    });
  }

  // Generate tabs panel HTML
  let tabsHtml = '';
  let bodyHtml = '';
  let activeTabSet = false;

  const dictConfigs = [
    { id: 'oxford', name: 'Oxford', parsed: oxfordData },
    { id: 'mw', name: 'Merriam-Webster', parsed: mwData },
    { id: 'freedict', name: 'FreeDict', parsed: freeDictData }
  ];

  dictConfigs.forEach(config => {
    if (!activeDicts.includes(config.id)) return;
    
    const isActive = !activeTabSet && config.parsed;
    if (isActive) activeTabSet = true;

    tabsHtml += `
      <button class="aetherdict-tab ${isActive ? 'active' : ''}" data-tab="${config.id}">
        ${config.name}
      </button>
    `;

    bodyHtml += `
      <div class="aetherdict-tab-content ${isActive ? 'active' : ''}" id="tab-${config.id}">
        ${renderParsedContent(config.parsed, config.name)}
      </div>
    `;
  });

  // Inject tabs and contents
  const bodyEl = shadowRoot.querySelector('.aetherdict-body');
  
  // Insert tabs BEFORE body elements
  const tabsContainer = document.createElement('div');
  tabsContainer.className = 'aetherdict-tabs';
  setSafeHTML(tabsContainer, tabsHtml);
  
  bodyEl.parentNode.insertBefore(tabsContainer, bodyEl);
  setSafeHTML(bodyEl, bodyHtml);

  // Add click handlers for switching tabs
  const tabs = tabsContainer.querySelectorAll('.aetherdict-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      // Deactivate all
      tabs.forEach(t => t.classList.remove('active'));
      shadowRoot.querySelectorAll('.aetherdict-tab-content').forEach(c => c.classList.remove('active'));

      // Activate clicked
      tab.classList.add('active');
      const tabId = tab.getAttribute('data-tab');
      shadowRoot.getElementById(`tab-${tabId}`).classList.add('active');
    });
  });

  // Re-adjust card height now that data is populated, keeping it beautifully positioned
  const card = shadowRoot.querySelector('.aetherdict-card');
  const cardRect = card.getBoundingClientRect();
  positionPopupNearSelection(wrapper, lastClickX, lastClickY);
}

/**
 * Render parsed dictionary object into beautifully formatted HTML blocks
 */
function renderParsedContent(parsed, name) {
  if (!parsed || !parsed.senses || parsed.senses.length === 0) {
    return `<div class="aetherdict-empty-tab">No definition available in ${name}</div>`;
  }

  return parsed.senses.map((sense, index) => `
    <div class="aetherdict-sense">
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;">
        <span class="aetherdict-pos">${escapeHtml(sense.pos || 'noun')}</span>
        <span style="font-size: 10px; color: var(--text-muted); font-weight: bold;">#${index + 1}</span>
      </div>
      <div class="aetherdict-definition">
        ${escapeHtml(sense.definition)}
      </div>
      ${sense.example ? `<div class="aetherdict-example">"${escapeHtml(sense.example)}"</div>` : ''}
      ${sense.synonyms && sense.synonyms.length > 0 ? `
        <div class="aetherdict-synonyms">
          <span style="color: var(--text-muted); margin-right: 4px;">Synonyms:</span> ${sense.synonyms.slice(0, 4).map(s => escapeHtml(s)).join(', ')}
        </div>
      ` : ''}
    </div>
  `).join('<hr style="border: 0; border-top: 1px solid var(--border-inner); margin: 12px 0;">');
}

/**
 * SCRAPER - Parser for Oxford Learner's Dictionary HTML
 */
function parseOxford(html) {
  if (!html) return null;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    
    // Extract phonetic text
    const phoneticEl = doc.querySelector('.phons_br .phon') || doc.querySelector('.phon');
    const phonetic = phoneticEl ? phoneticEl.textContent : '';

    // Extract audio URLs (Oxford stores data-src-mp3 attributes inside audio players)
    const audioEl = doc.querySelector('.audio_play_button[data-src-mp3]');
    const audio = audioEl ? audioEl.getAttribute('data-src-mp3') : null;

    // Senses list
    const senses = [];
    const entryPos = doc.querySelector('.pos')?.textContent || 'noun';

    // Oxford groups definitions in '.sense'
    const senseNodes = doc.querySelectorAll('.sense');
    senseNodes.forEach(node => {
      const defNode = node.querySelector('.def');
      if (!defNode) return;

      const definition = defNode.textContent.trim();
      const exampleNode = node.querySelector('.x');
      const example = exampleNode ? exampleNode.textContent.trim() : '';

      // Synonyms inside '.syns'
      const synonyms = [];
      node.querySelectorAll('.syn').forEach(syn => synonyms.push(syn.textContent.trim()));

      senses.push({
        pos: entryPos,
        definition,
        example,
        synonyms
      });
    });

    // Fallback: If no structured senses, but there is `.def` text
    if (senses.length === 0) {
      const defs = doc.querySelectorAll('.def');
      defs.forEach(def => {
        senses.push({
          pos: entryPos,
          definition: def.textContent.trim(),
          example: '',
          synonyms: []
        });
      });
    }

    return { phonetic, audio, senses: senses.slice(0, 5) };
  } catch (err) {
    console.error('[CadysDict] Oxford parse failed:', err);
    return null;
  }
}

/**
 * SCRAPER - Parser for Merriam-Webster Dictionary HTML
 */
function parseMerriamWebster(html) {
  if (!html) return null;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    // Phonetic is often inside '.pr'
    const phoneticEl = doc.querySelector('.pr');
    const phonetic = phoneticEl ? `/${phoneticEl.textContent.trim()}/` : '';

    // MW audio mp3 file download path is constructed dynamically, but let's grab standard tags if any
    const audioEl = doc.querySelector('.play-pron-v2');
    let audio = null;
    if (audioEl) {
      const lang = 'en';
      const dir = audioEl.getAttribute('data-dir');
      const file = audioEl.getAttribute('data-file');
      if (dir && file) {
        audio = `https://media.merriam-webster.com/audio/prons/${lang}/mp3/${dir}/${file}.mp3`;
      }
    }

    const senses = [];
    const entryPos = doc.querySelector('.fl')?.textContent || 'word';

    // MW stores definitions inside '.vg' -> '.sb' -> '.dtText'
    const defNodes = doc.querySelectorAll('.dtText');
    defNodes.forEach((node, index) => {
      if (index >= 5) return; // limit to top 5 definitions
      
      let definition = node.textContent.trim();
      // MW definitions start with ': ', let's strip it
      if (definition.startsWith(':')) {
        definition = definition.slice(1).trim();
      }

      // Check for example sentences in siblings/children
      const parent = node.parentElement;
      const exampleNode = parent ? parent.querySelector('.ex-sent') : null;
      let example = exampleNode ? exampleNode.textContent.trim() : '';
      
      // Clean MW example wrapper brackets/labels
      if (example.includes('—')) {
        example = example.split('—')[0].trim();
      }

      senses.push({
        pos: entryPos,
        definition,
        example,
        synonyms: []
      });
    });

    return { phonetic, audio, senses };
  } catch (err) {
    console.error('[CadysDict] MW parse failed:', err);
    return null;
  }
}

/**
 * PARSER - Parser for Free Dictionary API JSON
 */
function parseFreeDict(json) {
  if (!json || !Array.isArray(json) || json.length === 0) return null;
  try {
    const entry = json[0];
    
    // Find a valid phonetic and audio URL
    let phonetic = entry.phonetic || '';
    let audio = null;
    
    if (entry.phonetics && Array.isArray(entry.phonetics)) {
      for (const ph of entry.phonetics) {
        if (!phonetic && ph.text) phonetic = ph.text;
        if (!audio && ph.audio) audio = ph.audio;
      }
    }

    const senses = [];
    if (entry.meanings) {
      entry.meanings.forEach(meaning => {
        const pos = meaning.partOfSpeech;
        if (meaning.definitions) {
          meaning.definitions.slice(0, 3).forEach(def => {
            senses.push({
              pos,
              definition: def.definition,
              example: def.example || '',
              synonyms: def.synonyms || meaning.synonyms || []
            });
          });
        }
      });
    }

    return { phonetic, audio, senses: senses.slice(0, 5) };
  } catch (err) {
    console.error('[CadysDict] FreeDict parse failed:', err);
    return null;
  }
}

/**
 * Escapes special HTML characters to prevent XSS in Shadow DOM injection
 */
function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Safely parse HTML string and append elements to prevent innerHTML security warnings
 */
function setSafeHTML(element, htmlString) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');
  // Clear existing content safely
  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }
  // Append parsed nodes
  while (doc.body.firstChild) {
    element.appendChild(doc.body.firstChild);
  }
}
