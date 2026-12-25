// @ts-nocheck

import './style.css';
import tippy, { createSingleton } from 'tippy.js';
import 'tippy.js/dist/tippy.css';
import { eventBus } from '@/utils/eventbus';
import { type AppEvents } from '@/common/event';
import { browser } from 'wxt/browser';
import { i18nCache } from '@/utils/i18nCache'
import { getOutlineSummary } from '../quick-follow-up/cards'
import {
  containsTranscript, resolveTranscript, readModernPrompt,
  containsOutlineContent, isOutlineChatWindow, readOutlineQueries,
  readSubmittedQuoteText, scrollToOutlineQuery,
} from './dom'
import { createOutlineNavigation } from './navigation'

/**
 * i18n keys used by legacy content script features
 * These keys are cached on module initialization to ensure availability after extension context invalidation
 */
const LEGACY_I18N_KEYS = {
  EMPTY_TOC_MESSAGE: 'emptyTocMessage',
  REGARDING_THIS: 'regardingThis',
  ATTACHMENT_LABEL: 'attachmentLabel',
  CLICK_TO_PIN: 'clickToPin',
  UNPIN: 'unpin',
  IMAGE: 'common.image',
  IMAGES: 'common.images',
  VIDEO: 'common.video',
  VIDEOS: 'common.videos'
} as const

requestIdleCallback(() => {
  // Pre-cache i18n strings for legacy UI features
  // This ensures strings are available even if extension context becomes invalid
  i18nCache.preCache(
    [
      { key: LEGACY_I18N_KEYS.EMPTY_TOC_MESSAGE },
      { key: LEGACY_I18N_KEYS.REGARDING_THIS },
      { key: LEGACY_I18N_KEYS.ATTACHMENT_LABEL },
      { key: LEGACY_I18N_KEYS.CLICK_TO_PIN },
      { key: LEGACY_I18N_KEYS.UNPIN },
      { key: LEGACY_I18N_KEYS.IMAGE },
      { key: LEGACY_I18N_KEYS.IMAGES },
      { key: LEGACY_I18N_KEYS.VIDEO },
      { key: LEGACY_I18N_KEYS.VIDEOS }
    ]
  )
})


