// Utility to hide DevExtreme license watermark (same approach as Trade Order Nexus)
export const hideDevExtremeWatermark = () => {
  // Function to click the X button to close the watermark
  const clickCloseButton = () => {
    // Look for the X button in the watermark - try multiple selectors
    const selectors = [
      'dx-license svg',
      'dx-license [style*="cursor: pointer"]',
      'dx-license div[style*="cursor: pointer"]',
      'dx-license > div:last-child',
      'dx-license > div:last-child svg',
      'dx-license > div:last-child div',
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector) as HTMLElement;
      if (element && element.offsetHeight > 0) {
        console.log(`Found DevExtreme watermark close button with selector: ${selector}`);
        element.click();
        return true;
      }
    }

    // Alternative: look for any clickable elements within dx-license
    const licenseElement = document.querySelector('dx-license');
    if (licenseElement) {
      const clickableElements = licenseElement.querySelectorAll('*');
      for (const element of clickableElements) {
        const htmlElement = element as HTMLElement;
        if (
          htmlElement.style.cursor === 'pointer' ||
          htmlElement.getAttribute('style')?.includes('cursor: pointer') ||
          element.tagName === 'svg'
        ) {
          console.log('Clicking DevExtreme watermark close element...');
          htmlElement.click();
          return true;
        }
      }
    }

    return false;
  };

  // Function to hide watermark elements (fallback)
  const hideWatermark = () => {
    // Hide dx-license elements
    const licenseElements = document.querySelectorAll('dx-license');
    licenseElements.forEach((element) => {
      (element as HTMLElement).style.display = 'none';
      (element as HTMLElement).style.visibility = 'hidden';
      (element as HTMLElement).style.opacity = '0';
      (element as HTMLElement).style.height = '0';
      (element as HTMLElement).style.width = '0';
      (element as HTMLElement).style.position = 'absolute';
      (element as HTMLElement).style.left = '-9999px';
      (element as HTMLElement).style.top = '-9999px';
    });

    // Hide elements with data-permanent attribute
    const permanentElements = document.querySelectorAll('[data-permanent]');
    permanentElements.forEach((element) => {
      (element as HTMLElement).style.display = 'none';
      (element as HTMLElement).style.visibility = 'hidden';
      (element as HTMLElement).style.opacity = '0';
      (element as HTMLElement).style.height = '0';
      (element as HTMLElement).style.width = '0';
      (element as HTMLElement).style.position = 'absolute';
      (element as HTMLElement).style.left = '-9999px';
      (element as HTMLElement).style.top = '-9999px';
    });
  };

  // Function to handle watermark detection and closing
  const handleWatermark = () => {
    // First try to click the close button
    if (clickCloseButton()) {
      console.log('DevExtreme watermark closed by clicking X button');
      return;
    }

    // If no close button found, hide with CSS
    hideWatermark();
    console.log('DevExtreme watermark hidden with CSS');
  };

  // Handle watermark immediately
  handleWatermark();

  // Set up observer to handle watermark when it appears
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.type === 'childList') {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node as Element;
            if (element.tagName === 'DX-LICENSE' || element.hasAttribute('data-permanent')) {
              // Small delay to ensure the watermark is fully rendered
              setTimeout(() => {
                handleWatermark();
              }, 100);
            }
          }
        });
      }
    });
  });

  // Start observing
  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  // Also handle on DOM content loaded
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      setTimeout(handleWatermark, 500);
    });
  }

  // Handle on window load
  window.addEventListener('load', () => {
    setTimeout(handleWatermark, 500);
  });

  // Periodic check to catch watermarks that might appear later
  const intervalId = setInterval(() => {
    const watermark = document.querySelector('dx-license');
    if (watermark && (watermark as HTMLElement).offsetHeight > 0) {
      handleWatermark();
    }
  }, 1000);

  return () => {
    observer.disconnect();
    clearInterval(intervalId);
  };
};
