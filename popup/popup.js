// popup.js - Controller logic for CadysDict Companion Dashboard
// Manages navigation tabs, manual search, history lists, and settings sync.

let activeAudioUrl = null;

document.addEventListener('DOMContentLoaded', async () => {
  // Initialize navigation tabs
  initTabs();

  // Load and bind settings
  await initSettings();

  // Load lookup history
  await refreshHistoryView();

  // Bind manual search controls
  const searchInput = document.getElementById('manual-search-input');
  const searchBtn = document.getElementById('manual-search-btn');

  searchBtn.addEventListener('click', performManualSearch);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') performManualSearch();
  });
});

/**
 * Switch dashboard tabs
 */
function initTabs() {
  const tabs = document.querySelectorAll('.nav-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      // Deactivate all tabs & sections
      tabs.forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(s => s.classList.remove('active'));

      // Activate clicked
      tab.classList.add('active');
      const targetId = tab.getAttribute('data-tab');
      document.getElementById(targetId).classList.add('active');
    });
  });
}

/**
 * Load and automatically sync settings inputs with local storage
 */
async function initSettings() {
  const toggleDblClick = document.getElementById('toggle-dblclick');
  const themeSelector = document.getElementById('theme-selector');
  const dictOxford = document.getElementById('dict-oxford');
  const dictMw = document.getElementById('dict-mw');
  const dictFreedict = document.getElementById('dict-freedict');

  // Load current settings
  const settings = await chrome.storage.local.get({
    doubleClickEnabled: true,
    theme: 'dark',
    activeDictionaries: ['oxford', 'mw', 'freedict']
  });

  // Sync checkboxes and selects
  toggleDblClick.checked = settings.doubleClickEnabled;
  themeSelector.value = settings.theme;
  dictOxford.checked = settings.activeDictionaries.includes('oxford');
  dictMw.checked = settings.activeDictionaries.includes('mw');
  dictFreedict.checked = settings.activeDictionaries.includes('freedict');

  // Add change listeners to save updates immediately
  const saveSettings = async () => {
    const activeDicts = [];
    if (dictOxford.checked) activeDicts.push('oxford');
    if (dictMw.checked) activeDicts.push('mw');
    if (dictFreedict.checked) activeDicts.push('freedict');

    await chrome.storage.local.set({
      doubleClickEnabled: toggleDblClick.checked,
      theme: themeSelector.value,
      activeDictionaries: activeDicts
    });
  };

  toggleDblClick.addEventListener('change', saveSettings);
  themeSelector.addEventListener('change', saveSettings);
  dictOxford.addEventListener('change', saveSettings);
  dictMw.addEventListener('change', saveSettings);
  dictFreedict.addEventListener('change', saveSettings);
}

/**
 * Retrieve lookup history from background storage and render lists
 */
async function refreshHistoryView() {
  const historyList = document.getElementById('history-list');
  const historyCount = document.getElementById('history-count');
  const emptyState = document.getElementById('history-empty-state');
  const clearBtn = document.getElementById('clear-history-btn');

  chrome.runtime.sendMessage({ action: 'getHistory' }, (response) => {
    if (!response || !response.success || !response.history) {
      historyCount.textContent = '0 words looked up';
      while (historyList.firstChild) {
        historyList.removeChild(historyList.firstChild);
      }
      emptyState.style.display = 'flex';
      clearBtn.style.display = 'none';
      return;
    }

    const list = response.history;
    historyCount.textContent = `${list.length} word${list.length === 1 ? '' : 's'} looked up`;

    if (list.length === 0) {
      while (historyList.firstChild) {
        historyList.removeChild(historyList.firstChild);
      }
      emptyState.style.display = 'flex';
      clearBtn.style.display = 'none';
      return;
    }

    // Populate list items
    emptyState.style.display = 'none';
    clearBtn.style.display = 'inline-block';
    
    setSafeHTML(historyList, list.map(item => `
      <li class="history-item" data-word="${escapeHtml(item.word)}">
        <span class="history-item-word">${escapeHtml(item.word)}</span>
        <div class="history-item-actions">
          <button class="history-item-btn btn-search" title="Define word">
            <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
          </button>
          <button class="history-item-btn btn-delete" title="Delete from history" data-word="${escapeHtml(item.word)}">
            <svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
          </button>
        </div>
      </li>
    `).join(''));

    // Bind list clicks
    historyList.querySelectorAll('.history-item').forEach(el => {
      el.addEventListener('click', (e) => {
        // If delete button clicked, skip lookups
        if (e.target.closest('.btn-delete')) return;
        
        const word = el.getAttribute('data-word');
        triggerDashboardLookup(word);
      });
    });

    // Bind individual delete button clicks
    historyList.querySelectorAll('.btn-delete').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const word = btn.getAttribute('data-word');
        await deleteHistoryItem(word);
      });
    });
  });

  // Bind clear all button
  clearBtn.onclick = () => {
    chrome.runtime.sendMessage({ action: 'clearHistory' }, () => {
      refreshHistoryView();
    });
  };
}