function updateTocList(popover, chatWindow) {
  const list = popover.querySelector('ul');
  if (!list || !chatWindow) return;

  // Clean up all Tippy instances and stored data before clearing DOM
  // IMPORTANT: Must destroy individual instances before singleton
  const existingButtons = list.querySelectorAll('button[data-has-images="true"]');
  existingButtons.forEach((button) => {
    if (button._tippy) {
      button._tippy.destroy();
    }
    // Clear stored data to prevent memory leaks
    delete button._imageData;
  });

  // Now destroy the singleton (which manages the destroyed instances)
  if (popover._previewSingleton) {
    popover._previewSingleton.destroy();
    popover._previewSingleton = null;
  }

  list.innerHTML = ''; // Clear old items
  const userQueries = readOutlineQueries(chatWindow);

  if (userQueries.length === 0) {
    const message = i18nCache.get(LEGACY_I18N_KEYS.EMPTY_TOC_MESSAGE);
    const listItem = document.createElement('li');
    listItem.textContent = message;
    listItem.style.padding = '10px';
    listItem.style.textAlign = 'center';
    listItem.style.color = '#888';
    list.appendChild(listItem);
    return;
  }

  const fragment = document.createDocumentFragment();
  const regardingThisText = i18nCache.get(LEGACY_I18N_KEYS.REGARDING_THIS);

  userQueries.forEach((query) => {
    const listItem = document.createElement('li');
    const button = document.createElement('button');
    
    const summary = getOutlineSummary(query, regardingThisText);
    const submittedQuoteText = readSubmittedQuoteText(query);
    const isQuote = Boolean(submittedQuoteText) || summary.selectionCount > 0;
    const quoteText = submittedQuoteText || summary.quoteText;
    const hasQueryTextLines = query.querySelector('.query-text p.query-text-line') !== null;
    const promptText = hasQueryTextLines
      ? summary.questionText
      : query.querySelector('.query-text')?.innerText?.trim();

    const filePreview = query.querySelector('.new-file-icon, .preview-image');
    
    // Extract all file names and count attachments
    const fileNames: string[] = [];
    let totalAttachments = 0;
    
    // Get all file buttons (PDF, docs, etc.) with explicit file names
    const fileButtons = query.querySelectorAll('button.new-file-preview-file');
    fileButtons.forEach((btn) => {
      const ariaLabel = btn.getAttribute('aria-label');
      if (ariaLabel) {
        fileNames.push(ariaLabel);
        totalAttachments++;
      }
    });
    
    // Get all actual image elements (not just containers)
    // This ensures count matches what users can actually preview
    const imageElements = query.querySelectorAll('button.preview-image-button img[data-test-id="uploaded-img"]');
    const actualImageCount = imageElements.length;
    totalAttachments += actualImageCount;
    
    // Get all actual video thumbnail elements (not just containers)
    const videoThumbnails = query.querySelectorAll('img[data-test-id="video-thumbnail"]');
    const actualVideoCount = videoThumbnails.length;
    totalAttachments += actualVideoCount;
    
    // Attachment labels are not prompt text when Gemini omits the text node.
    const allowRawText = !submittedQuoteText && !filePreview && totalAttachments === 0;
    const fullTextToDisplay = summary.selectionCount ? summary.questionText : readModernPrompt(query) ??
      (promptText || (allowRawText ? (query.innerText || '').trim() : ''));
    if (!fullTextToDisplay && !submittedQuoteText && !filePreview && totalAttachments === 0) {
      return; // Skip empty or unprocessed queries
    }

    // --- UI Construction ---
    if (isQuote) {
        button.className = 'toc-item-button toc-item-button-multiline';

        const quoteLine = document.createElement('div');
        quoteLine.className = 'toc-quote-line';

        const iconSpan = document.createElement('span');
        iconSpan.className = 'toc-quote-refer-icon';
        quoteLine.appendChild(iconSpan);

        const quoteSpan = document.createElement('span');
        quoteSpan.className = 'toc-item-quote-text';
        const truncatedQuote = quoteText.substring(0, 70) + (quoteText.length > 70 ? '...' : '');
        quoteSpan.textContent = `"${truncatedQuote}"`;
        quoteLine.appendChild(quoteSpan);

        button.appendChild(quoteLine);

        if (fullTextToDisplay) {
          const textSpan = document.createElement('span');
          textSpan.className = 'toc-item-text';
          const buttonText = fullTextToDisplay.substring(0, 80) + (fullTextToDisplay.length > 80 ? '...' : '');
          textSpan.textContent = buttonText;
          button.appendChild(textSpan);
        }

    } else {
        button.className = 'toc-item-button';
        const iconSpan = document.createElement('span');
        
        // Display multiple icons for multiple attachments
        const MAX_ICONS_DISPLAY = 4; // Maximum number of icons to show
        if (totalAttachments > 0) {
          // Get all file/image/video preview elements
          const allPreviews = query.querySelectorAll('.new-file-icon, .preview-image, img[data-test-id="video-thumbnail"]');
          const iconsToShow = Math.min(allPreviews.length, MAX_ICONS_DISPLAY);
          
          if (iconsToShow === 1) {
            iconSpan.className = 'toc-file-icon single-icon';
          } else {
            iconSpan.className = 'toc-file-icon';
          }
          
          // Clone and append up to MAX_ICONS_DISPLAY icons
          for (let i = 0; i < iconsToShow; i++) {
            const iconClone = allPreviews[i].cloneNode(true);
            iconSpan.appendChild(iconClone);
          }
          
          // Some document previews only contain a filename and extension label.
          if (iconsToShow === 0 && fileNames.length > 0) {
            const fallback = document.createElement('span');
            fallback.setAttribute('aria-hidden', 'true');
            fallback.textContent = '📎';
            iconSpan.appendChild(fallback);
          }

          // If there are more attachments, show "+N" indicator
          if (allPreviews.length > MAX_ICONS_DISPLAY) {
            const moreSpan = document.createElement('span');
            moreSpan.className = 'toc-file-icon-more';
            moreSpan.textContent = `+${allPreviews.length - MAX_ICONS_DISPLAY}`;
            iconSpan.appendChild(moreSpan);
          }
        } else if (filePreview) {
          // Fallback: if no totalAttachments but filePreview exists
          const iconClone = filePreview.cloneNode(true);
          iconSpan.className = 'toc-file-icon single-icon';
          iconSpan.appendChild(iconClone);
        }
        
        button.appendChild(iconSpan);

        const textSpan = document.createElement('span');
        textSpan.className = 'toc-item-text';
        
        // Logic 1 & 3: Display text based on attachments and user message
        let buttonText;
        if (fullTextToDisplay) {
          // Has user message text
          buttonText = fullTextToDisplay.substring(0, 80) + (fullTextToDisplay.length > 80 ? '...' : '');
        } else if (totalAttachments > 0) {
          // No user message but has attachments
          if (fileNames.length > 0) {
            // Has explicit file names
            if (fileNames.length === 1 && totalAttachments === 1) {
              // Single file with name
              buttonText = fileNames[0].substring(0, 80) + (fileNames[0].length > 80 ? '...' : '');
            } else if (fileNames.length === totalAttachments) {
              // All attachments have names
              const otherCount = totalAttachments - 1;
              buttonText = `${fileNames[0]} ${otherCount > 0 ? `+${otherCount}` : ''}`;
              if (buttonText.length > 80) {
                buttonText = buttonText.substring(0, 80) + '...';
              }
            } else {
              // Mix of named files and attachments (images/videos)
              const unnamedCount = totalAttachments - fileNames.length;
              const attachmentLabel = unnamedCount === 1 
                ? i18nCache.get(LEGACY_I18N_KEYS.ATTACHMENT_LABEL)
                : `${unnamedCount} ${i18nCache.get(LEGACY_I18N_KEYS.ATTACHMENT_LABEL)}`;
              buttonText = `${fileNames[0]} + ${attachmentLabel}`;
              if (buttonText.length > 80) {
                buttonText = buttonText.substring(0, 80) + '...';
              }
            }
          } else {
            // Only images/videos without explicit names
            // Use actual element counts (not container counts) to match preview data
            if (actualImageCount > 0 && actualVideoCount === 0) {
              // Only images
              if (actualImageCount === 1) {
                buttonText = i18nCache.get(LEGACY_I18N_KEYS.IMAGE);
              } else {
                buttonText = `${actualImageCount} ${i18nCache.get(LEGACY_I18N_KEYS.IMAGES)}`;
              }
            } else if (actualVideoCount > 0 && actualImageCount === 0) {
              // Only videos
              if (actualVideoCount === 1) {
                buttonText = i18nCache.get(LEGACY_I18N_KEYS.VIDEO);
              } else {
                buttonText = `${actualVideoCount} ${i18nCache.get(LEGACY_I18N_KEYS.VIDEOS)}`;
              }
            } else {
              // Mixed or fallback
              if (totalAttachments === 1) {
                buttonText = i18nCache.get(LEGACY_I18N_KEYS.ATTACHMENT_LABEL);
              } else {
                buttonText = `${totalAttachments} ${i18nCache.get(LEGACY_I18N_KEYS.ATTACHMENT_LABEL)}`;
              }
            }
          }
        } else {
          // No user message and no attachments
          buttonText = i18nCache.get(LEGACY_I18N_KEYS.ATTACHMENT_LABEL);
        }
        
        textSpan.textContent = buttonText;
        button.appendChild(textSpan);
    }

    if (isQuote) {
      button.title = fullTextToDisplay ? `"${quoteText}"\n${fullTextToDisplay}` : `"${quoteText}"`;
    } else {
      // Logic 2: Build tooltip with file names and user message
      let tooltipParts: string[] = [];
      
      // Add file names section if any
      if (fileNames.length > 0) {
        if (fileNames.length === 1) {
          tooltipParts.push(`📎 ${fileNames[0]}`);
        } else {
          tooltipParts.push(`📎 Attachments (${fileNames.length}):`);
          fileNames.forEach((name, idx) => {
            tooltipParts.push(`  ${idx + 1}. ${name}`);
          });
        }
      } else if (totalAttachments > 0) {
        // Only images without explicit names
        const label = totalAttachments === 1 ? 'attachment' : 'attachments';
        tooltipParts.push(`📎 ${totalAttachments} ${label}`);
      }
      
      // Add user message if any
      if (fullTextToDisplay) {
        if (tooltipParts.length > 0) {
          tooltipParts.push(''); // Empty line separator
        }
        tooltipParts.push(fullTextToDisplay);
      }
      
      // Fallback if no content
      if (tooltipParts.length === 0) {
        tooltipParts.push('Attachment');
      }
      
      button.title = tooltipParts.join('\n');
    }

    button.onclick = (e) => {
      e.stopPropagation();
      scrollToOutlineQuery(chatWindow, query);
      hidePopover();
    };

    // Reuse image and video elements already queried above (avoid redundant DOM queries)
    const totalPreviewableItems = actualImageCount + actualVideoCount;
    
    if (totalPreviewableItems > 0) {
      // Store preview data on button element for later initialization
      button.dataset.hasImages = 'true';
      button.dataset.imageCount = totalPreviewableItems;
      
      // Store image and video thumbnail sources
      const previewSrcs = [];
      
      // Add images
      imageElements.forEach((img) => {
        previewSrcs.push({
          src: img.src,
          alt: img.alt || 'Image Preview',
          type: 'image'
        });
      });
      
      // Add video thumbnails
      videoThumbnails.forEach((img) => {
        previewSrcs.push({
          src: img.src,
          alt: img.alt || 'Video Preview',
          type: 'video'
        });
      });
      
      button._imageData = previewSrcs; // Store in memory, not as dataset
    }

    listItem.appendChild(button);
    fragment.appendChild(listItem);
  });
  
  list.appendChild(fragment);
  
  // Initialize Tippy instances AFTER elements are added to DOM
  const buttonsWithImages = list.querySelectorAll('button[data-has-images="true"]');
  const previewInstances = [];
  
  buttonsWithImages.forEach((button) => {
    const imageData = button._imageData;
    
    if (!imageData || imageData.length === 0) {
      return;
    }
    
    // Create preview content container
    const previewContainer = document.createElement('div');
    previewContainer.className = 'toc-image-preview-container';
    
    // Add all images and videos
    imageData.forEach((itemData) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'preview-item-wrapper';
      
      const img = document.createElement('img');
      img.src = itemData.src;
      img.alt = itemData.alt;
      wrapper.appendChild(img);
      
      // Add video indicator if it's a video
      if (itemData.type === 'video') {
        const videoIndicator = document.createElement('div');
        videoIndicator.className = 'preview-video-indicator';
        videoIndicator.innerHTML = '▶'; // Play icon
        wrapper.appendChild(videoIndicator);
        wrapper.classList.add('is-video');
      }
      
      previewContainer.appendChild(wrapper);
    });

    // Get reference to popover for coordination
    const tocPopoverRef = list.closest('#gemini-toc-popover');

    // Add mouse event listeners to preview container
    // These handle the coordination with Chat Outline visibility
    previewContainer.addEventListener('mouseenter', () => {
      // When mouse enters preview, prevent Chat Outline from hiding
      if (tocPopoverRef && tocPopoverRef._clearHideTimeout) {
        tocPopoverRef._clearHideTimeout();
      }
    });

    previewContainer.addEventListener('mouseleave', () => {
      // When mouse leaves preview, allow Chat Outline to hide if mouse is not over it
      if (tocPopoverRef && tocPopoverRef._setHideTimeout) {
        // Small delay to check final mouse position
        setTimeout(() => {
          if (!tocPopoverRef.matches(':hover')) {
            tocPopoverRef._setHideTimeout(300);
          }
        }, 50);
      }
    });

    // Create Tippy instance (now button is in DOM)
    try {
      const instance = tippy(button, {
        content: previewContainer,
      });
      previewInstances.push(instance);
    } catch (error) {
      console.error('[Image Preview] Error creating Tippy:', error);
    }
  });

  if (previewInstances.length > 0) {
    popover._previewSingleton = createSingleton(previewInstances, {
      placement: 'right',
      arrow: false,
      theme: 'image-preview',
      delay: [200, null],           // 200ms delay on show, instant hide
      duration: [200, 150],      // Smooth animation
      offset: [0, 8],            // 8px spacing from button
      maxWidth: 240,             // Match TOC popover width
      interactive: true,         // Allow mouse interaction with preview
      interactiveBorder: 15,
      interactiveDebounce: 100,
      animation: 'shift-away-subtle',
      appendTo: () => document.body,   // Use function to ensure body is ready
      overrides: ['content'],
    });
  }
}

