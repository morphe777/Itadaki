// The icon of the extension opens the side panel, where everything happens.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