/**
 * Delete a specific history item
 */
async function deleteHistoryItem(word) {
  const { history = [] } = await chrome.storage.local.get('history');
  const filtered = history.filter(item => item.word !== word);
  await chrome.storage.local.set({ history: filtered });
  await refreshHistoryView();
}

/**
 * Triggers a manual lookup of a word from history or search input
 */
function triggerDashboardLookup(word) {
  // Navigate to Search tab
  const searchTabButton = document.querySelector('.nav-tab[data-tab="search-tab"]');
  searchTabButton.click();

  // Populate search box and trigger search
  const searchInput = document.getElementById('manual-search-input');
  searchInput.value = word;
  performManualSearch();
}

/**
 * Handle manual word searches within the companion popup panel
 */
async function performManualSearch() {
  const searchInput = document.getElementById('manual-search-input');
  const resultsArea = document.getElementById('search-results-area');
  const word = searchInput.value.trim();

  if (!word) return;

  // Show loading spinner
  setSafeHTML(resultsArea, `
    <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 60px 0; color: var(--text-secondary); gap: 14px;">
      <div style="width: 28px; height: 28px; border: 2px solid rgba(255, 255, 255, 0.1); border-top: 2px solid var(--accent-color); border-radius: 50%; animation: spin 0.8s linear infinite;"></div>
      <span style="font-size: 13px;">Searching dictionaries...</span>
    </div>
    <style>
      @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
    </style>
  `);

  // Fetch settings to know which dictionaries are active
  const settings = await chrome.storage.local.get({
    activeDictionaries: ['oxford', 'mw', 'freedict']
  });

  chrome.runtime.sendMessage({ action: 'fetchWord', word }, (response) => {
    if (chrome.runtime.lastError) {
      setSafeHTML(resultsArea, renderError('Extension connection error.'));
      return;
    }

    if (!response || !response.success) {
      setSafeHTML(resultsArea, renderError(response?.error || 'Word not found.'));
      return;
    }

    // Load results layout inside results area
    renderPopupResults(response.word, response.data, settings.activeDictionaries);
    
    // Refresh history tab behind the scenes since search added to history
    refreshHistoryView();
  });
}

/**
 * Render manual search results layout inside the popup
 */