function showPopover() {
  const popover = document.getElementById('gemini-toc-popover');
  const chatWindow = popover?.parentElement;
  if (!chatWindow || !isOutlineChatWindow(chatWindow, window.location.pathname)) return;
  // --- BUG FIX ---
  // If the popover is already visible, do nothing. This prevents
  // the list from being destructively re-rendered during quick mouse movements.
  if (popover && !popover.classList.contains('hidden')) {
    return;
  }
  // --- END FIX ---

  const icon = document.getElementById('gemini-entry-icon');
  if (icon) {
    updateTocList(popover, chatWindow);
    popover.classList.remove('hidden');
  }
}

function hidePopover() {
  const popover = document.getElementById('gemini-toc-popover');
  // Do not hide if it's pinned
  if (popover && popover.classList.contains('pinned')) {
    return;
  }
  const icon = document.getElementById('gemini-entry-icon');
  if (popover) popover.classList.add('hidden');
  if (icon) icon.classList.remove('active');
}

function initializeUI(chatWindow) {
  if (chatWindow.querySelector(':scope > #gemini-toc-controls')) {
    chatWindow._tocSyncNavigation?.();
    return;
  }

  const needsPosition = window.getComputedStyle(chatWindow).position === 'static';
  const originalPosition = chatWindow.style.position;
  if (needsPosition) {
    chatWindow.style.position = 'relative';
  }

  const popover = document.createElement('div');
  popover.id = 'gemini-toc-popover';
  popover.classList.add('hidden');
  
  popover.appendChild(document.createElement('ul'));
  chatWindow.appendChild(popover);

  const controls = document.createElement('div');
  controls.id = 'gemini-toc-controls';

  const entryIcon = document.createElement('button');
  entryIcon.type = 'button';
  entryIcon.id = 'gemini-entry-icon';
  entryIcon.setAttribute('aria-label', i18nCache.get('settings.enhancements.chatOutline.title'));
  entryIcon.setAttribute('aria-controls', popover.id);
  entryIcon.setAttribute('aria-pressed', 'false');
  // Add the badge element inside the icon
  entryIcon.innerHTML = '<span id="gemini-pin-badge"></span>';
  controls.appendChild(entryIcon);
  chatWindow.appendChild(controls);
  let navigation: ReturnType<typeof createOutlineNavigation> | undefined;
  chatWindow._tocSyncNavigation = () => {
    if (isPromptNavigationEnabled) {
      navigation ??= createOutlineNavigation(chatWindow, controls);
    } else {
      navigation?.destroy();
      navigation = undefined;
    }
  };
  chatWindow._tocSyncNavigation();

  const entryTooltip = tippy(entryIcon, {
    content: i18nCache.get(LEGACY_I18N_KEYS.CLICK_TO_PIN),
    placement: 'right',
    animation: 'shift-away-subtle',
    arrow: false,
    theme: 'gemini-tooltip',
    duration: [null, 0],
    // delay: [150, 0] // 150ms delay on entry, 0ms on exit
  });

  let hideTimeout;
  
  // Store hideTimeout in a place accessible by Tippy instances
  // This allows image preview to prevent Chat Outline from hiding
  popover._hideTimeout = null;
  popover._clearHideTimeout = () => {
    if (hideTimeout) {
      clearTimeout(hideTimeout);
      hideTimeout = null;
    }
  };
  popover._setHideTimeout = (delay = 300) => {
    popover._clearHideTimeout();
    hideTimeout = setTimeout(hidePopover, delay);
  };

  function togglePinState() {
    popover._clearHideTimeout(); // Prevent hiding right after pinning
    
    // isNowPinned is true if the class was added, false if removed.
    const isNowPinned = popover.classList.toggle('pinned');
    entryIcon.classList.toggle('active');
    entryIcon.setAttribute('aria-pressed', String(isNowPinned));

    if (isNowPinned) {
      // This runs when we PIN the element.
      showPopover(); // Ensure it's visible. 
    }

    if (isNowPinned) {
      // This runs when we PIN the element.
      entryTooltip.setContent(i18nCache.get(LEGACY_I18N_KEYS.UNPIN));
    } else {
      // This runs when we UNPIN the element.
      entryTooltip.setContent(i18nCache.get(LEGACY_I18N_KEYS.CLICK_TO_PIN));
    }
  }

  // --- Hybrid Hover and Click Logic ---

  // 1. Hover Logic
  entryIcon.addEventListener('mouseenter', showPopover);
  for (const element of [controls, popover]) {
    element.addEventListener('mouseenter', popover._clearHideTimeout);
    element.addEventListener('mouseleave', () => popover._setHideTimeout(300));
  }

  // 2. Click Logic
  entryIcon.addEventListener('click', (e) => {
    e.stopPropagation();
    entryTooltip.hide();
    togglePinState();
  });

  let updateTimeout;
  const observer = new MutationObserver((mutations) => {
    const shouldUpdate = mutations.some(({ addedNodes, removedNodes }) =>
      [...addedNodes, ...removedNodes].some(containsOutlineContent)
    );
    if (!shouldUpdate) return;

    navigation?.refresh();
    if (!popover.classList.contains('hidden')) {
      clearTimeout(updateTimeout);
      updateTimeout = setTimeout(() => updateTocList(popover, chatWindow), 300);
    }
  });
  observer.observe(chatWindow, { childList: true, subtree: true });

  chatWindow._tocCleanup = () => {
    observer.disconnect();
    clearTimeout(updateTimeout);
    navigation?.destroy();
    delete chatWindow._tocSyncNavigation;
    if (needsPosition && chatWindow.style.position === 'relative') {
      chatWindow.style.position = originalPosition;
    }
  };
}

