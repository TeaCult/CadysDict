// background.js - Service Worker for CadysDict
// Handles CORS-free fetches, results caching, and lookup history.

// Cache lifetime: 1 hour (in milliseconds)
const CACHE_LIFETIME = 60 * 60 * 1000;
const MAX_HISTORY_ITEMS = 50;

// Listen for messages from content script or popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'fetchWord') {
    handleFetchWord(message.word, sendResponse);
    return true; // Keep the message channel open for async response
  }
  if (message.action === 'getHistory') {
    handleGetHistory(sendResponse);
    return true;
  }
  if (message.action === 'clearHistory') {
    handleClearHistory(sendResponse);
    return true;
  }
});

/**
 * Clean the search term (lowercase, trimmed, alpha-only for safety)
 */
function sanitizeWord(word) {
  if (!word) return '';
  return word.trim().toLowerCase().replace(/[^a-zA-Z\s-]/g, '');
}

/**
 * Handle word fetch request with parallel fetchers, caching, and history recording
 */
async function handleFetchWord(rawWord, sendResponse) {
  const word = sanitizeWord(rawWord);
  if (!word) {
    sendResponse({ success: false, error: 'Invalid word' });
    return;
  }

  try {
    // 1. Check local cache first
    const cacheKey = `cache_${word}`;
    const cached = await chrome.storage.local.get(cacheKey);
    const now = Date.now();

    if (cached[cacheKey] && (now - cached[cacheKey].timestamp < CACHE_LIFETIME)) {
      // Update history timestamp for this word
      await addToHistory(word);
      sendResponse({ success: true, word, data: cached[cacheKey].data });
      return;
    }



    // 2. Fetch in parallel using individual try-catch blocks to keep failures isolated
    const [oxfordResult, mwResult, freeDictResult] = await Promise.all([
      fetchOxford(word),
      fetchMerriamWebster(word),
      fetchFreeDict(word)
    ]);

    // Check if at least one dictionary succeeded
    const hasAnyData = oxfordResult || mwResult || freeDictResult;

    if (!hasAnyData) {
      sendResponse({ success: false, error: 'Word not found in any dictionary' });
      return;
    }

    const payload = {
      oxfordHtml: oxfordResult,
      mwHtml: mwResult,
      freeDictJson: freeDictResult
    };

    // 3. Save to cache
    await chrome.storage.local.set({
      [cacheKey]: {
        timestamp: now,
        data: payload
      }
    });

    // 4. Add to history
    await addToHistory(word);

    sendResponse({ success: true, word, data: payload });
  } catch (error) {
    console.error('[CadysDict] Fetching error:', error);
    sendResponse({ success: false, error: error.message });
  }
}

/**
 * Fetch Oxford English definition page HTML
 */
async function fetchOxford(word) {
  try {
    // Oxford uses hyphens instead of spaces
    const query = word.replace(/\s+/g, '-');
    const url = `https://www.oxfordlearnersdictionaries.com/definition/english/${encodeURIComponent(query)}`;
    
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) throw new Error(`Oxford HTTP error: ${response.status}`);
    
    return await response.text();
  } catch (err) {
    console.warn(`[CadysDict] Oxford fetch failed for "${word}":`, err.message);
    return null;
  }
}

/**
 * Fetch Merriam-Webster definition page HTML
 */
async function fetchMerriamWebster(word) {
  try {
    const query = word.replace(/\s+/g, '-');
    const url = `https://www.merriam-webster.com/dictionary/${encodeURIComponent(query)}`;
    
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) throw new Error(`MW HTTP error: ${response.status}`);
    
    return await response.text();
  } catch (err) {
    console.warn(`[CadysDict] Merriam-Webster fetch failed for "${word}":`, err.message);
    return null;
  }
}

/**
 * Fetch Free Dictionary API definition JSON
 */
async function fetchFreeDict(word) {
  try {
    const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
    const response = await fetch(url);

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) throw new Error(`FreeDict HTTP error: ${response.status}`);
    
    return await response.json();
  } catch (err) {
    console.warn(`[CadysDict] FreeDict fetch failed for "${word}":`, err.message);
    return null;
  }
}

/**
 * Record a search in lookups history (re-ordering if it already exists)
 */
async function addToHistory(word) {
  try {
    const { history = [] } = await chrome.storage.local.get('history');
    
    // Remove if already exists to move it to the top
    const filtered = history.filter(item => item.word !== word);
    
    // Insert at front
    filtered.unshift({
      word,
      timestamp: Date.now()
    });

    // Enforce max length
    const updated = filtered.slice(0, MAX_HISTORY_ITEMS);
    await chrome.storage.local.set({ history: updated });
  } catch (err) {
    console.error('[CadysDict] Failed to update history:', err);
  }
}

/**
 * Fetch lookup history
 */
async function handleGetHistory(sendResponse) {
  try {
    const { history = [] } = await chrome.storage.local.get('history');
    sendResponse({ success: true, history });
  } catch (err) {
    sendResponse({ success: false, error: err.message });
  }
}

/**
 * Clear lookup history
 */
async function handleClearHistory(sendResponse) {
  try {
    await chrome.storage.local.set({ history: [] });
    sendResponse({ success: true });
  } catch (err) {
    sendResponse({ success: false, error: err.message });
  }
}