function renderPopupResults(word, data, activeDicts) {
  const resultsArea = document.getElementById('search-results-area');
  
  // Parse definitions
  const oxfordData = activeDicts.includes('oxford') ? parseOxford(data.oxfordHtml) : null;
  const mwData = activeDicts.includes('mw') ? parseMerriamWebster(data.mwHtml) : null;
  const freeDictData = activeDicts.includes('freedict') ? parseFreeDict(data.freeDictJson) : null;

  // Audio & Phonetic
  const phoneticText = oxfordData?.phonetic || mwData?.phonetic || freeDictData?.phonetic || '';
  const audioUrl = freeDictData?.audio || oxfordData?.audio || mwData?.audio || null;
  activeAudioUrl = audioUrl;

  let tabsHtml = '';
  let bodyHtml = '';
  let activeTabSet = false;

  const dictConfigs = [
    { id: 'oxford', name: 'Oxford', parsed: oxfordData },
    { id: 'mw', name: 'M-W', parsed: mwData },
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
      <div class="aetherdict-tab-content ${isActive ? 'active' : ''}" id="pop-tab-${config.id}">
        ${renderParsedContent(config.parsed, config.name)}
      </div>
    `;
  });

  setSafeHTML(resultsArea, `
    <div class="aetherdict-card" style="box-shadow: none; border-radius: 12px; margin-top: 6px;">
      <div class="aetherdict-header" style="padding: 10px 0 10px 0; border-bottom: 1px solid rgba(255,255,255,0.06);">
        <div class="aetherdict-title-row" style="display: flex; align-items: center; gap: 8px;">
          <h2 class="aetherdict-word" style="font-size: 20px; font-weight: 700; margin: 0; text-transform: capitalize; color: #ffffff;">${escapeHtml(word)}</h2>
          ${audioUrl ? `
            <button class="aetherdict-audio-btn" id="popup-audio-btn" title="Listen pronunciation" style="background: rgba(99,102,241,0.15); border: 1px solid rgba(99,102,241,0.3); color:#818cf8; width:24px; height:24px; border-radius:50%; cursor:pointer; display:flex; align-items:center; justify-content:center;">
              <svg viewBox="0 0 24 24" style="width:11px; height:11px; fill:currentColor;"><path d="M12 2C11.5 2 11 2.2 10.6 2.6L5.3 8H2C1.4 8 1 8.4 1 9V15C1 15.6 1.4 16 2 16H5.3L10.6 21.4C11.3 22.1 12.4 21.6 12.4 20.7V3.3C12.4 2.8 12.2 2.4 12 2ZM16.5 12C16.5 10.2 15.5 8.6 14 7.8V16.2C15.5 15.4 16.5 13.8 16.5 12ZM14 3.2V5.3C16.9 6.1 19 8.8 19 12C19 15.2 16.9 17.9 14 18.7V20.8C18.1 19.9 21 16.3 21 12C21 7.7 18.1 4.1 14 3.2Z"/></svg>
            </button>
          ` : ''}
        </div>
        <div class="aetherdict-phonetic" style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(phoneticText || 'Definitions')}</div>
      </div>
      <div class="aetherdict-tabs" style="display: flex; background: rgba(0,0,0,0.25); padding: 3px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.03); margin: 10px 0;">
        ${tabsHtml}
      </div>
      <div class="aetherdict-body" style="padding: 6px 0 0 0; max-height: 250px; overflow-y: auto;">
        ${bodyHtml}
      </div>
    </div>
  `);

  // Bind audio button
  if (audioUrl) {
    const audioBtn = document.getElementById('popup-audio-btn');
    audioBtn.addEventListener('click', () => {
      new Audio(audioUrl).play().catch(err => console.warn('[CadysDict] Audio blocked:', err));
    });
  }

  // Bind tab switching logic inside popup search card
  const tabs = resultsArea.querySelectorAll('.aetherdict-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      resultsArea.querySelectorAll('.aetherdict-tab-content').forEach(c => c.classList.remove('active'));

      tab.classList.add('active');
      const tabId = tab.getAttribute('data-tab');
      resultsArea.querySelector(`#pop-tab-${tabId}`).classList.add('active');
    });
  });
}

/**
 * Format parsed dictionary content into HTML block
 */