// --- Robust Initialization ---

let isChatOutlineEnabled = true;
let isPromptNavigationEnabled = true;

function destroyUI(chatWindow) {
  chatWindow._tocCleanup?.();
  delete chatWindow._tocCleanup;

  const popover = chatWindow.querySelector('#gemini-toc-popover');
  if (popover) {
    // Clear any pending hide timeout
    if (popover._clearHideTimeout) {
      popover._clearHideTimeout();
    }

    // IMPORTANT: Must destroy individual instances before singleton
    const buttonsWithTippy = popover.querySelectorAll('button[data-has-images="true"]');
    buttonsWithTippy.forEach((button) => {
      if (button._tippy) {
        button._tippy.destroy();
      }
      // Clear stored data
      delete button._imageData;
    });

    // Now destroy the singleton
    if (popover._previewSingleton) {
      popover._previewSingleton.destroy();
      popover._previewSingleton = null;
    }

    popover.remove();
  }

  const entryIcon = chatWindow.querySelector('#gemini-entry-icon');
  if (entryIcon) {
    if (entryIcon._tippy) {
      entryIcon._tippy.destroy();
    }
  }
  chatWindow.querySelector(':scope > #gemini-toc-controls')?.remove();
}

let activeTranscript: HTMLElement | undefined;

