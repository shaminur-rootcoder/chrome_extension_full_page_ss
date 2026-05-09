const captureButton = document.getElementById("capture");
const buttonText = document.getElementById("buttonText");
const statusText = document.getElementById("status");
const progress = document.getElementById("progress");

captureButton.addEventListener("click", async () => {
  setBusy(true);
  let debuggee = null;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id || !tab.url || !/^https?:|^file:/.test(tab.url)) {
      throw new Error("Open a normal web page first. Chrome pages and the Web Store cannot be captured.");
    }

    debuggee = { tabId: tab.id };
    progress.hidden = false;
    progress.value = 10;

    statusText.textContent = "Connecting to the page...";
    await attachDebugger(debuggee);

    statusText.textContent = "Scrolling to the bottom quickly...";
    await sendCommand(debuggee, "Runtime.evaluate", {
      expression: `new Promise((resolve) => {
        const originalY = window.scrollY;
        const maxY = Math.max(
          document.body.scrollHeight,
          document.documentElement.scrollHeight
        ) - window.innerHeight;
        let y = 0;
        const step = Math.max(350, Math.floor(window.innerHeight * 0.9));
        const timer = setInterval(() => {
          y = Math.min(maxY, y + step);
          window.scrollTo(0, y);
          if (y >= maxY) {
            clearInterval(timer);
            setTimeout(() => {
              window.scrollTo(0, 0);
              resolve(originalY);
            }, 120);
          }
        }, 35);
      })`,
      awaitPromise: true
    });
    progress.value = 45;

    statusText.textContent = "Capturing the full page...";
    await sendCommand(debuggee, "Page.enable");
    const metrics = await sendCommand(debuggee, "Page.getLayoutMetrics");
    const contentSize = metrics.cssContentSize || metrics.contentSize;
    const screenshot = await sendCommand(debuggee, "Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: true,
      clip: {
        x: contentSize.x || 0,
        y: contentSize.y || 0,
        width: contentSize.width,
        height: contentSize.height,
        scale: 1
      }
    });
    progress.value = 80;

    statusText.textContent = "Preparing download...";

    const screenshotUrl = `data:image/png;base64,${screenshot.data}`;
    await chrome.downloads.download({
      url: screenshotUrl,
      filename: makeFilename(tab.title),
      saveAs: true
    });

    statusText.textContent = "Done. Your screenshot is ready to save.";
  } catch (error) {
    statusText.textContent = error.message || "Could not capture this page.";
  } finally {
    if (debuggee) {
      await detachDebugger(debuggee);
    }
    setBusy(false);
  }
});

function setBusy(isBusy) {
  captureButton.disabled = isBusy;
  buttonText.textContent = isBusy ? "Capturing..." : "Capture full page";
  if (!isBusy) {
    progress.hidden = true;
  }
}

function attachDebugger(debuggee) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach(debuggee, "1.3", () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      resolve();
    });
  });
}

function sendCommand(debuggee, method, params = {}) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand(debuggee, method, params, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      resolve(result);
    });
  });
}

function detachDebugger(debuggee) {
  return new Promise((resolve) => {
    chrome.debugger.detach(debuggee, () => resolve());
  });
}

function makeFilename(title = "full-page-screenshot") {
  const safeTitle = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80) || "full-page-screenshot";

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${safeTitle}-${stamp}.png`;
}