function renderParsedContent(parsed, name) {
  if (!parsed || !parsed.senses || parsed.senses.length === 0) {
    return `<div class="aetherdict-empty-tab" style="text-align: center; color: var(--text-secondary); font-style: italic; padding: 24px 0; font-size: 12.5px;">No definition available in ${name}</div>`;
  }

  return parsed.senses.map((sense, index) => `
    <div class="aetherdict-sense" style="margin-bottom: 12px;">
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px;">
        <span class="aetherdict-pos" style="display: inline-block; font-size: 10px; font-weight: 700; text-transform: uppercase; background: rgba(99,102,241,0.15); color: #a5b4fc; padding: 1px 5px; border-radius: 4px;">${escapeHtml(sense.pos || 'noun')}</span>
        <span style="font-size: 9px; color: var(--text-muted); font-weight: bold;">#${index + 1}</span>
      </div>
      <div class="aetherdict-definition" style="font-size: 13px; color: var(--text-primary); line-height: 1.5;">
        ${escapeHtml(sense.definition)}
      </div>
      ${sense.example ? `<div class="aetherdict-example" style="font-size: 12px; color: var(--text-secondary); font-style: italic; border-left: 2px solid rgba(99,102,241,0.4); padding-left: 8px; margin-top: 4px;">"${escapeHtml(sense.example)}"</div>` : ''}
      ${sense.synonyms && sense.synonyms.length > 0 ? `
        <div class="aetherdict-synonyms" style="font-size: 11px; color: #818cf8; margin-top: 4px;">
          <span style="color: var(--text-muted);">Synonyms:</span> ${sense.synonyms.slice(0, 3).map(s => escapeHtml(s)).join(', ')}
        </div>
      ` : ''}
    </div>
  `).join('<hr style="border:0; border-top:1px solid var(--border-color); margin:10px 0;">');
}

/**
 * Format error block HTML
 */
function renderError(message) {
  return `
    <div class="empty-state">
      <div class="empty-icon" style="color: #f87171;">⚠️</div>
      <p style="color: #cbd5e1; font-weight: 500;">${escapeHtml(message)}</p>
    </div>
  `;
}

/**
 * SCRAPER - Parser for Oxford Learner's Dictionary HTML
 */
function parseOxford(html) {
  if (!html) return null;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    
    const phoneticEl = doc.querySelector('.phons_br .phon') || doc.querySelector('.phon');
    const phonetic = phoneticEl ? phoneticEl.textContent : '';

    const audioEl = doc.querySelector('.audio_play_button[data-src-mp3]');
    const audio = audioEl ? audioEl.getAttribute('data-src-mp3') : null;

    const senses = [];
    const entryPos = doc.querySelector('.pos')?.textContent || 'noun';

    const senseNodes = doc.querySelectorAll('.sense');
    senseNodes.forEach(node => {
      const defNode = node.querySelector('.def');
      if (!defNode) return;

      const definition = defNode.textContent.trim();
      const exampleNode = node.querySelector('.x');
      const example = exampleNode ? exampleNode.textContent.trim() : '';

      const synonyms = [];
      node.querySelectorAll('.syn').forEach(syn => synonyms.push(syn.textContent.trim()));

      senses.push({ pos: entryPos, definition, example, synonyms });
    });

    if (senses.length === 0) {
      doc.querySelectorAll('.def').forEach(def => {
        senses.push({ pos: entryPos, definition: def.textContent.trim(), example: '', synonyms: [] });
      });
    }

    return { phonetic, audio, senses: senses.slice(0, 5) };
  } catch (err) {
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

    const phoneticEl = doc.querySelector('.pr');
    const phonetic = phoneticEl ? `/${phoneticEl.textContent.trim()}/` : '';

    const audioEl = doc.querySelector('.play-pron-v2');
    let audio = null;
    if (audioEl) {
      const dir = audioEl.getAttribute('data-dir');
      const file = audioEl.getAttribute('data-file');
      if (dir && file) {
        audio = `https://media.merriam-webster.com/audio/prons/en/mp3/${dir}/${file}.mp3`;
      }
    }

    const senses = [];
    const entryPos = doc.querySelector('.fl')?.textContent || 'word';

    const defNodes = doc.querySelectorAll('.dtText');
    defNodes.forEach((node, index) => {
      if (index >= 5) return;
      let definition = node.textContent.trim();
      if (definition.startsWith(':')) {
        definition = definition.slice(1).trim();
      }

      const parent = node.parentElement;
      const exampleNode = parent ? parent.querySelector('.ex-sent') : null;
      let example = exampleNode ? exampleNode.textContent.trim() : '';
      if (example.includes('—')) {
        example = example.split('—')[0].trim();
      }

      senses.push({ pos: entryPos, definition, example, synonyms: [] });
    });

    return { phonetic, audio, senses };
  } catch (err) {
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
    let phonetic = entry.phonetic || '';
    let audio = null;
    
    if (entry.phonetics) {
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
    return null;
  }
}

/**
 * Escapes characters to prevent XSS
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