function syncOutlineIn(node) {
  if (node.nodeType !== 1) return; // We only care about elements

  const processChatWindow = (cw) => {
    if (isChatOutlineEnabled && cw.isConnected && isOutlineChatWindow(cw, window.location.pathname)) {
      initializeUI(cw);
    } else {
      destroyUI(cw);
    }

  };

  if (node === document.body || containsTranscript(node)) {
    const transcript = resolveTranscript();
    if (activeTranscript && activeTranscript !== transcript) destroyUI(activeTranscript);
    activeTranscript = transcript;
    if (transcript) processChatWindow(transcript);
  }

  // Case 1: The node itself is a chat-window
  if (node.matches('chat-window')) {
    processChatWindow(node);
  }

  // Case 2: The node contains one or more chat-windows
  const chatWindows = node.querySelectorAll('chat-window');
  chatWindows.forEach(processChatWindow);
}

// --- Main Execution ---
function safeParseBoolean(value: any): boolean {
  // If already a boolean, return directly
  if (typeof value === 'boolean') {
    return value;
  }
  
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Boolean(parsed);
    } catch (e) {
      return value.toLowerCase() === 'true';
    }
  }
  
  return Boolean(value);
}

// 1. Load settings and then initialize
async function initializeLegacyMainExecution(): Promise<void> {
  try {
    const data = await browser.storage.sync.get({
      enableChatOutline: true,
      enableChatOutlinePromptNavigation: true,
    })

    isChatOutlineEnabled = safeParseBoolean(data.enableChatOutline)
    isPromptNavigationEnabled = data.enableChatOutlinePromptNavigation ?? true

    // Reconcile a replaced split column once per mutation batch.
    const mainObserver = new MutationObserver((mutations) => {
      if (mutations.some(mutation => [...mutation.removedNodes].some(containsTranscript))) {
        syncOutlineIn(document.body)
        return
      }
      for (const mutation of mutations) {
        for (const addedNode of mutation.addedNodes) {
          if (addedNode.nodeType !== 1) continue

          // Initialize main features if a chat-window is added
          syncOutlineIn(addedNode)

        }
      }
    })

    // Start by checking if the chat-window is already on the page
    syncOutlineIn(document.body)
    eventBus.on('urlchange', () => syncOutlineIn(document.body))
    // Then, observe the entire body for future changes
    mainObserver.observe(document.body, {
      childList: true,
      subtree: true
    })
  } catch (error) {
    console.error('Failed to initialize legacy content main execution:', error)
  }
}

void initializeLegacyMainExecution()

// 2. Listen for changes in settings
browser.storage.onChanged.addListener((changes, namespace) => {
  if (namespace !== 'sync') return;
  const outlineChange = changes.enableChatOutline;
  const navigationChange = changes.enableChatOutlinePromptNavigation;
  if (!outlineChange && !navigationChange) return;
  if (outlineChange) {
    isChatOutlineEnabled = safeParseBoolean(outlineChange.newValue);
  }
  if (navigationChange) {
    isPromptNavigationEnabled = navigationChange.newValue ?? true;
  }
  syncOutlineIn(document.body);
});

async function openChatoutline() {
  try {
    const result = await browser.storage.sync.get(['enableChatOutline'])
    const isEnabled = safeParseBoolean(result.enableChatOutline)

    if (!isEnabled) {
      console.log('Chat outline is disabled, ignoring open request')
      return
    }

    showPopover()
  } catch (error) {
    console.error('Failed to open chat outline:', error)
  }
}

function setupChatoutlineOpenEvent() {
  /**
   * Handle chatoutline:open event
   * Uses browser storage to get the latest setting value
   */
  function handleChatoutlineOpenEvent(data: AppEvents['chatoutline:open']) {
    void openChatoutline()
  }
  eventBus.on('chatoutline:open', handleChatoutlineOpenEvent);
}

function setupEventListeners() {
  setupChatoutlineOpenEvent()
}

setupEventListeners()
